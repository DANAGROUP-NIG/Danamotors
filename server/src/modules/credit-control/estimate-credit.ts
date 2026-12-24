import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { BadRequestError } from "../../shared/errors/appError";
import { ROLES } from "../../shared/constants/roles";
import { creditExposure } from "./credit-exposure";
import { creditSplit } from "./credit-policy";
import { notifyCreditRecipients } from "./credit-notifications";

type Tx = Prisma.TransactionClient;
const currency = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });
const latest = [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }] satisfies Prisma.EstimateOrderByWithRelationInput[];

async function debt(tx: Tx, customerId: string, jobId: string) {
  const [row] = await tx.$queryRaw<Array<{ blocked: Prisma.Decimal; unpaid: Prisma.Decimal }>>`
    SELECT COALESCE(SUM(round(i."outstandingAmount"::numeric,2)),0) unpaid,
      COALESCE(SUM(round(i."outstandingAmount"::numeric,2)) FILTER (WHERE
        (g.status='USED' AND g."jobCardId"<> ${jobId}) OR
        (g.id IS NULL AND (i."dueDate"+interval '1 hour')::date < (now() AT TIME ZONE 'Africa/Lagos')::date)),0) blocked
    FROM "Invoice" i LEFT JOIN "OneTimeCreditGrant" g ON g."invoiceId"=i.id
    WHERE i."customerId"=${customerId} AND i."billType"='CREDIT' AND i."cancelledAt" IS NULL
    AND upper(i.status) NOT IN ('CANCELLED','CANCELED','VOID') AND i."outstandingAmount">0`;
  return row;
}

async function alertTeam(tx: Tx, eventId: string, branchId: string, actorId: string, message: string, blocked: boolean) {
  return notifyCreditRecipients(tx, {
    eventId, branchId, actorId, message, link: "/credit-control",
    type: blocked ? "CREDIT_JOB_BLOCKED" : "CREDIT_ESTIMATE_RAISED",
    title: blocked ? "Job paused for credit payment" : "New estimate with unpaid credit",
    targets: [{ label: "CCU", roles: [ROLES.CCU_OFFICER, ROLES.CCU_MANAGER, ROLES.GENERAL_CCU_MANAGER] },
      ...(blocked ? [{ label: "Service team", roles: [ROLES.SERVICE_MANAGER, ROLES.SERVICE_ADVISOR] }] : [])],
  });
}

export async function recordEstimateCreditCheck(
  tx: Tx, customerId: string | null, estimateId: string, previousEstimateId: string | undefined,
  amount: number, choice?: boolean, acceptCash = false, actorId?: string | null,
) {
  if (!customerId) return;
  const estimate = await tx.estimate.findUniqueOrThrow({ where: { id: estimateId }, select: {
    jobCardId: true, jobCard: { select: { branchId: true, jobNumber: true } },
  } });
  const { jobCardId, jobCard } = estimate;
  if (!jobCardId || !jobCard) throw new BadRequestError("Link the estimate to a job before using credit.");
  const previous = previousEstimateId ? await tx.estimate.findUnique({ where: { id: previousEstimateId }, select: { payWithCredit: true } }) : null;
  const chosen = choice ?? previous?.payWithCredit ?? false;
  if (chosen) await tx.$queryRaw`SELECT id FROM "Customer" WHERE id=${customerId} FOR UPDATE`;
  const balance = await debt(tx, customerId, jobCardId);
  if (balance.unpaid.gt(0) && actorId) await alertTeam(tx, estimateId, jobCard.branchId, actorId,
    `Job ${jobCard.jobNumber} has ${currency.format(balance.unpaid.toNumber())} in unpaid credit.`, false);
  if (previous?.payWithCredit && previousEstimateId === estimateId) await tx.estimate.update({ where: { id: estimateId }, data: { payWithCredit: false, creditPortion: 0, cashPortion: 0, grantId: null } });
  if (!chosen) return;
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { type: true, creditType: true } });
  if (customer.type !== "CORPORATE") throw new BadRequestError("Only corporate customers can pay with credit.");
  if (balance.blocked.gt(0)) throw new BadRequestError(`Clear ${currency.format(balance.blocked.toNumber())} before using credit.`);
  const grant = await tx.oneTimeCreditGrant.findFirst({ where: { customerId, jobCardId, status: "APPROVED" } });
  const available = customer.creditType === "SIGNED_MOU"
    ? (await creditExposure(tx, [customerId])).get(customerId)?.available : grant?.amount;
  const split = creditSplit(amount, available ?? 0);
  if (amount === 0) return;
  if (split.creditPortion.lte(0)) throw new BadRequestError("No credit is available for this job. Choose cash or request credit.");
  if (split.cashPortion.gt(0) && !acceptCash && choice !== undefined)
    throw new BadRequestError(`Credit covers ${currency.format(split.creditPortion.toNumber())}. Select Use credit and customer pays the balance to collect ${currency.format(split.cashPortion.toNumber())}.`);
  await tx.estimate.update({ where: { id: estimateId }, data: { ...split, payWithCredit: true, grantId: grant?.id ?? null } });
}

export async function assertJobCredit(tx: Tx, jobId: string, actorId?: string) {
  const job = await tx.jobCard.findUniqueOrThrow({ where: { id: jobId }, select: { customerId: true, branchId: true, jobNumber: true, billedAt: true, createdById: true } });
  if (!job.customerId) return false;
  const { blocked } = await debt(tx, job.customerId, jobId);
  if (blocked.gt(0)) {
    const message = `Clear ${currency.format(blocked.toNumber())} in unpaid credit before continuing job ${job.jobNumber}.`;
    const actor = actorId ?? job.createdById;
    // A separate transaction keeps the alert when the attempted stage change rolls back.
    if (actor) await alertTeam(prisma, jobId, job.branchId, actor, message, true);
    throw new BadRequestError(message);
  }
  if (job.billedAt) return false;
  const estimate = await tx.estimate.findFirst({ where: { jobCardId: jobId }, orderBy: latest });
  if (!estimate?.payWithCredit) return false;
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: job.customerId }, select: { type: true, creditType: true } });
  if (customer.type !== "CORPORATE") throw new BadRequestError("Only corporate customers can pay with credit.");
  if (estimate.grantId) {
    const grant = await tx.oneTimeCreditGrant.findFirst({ where: { id: estimate.grantId, status: "APPROVED", jobCardId: jobId, customerId: job.customerId } });
    if (!grant || grant.amount.lt(estimate.creditPortion)) throw new BadRequestError("This job needs an available VP-approved grant.");
  } else if (customer.creditType !== "SIGNED_MOU" || ((await creditExposure(tx, [job.customerId])).get(job.customerId)?.available ?? -1) < 0)
    throw new BadRequestError("Review the credit limit and save the estimate again.");
  const cash = await tx.receipt.aggregate({ where: { advanceJobCardId: jobId, customerId: job.customerId, status: "ACTIVE",
    mode: { not: "CHEQUE" }, issuedAt: { lte: new Date() } }, _sum: { advanceAmount: true } });
  const remaining = estimate.cashPortion.minus(cash._sum.advanceAmount ?? 0);
  if (remaining.gt(0)) throw new BadRequestError(`Collect ${currency.format(remaining.toNumber())} for the cash portion before starting work.`);
  return true;
}

export async function assertEstimateCreditApproved(tx: Tx, customerId: string | null, estimateId?: string) {
  if (!customerId || !estimateId) return;
  const estimate = await tx.estimate.findUniqueOrThrow({ where: { id: estimateId }, select: { jobCardId: true } });
  if (estimate.jobCardId) await assertJobCredit(tx, estimate.jobCardId);
}

export async function creditDeliveryAuthorization(tx: Tx, customerId: string | null, jobCardId: string) {
  if (!customerId || !(await assertJobCredit(tx, jobCardId))) return null;
  const estimate = await tx.estimate.findFirstOrThrow({ where: { jobCardId }, orderBy: latest });
  const [grant] = estimate.grantId ? await tx.$queryRaw<Array<{ paymentDays: number }>>`
    SELECT "paymentDays" FROM "OneTimeCreditGrant" WHERE id=${estimate.grantId} AND status='APPROVED'
    AND "jobCardId"=${jobCardId} AND "customerId"=${customerId} FOR UPDATE` : [];
  if (estimate.grantId && !grant) throw new BadRequestError("This grant has already been used.");
  return { limit: estimate.creditPortion.plus(estimate.cashPortion), grantId: estimate.grantId, days: grant?.paymentDays };
}

export async function coveredDelivery(tx: Tx, jobId: string) {
  const [row] = await tx.$queryRaw<Array<{ covered: boolean }>>`
    SELECT EXISTS(SELECT FROM "Invoice" i JOIN "Customer" c ON c.id=i."customerId"
      LEFT JOIN "OneTimeCreditGrant" g ON g."invoiceId"=i.id
      WHERE i."jobCardId"=${jobId} AND i."billType"='CREDIT' AND i."cancelledAt" IS NULL
      AND upper(i.status) NOT IN ('CANCELLED','CANCELED','VOID') AND c.type='CORPORATE'
      AND (g.status='USED' OR (c."creditType"='SIGNED_MOU' AND NOT EXISTS (
        SELECT FROM "Invoice" o WHERE o."customerId"=c.id AND o."billType"='CREDIT'
        AND o."cancelledAt" IS NULL AND o."outstandingAmount">0 AND (o."dueDate"+interval '1 hour')::date < (now() AT TIME ZONE 'Africa/Lagos')::date
      )))) covered`;
  return row.covered;
}

export async function consumeGrant(tx: Tx, grantId: string, invoiceId: string, usedAt: Date) {
  const [grant] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT g.id FROM "OneTimeCreditGrant" g JOIN "Invoice" i ON i."customerId"=g."customerId" AND i."jobCardId"=g."jobCardId"
    WHERE g.id=${grantId} AND i.id=${invoiceId} AND i."billType"='CREDIT' AND g.status='APPROVED' FOR UPDATE OF g`;
  if (!grant) throw new BadRequestError("This grant is unavailable for this credit bill.");
  await tx.oneTimeCreditGrant.update({ where: { id: grant.id }, data: { status: "USED", invoiceId, usedAt } });
}
