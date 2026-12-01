import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/appError";
import { lockParty } from "../finance/party-account.service";
import { creditExposure } from "./credit-exposure";
import { notifyDeclinedCreditCheck } from "./credit-notifications";

export interface CreditActor {
  userId: string;
  role: string;
  branchId?: string | null;
}

interface CheckRow {
  id: string;
  jobCardId: string;
  branchId: string;
  serviceAdvisorId: string | null;
  customerId: string;
  amount: Prisma.Decimal;
  status: string;
  decidedById: string | null;
  comment: string | null;
  active: boolean;
}

export function creditControlBranch(actor: CreditActor) {
  const general = actor.role === ROLES.GENERAL_ACCOUNT_MANAGER;
  if (!general && (
    (![ROLES.CREDIT_CONTROL, ROLES.CREDIT_MANAGER, ROLES.ACCOUNT_MANAGER].some(role => role === actor.role)) ||
    !actor.branchId
  )) throw new ForbiddenError("You cannot access Credit Control in this branch.");
  return general ? null : actor.branchId!;
}

export function creditControlViewBranch(actor: CreditActor) {
  if (actor.role === ROLES.ADMIN && actor.branchId) return actor.branchId;
  if (actor.role === ROLES.SUPER_ADMIN) return null;
  return creditControlBranch(actor);
}

function creditCheckBranchScope(branch: string | null) {
  return branch ? Prisma.sql`AND job."branchId" = ${branch} AND customer."branchId" = ${branch}` : Prisma.empty;
}

export async function listEstimateCreditChecks(actor: CreditActor, page: number, limit: number) {
  const scope = creditCheckBranchScope(creditControlViewBranch(actor));
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    jobCardId: string;
    estimateId: string;
    customerId: string;
    jobNumber: string;
    customerName: string;
    amount: Prisma.Decimal;
    creditLimit: number | null;
    creditDays: number | null;
    status: string;
  }>>(Prisma.sql`
    SELECT credit.id, job.id AS "jobCardId", estimate.id AS "estimateId", credit."customerId",
      job."jobNumber", COALESCE(NULLIF(customer."companyName", ''),
         CONCAT_WS(' ', customer."firstName", customer."lastName")) AS "customerName",
      credit.amount, customer."creditLimit", customer."creditDays", credit.status::text
    FROM "CreditCheck" credit
    JOIN "Estimate" estimate ON estimate.id = credit."estimateId"
    JOIN "JobCard" job ON job.id = estimate."jobCardId"
    JOIN "Customer" customer ON customer.id = credit."customerId"
    WHERE credit.status IN ('PENDING', 'DECLINED') AND customer."creditType" <> 'NONE'
      AND job."customerId" = customer.id AND job."billedAt" IS NULL
      AND UPPER(job.status) NOT IN ('CANCELLED', 'CANCELED', 'BILLED', 'DELIVERED', 'CLOSED')
      AND NOT EXISTS (SELECT 1 FROM "Estimate" successor WHERE successor."supersedesId" = estimate.id)
      ${scope}
    ORDER BY credit."createdAt" ASC, credit.id ASC
    LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}
  `);
  const checks = rows.slice(0, limit);
  const exposure = await creditExposure(prisma, [...new Set(checks.map(check => check.customerId))]);
  return {
    page, limit, hasMore: rows.length > limit,
    checks: checks.map(check => {
      const position = exposure.get(check.customerId);
      const overLimit = position && Prisma.Decimal.max(0, check.amount.minus(position.available)).toNumber();
      return { ...check, amount: check.amount.toNumber(), exposure: position, overLimit, fits: overLimit === 0 };
    }),
  };
}

export async function decideEstimateCreditCheck(
  id: string,
  actor: CreditActor,
  approve: boolean,
  comment: string,
) {
  const scope = creditCheckBranchScope(creditControlBranch(actor));

  return prisma.$transaction(async tx => {
    const loadCheck = async () => {
      const [row] = await tx.$queryRaw<CheckRow[]>(Prisma.sql`
        SELECT credit.id, job.id AS "jobCardId", credit."customerId", credit.amount,
          job."branchId", job."serviceAdvisorId",
          credit.status::text, credit."decidedById", credit.comment,
          (customer."creditType" <> 'NONE' AND job."customerId" = customer.id
            AND job."billedAt" IS NULL AND UPPER(job.status) NOT IN ('CANCELLED', 'CANCELED', 'BILLED', 'DELIVERED', 'CLOSED')
            AND NOT EXISTS (SELECT 1 FROM "Estimate" successor WHERE successor."supersedesId" = estimate.id)) AS active
        FROM "CreditCheck" credit
        JOIN "Estimate" estimate ON estimate.id = credit."estimateId"
        JOIN "JobCard" job ON job.id = estimate."jobCardId"
        JOIN "Customer" customer ON customer.id = credit."customerId"
        WHERE credit.id = ${id}
        ${scope}
      `);
      if (!row) throw new NotFoundError("Credit check not found.");
      return row;
    };
    const identity = await loadCheck();
    await lockParty(tx, identity.customerId);
    await tx.$queryRaw`SELECT id FROM "JobCard" WHERE id = ${identity.jobCardId} FOR UPDATE`;
    const check = await loadCheck();
    const decision = approve ? "APPROVED" : "DECLINED";
    if (check.status === decision && check.decidedById === actor.userId && check.comment === comment) {
      return { id, status: decision };
    }
    if (!check.active || !(check.status === "PENDING" || (approve && check.status === "DECLINED"))) {
      throw new ConflictError("Only the latest open estimate can receive a credit decision.");
    }
    const position = (await creditExposure(tx, [check.customerId])).get(check.customerId);
    if (!position) throw new NotFoundError("Credit customer not found.");
    const excess = Prisma.Decimal.max(0, check.amount.minus(position.available));
    const overLimit = excess.toNumber();
    if (approve && excess.gt(0)) {
      throw new ConflictError("The estimate exceeds the available credit. Clear outstanding bills or revise the estimate.");
    }
    await tx.$executeRaw`
      UPDATE "CreditCheck"
      SET status = ${decision}::"CreditCheckStatus", "decidedById" = ${actor.userId},
          "decidedAt" = CURRENT_TIMESTAMP, comment = ${comment}
      WHERE id = ${id}
    `;
    const warning = approve ? null : await notifyDeclinedCreditCheck(tx, check, actor.userId, overLimit, comment);
    return { id, status: decision, overLimit, warning };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
