import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/appError";
import { lockParty } from "../finance/party-account.service";
import { money } from "../finance/money";
import { creditControlBranch, creditControlViewBranch, type CreditActor } from "./credit-check.service";
import { notifyCreditRecipients } from "./credit-notifications";
import { recordEstimateCreditCheck } from "./estimate-credit";

// TODO(confirm): Replace this placeholder checklist once the business confirms the required documents.
const placeholderCreditDocuments = ["MOU", "CAC certificate", "TIN certificate", "ID of signatory"];
const configuredCreditDocuments = process.env.CREDIT_CONTROL_REQUIRED_DOCUMENTS
  ?.split(",").map(type => type.trim()).filter(Boolean) ?? [];
export const requiredCreditDocuments = configuredCreditDocuments.length
  ? [...new Map(configuredCreditDocuments.map(type => [type.toLowerCase(), type])).values()]
  : placeholderCreditDocuments;
type RequestKind = "ONE_TIME" | "SIGNED_MOU";
type Decision = "UNDER_REVIEW" | "RECOMMENDED" | "NOT_RECOMMENDED" | "APPROVED" | "DECLINED";

interface RequestInput {
  customerId: string;
  kind: RequestKind;
  amount: number;
  creditDays: number;
  reason: string;
  jobCardId?: string;
  estimateId?: string;
  documents?: Array<{ type: string; url?: string; pdf?: string }>;
}

const cooTarget = { label: "COO", roles: [ROLES.COO], allBranches: true };
const controlTarget = { label: "Credit Control", roles: [ROLES.CREDIT_CONTROL, ROLES.CREDIT_MANAGER, ROLES.ACCOUNT_MANAGER] };

const raiseRoles = new Set<string>([
  ROLES.CCU_MANAGER, ROLES.GENERAL_CCU_MANAGER, ROLES.CCU_OFFICER,
  ROLES.SERVICE_MANAGER, ROLES.SERVICE_ADVISOR,
]);

function raiseBranch(actor: CreditActor, kind: RequestKind) {
  if (kind === "SIGNED_MOU") return creditControlBranch(actor);
  if (!actor.branchId || !raiseRoles.has(actor.role)) {
    throw new ForbiddenError("You cannot request one-time credit in this branch.");
  }
  return actor.branchId;
}

async function assertOnboardingDocuments(tx: Prisma.TransactionClient, customerId: string) {
  const documents = await tx.customerDocument.findMany({
    where: { customerId, url: { not: "" } },
    select: { type: true },
  });
  const present = new Set(documents.map(document => document.type.trim().toLowerCase()));
  const missing = requiredCreditDocuments.filter(type => !present.has(type.toLowerCase()));
  if (missing.length) throw new BadRequestError(`Upload the required documents: ${missing.join(", ")}.`);
}

export async function raiseCreditRequest(input: RequestInput, actor: CreditActor) {
  const branch = raiseBranch(actor, input.kind);
  const amount = money(input.amount);
  if (amount <= 0) throw new BadRequestError("Credit amount must be at least 0.01.");
  if (input.kind === "ONE_TIME" && (!Number.isInteger(input.creditDays) || input.creditDays < 10 || input.creditDays > 15)) {
    throw new BadRequestError("Select a payment period from 10 to 15 days.");
  }
  const estimate = input.estimateId
    ? await prisma.estimate.findUnique({ where: { id: input.estimateId }, select: { jobCardId: true } })
    : null;
  const jobCardId = input.jobCardId ?? estimate?.jobCardId ?? null;
  if (input.kind === "ONE_TIME" && (!jobCardId || (input.estimateId && estimate?.jobCardId !== jobCardId))) {
    throw new BadRequestError("Select an estimate or job card for this customer.");
  }
  return prisma.$transaction(async tx => {
    await lockParty(tx, input.customerId);
    if (jobCardId) await tx.$queryRaw`SELECT id FROM "JobCard" WHERE id = ${jobCardId} FOR UPDATE`;
    const [customer] = await tx.$queryRaw<Array<{ id: string; creditType: string; branchId: string }>>(Prisma.sql`
      SELECT id, "branchId", "creditType"::text FROM "Customer" WHERE id = ${input.customerId}
        AND "mergedIntoId" IS NULL
        ${branch ? Prisma.sql`AND "branchId" = ${branch}` : Prisma.empty}
    `);
    if (!customer) throw new NotFoundError("Customer not found.");
    if (customer.creditType !== "NONE") throw new ConflictError("The customer already has credit terms.");
    if (jobCardId) {
      const job = await tx.jobCard.findFirst({
        where: { id: jobCardId, customerId: customer.id, branchId: branch ?? undefined, billedAt: null },
        select: { status: true },
      });
      if (!job || ["CANCELLED", "CANCELED", "BILLED", "DELIVERED", "CLOSED"].includes(job.status.toUpperCase())) {
        throw new BadRequestError("Select an open, unbilled job card for this customer.");
      }
    }
    const [existing] = await tx.$queryRaw<Array<{ id: string; replay: boolean }>>`
      SELECT id, ("createdById" = ${actor.userId} AND amount = ${new Prisma.Decimal(amount)}
        AND "creditDays" = ${input.creditDays} AND reason = ${input.reason}
        AND kind = ${input.kind}::"CreditRequestKind"
        AND "estimateId" IS NOT DISTINCT FROM ${input.estimateId ?? null}::text
        AND "jobCardId" IS NOT DISTINCT FROM ${jobCardId}::text) AS replay
      FROM "CreditControlRequest"
      WHERE "customerId" = ${customer.id} AND status NOT IN ('DECLINED', 'CLOSED')
    `;
    if (existing?.replay) return { id: existing.id };
    if (existing) throw new ConflictError("This customer already has an open credit request.");
    if (input.kind === "SIGNED_MOU") {
      for (const document of input.documents ?? []) {
        if (document.pdf) {
          const pdf = Buffer.from(document.pdf, "base64");
          if (pdf.length > 1536 * 1024 || !pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
            throw new BadRequestError(`${document.type} must be a PDF file no larger than 1.5 MB.`);
          }
          const documentId = randomUUID();
          await tx.customerDocument.create({
            data: { id: documentId, type: document.type, customerId: customer.id,
              url: `/credit-control/documents/${documentId}` },
          });
          await tx.$executeRaw`INSERT INTO "CreditDocumentFile" ("documentId", pdf) VALUES (${documentId}, ${pdf})`;
        } else if (document.url) {
          await tx.customerDocument.create({
            data: { customerId: customer.id, type: document.type, url: document.url },
          });
        }
      }
      await assertOnboardingDocuments(tx, customer.id);
    }
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO "CreditControlRequest"
        (id, "customerId", "jobCardId", "estimateId", kind, amount, "creditDays", reason, "createdById")
      VALUES (${id}, ${customer.id}, ${jobCardId}, ${input.estimateId ?? null}, ${input.kind}::"CreditRequestKind",
        ${new Prisma.Decimal(amount)}, ${input.creditDays}, ${input.reason}, ${actor.userId})
    `;
    await recordRequestDecision(tx, id, "RAISED", actor.userId, input.reason);
    const warning = await notifyCreditRecipients(tx, {
      eventId: id, branchId: customer.branchId, actorId: actor.userId,
      targets: input.kind === "SIGNED_MOU" ? [cooTarget] : [controlTarget],
      type: "CREDIT_REQUEST_RAISED", title: "Credit request raised",
      message: "A credit request is waiting for review.", link: "/credit-control",
    });
    return { id, warning };
  });
}

async function recordRequestDecision(
  tx: Prisma.TransactionClient,
  requestId: string,
  status: Decision | "RAISED",
  actorId: string,
  comment: string,
) {
  await tx.$executeRaw`
    INSERT INTO "CreditRequestDecision" (id, "requestId", status, "actorId", comment)
    VALUES (${randomUUID()}, ${requestId}, ${status}::"CreditRequestStatus", ${actorId}, ${comment})
  `;
}

interface RequestRow {
  id: string;
  customerId: string;
  jobCardId: string | null;
  kind: RequestKind;
  status: Decision | "RAISED" | "CLOSED";
  amount: Prisma.Decimal;
  creditDays: number;
  branchId: string;
  currentType: string;
}

export function canTransitionCreditRequest(kind: RequestKind, status: RequestRow["status"], target: Decision) {
  const final = target === "APPROVED" || target === "DECLINED";
  if (kind === "SIGNED_MOU") return final && status === "RAISED";
  if (target === "UNDER_REVIEW") return status === "RAISED";
  if (final) return status === "RECOMMENDED" || status === "NOT_RECOMMENDED";
  return status === "UNDER_REVIEW";
}

export async function decideCreditRequest(id: string, target: Decision, comment: string, actor: CreditActor) {
  const final = target === "APPROVED" || target === "DECLINED";
  if (final && actor.role !== ROLES.COO) throw new ForbiddenError("Only the COO can decide credit requests.");
  const branch = final ? null : creditControlBranch(actor);
  return prisma.$transaction(async tx => {
    const load = async () => {
      const [row] = await tx.$queryRaw<RequestRow[]>(Prisma.sql`
        SELECT request.id, request.kind::text, request.status::text, request.amount,
          request."creditDays", request."customerId", request."jobCardId",
          customer."branchId", customer."creditType"::text AS "currentType"
        FROM "CreditControlRequest" request
        JOIN "Customer" customer ON customer.id = request."customerId"
        WHERE request.id = ${id} AND customer."mergedIntoId" IS NULL
          ${branch ? Prisma.sql`AND customer."branchId" = ${branch} AND (
          request."jobCardId" IS NULL OR EXISTS (
            SELECT 1 FROM "JobCard" job WHERE job.id = request."jobCardId" AND job."branchId" = ${branch}
          )
        )` : Prisma.empty}
      `);
      if (!row) throw new NotFoundError("Credit request not found.");
      return row;
    };
    const identity = await load();
    await lockParty(tx, identity.customerId);
    if (identity.jobCardId) await tx.$queryRaw`SELECT id FROM "JobCard" WHERE id = ${identity.jobCardId} FOR UPDATE`;
    const request = await load();
    if (request.status === target) {
      const [same] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "CreditRequestDecision" WHERE "requestId" = ${id}
          AND status = ${target}::"CreditRequestStatus" AND "actorId" = ${actor.userId} AND comment = ${comment}
      `;
      if (same) return { id, status: target };
    }
    if (!canTransitionCreditRequest(request.kind, request.status, target)) throw new ConflictError("This decision is unavailable at the current review stage.");
    await tx.$executeRaw`UPDATE "CreditControlRequest" SET status = ${target}::"CreditRequestStatus" WHERE id = ${id}`;
    if (target === "APPROVED") await activateCredit(tx, request, actor.userId);
    await recordRequestDecision(tx, id, target, actor.userId, comment);
    const targets = final
      ? request.kind === "SIGNED_MOU"
        ? [controlTarget]
        : [
            controlTarget,
            { label: "CCU", roles: [ROLES.CCU_OFFICER, ROLES.CCU_MANAGER] },
            { label: "Service manager", roles: [ROLES.SERVICE_MANAGER] },
            { label: "Service advisors", roles: [ROLES.SERVICE_ADVISOR] },
            ...(target === "APPROVED" ? [
              { label: "Workshop manager", roles: [ROLES.WORKSHOP_MANAGER] },
              { ...cooTarget, userId: actor.userId },
            ] : []),
          ]
      : target === "UNDER_REVIEW" ? [] : [cooTarget];
    const wording = target === "APPROVED" ? "approved" : target === "DECLINED" ? "declined" : "ready for COO review";
    const warning = targets.length ? await notifyCreditRecipients(tx, {
      eventId: id, branchId: request.branchId, actorId: actor.userId, targets,
      type: `CREDIT_REQUEST_${target}`, title: `Credit request ${wording}`,
      message: comment, link: "/credit-control",
    }) : null;
    return { id, status: target, warning };
  });
}

async function activateCredit(tx: Prisma.TransactionClient, request: RequestRow, actorId: string) {
  const { customerId, jobCardId, amount, creditDays } = request;
  if (request.currentType !== "NONE") throw new ConflictError("The customer already has credit terms.");
  if (request.kind === "SIGNED_MOU") {
    await assertOnboardingDocuments(tx, customerId);
    // Work and customer approval transactions already lock the job row.
    await tx.$queryRaw`
      SELECT id FROM "JobCard"
      WHERE "customerId" = ${customerId} AND "billedAt" IS NULL
        AND UPPER(status) NOT IN ('BILLED', 'DELIVERED', 'CLOSED', 'CANCELLED', 'CANCELED')
      ORDER BY id FOR UPDATE
    `;
  }
  if (jobCardId) {
    const job = await tx.jobCard.findFirst({
      where: { id: jobCardId, customerId, billedAt: null },
      select: { status: true },
    });
    if (!job || ["CANCELLED", "CANCELED", "BILLED", "DELIVERED", "CLOSED"].includes(job.status.toUpperCase())) {
      throw new ConflictError("The linked job is closed or already billed.");
    }
  }
  const type = request.kind === "ONE_TIME" ? "ONE_TIME_APPROVED" : "SIGNED_MOU";
  await tx.$queryRaw`SELECT set_config('danamotors.credit_terms_actor', ${actorId}, true)`;
  await tx.$executeRaw`
    UPDATE "Customer" SET "creditType" = ${type}::"CreditType", "creditLimit" = ${amount.toNumber()},
      "creditDays" = ${creditDays}, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${customerId}
  `;
  if (request.kind === "SIGNED_MOU") {
    await tx.$executeRaw`
      INSERT INTO "CreditCheck" (id, "estimateId", "customerId", amount)
      SELECT gen_random_uuid()::text, latest.id, ${customerId}, ROUND(latest.amount::numeric, 2)
      FROM "JobCard" job
      CROSS JOIN LATERAL (
        SELECT estimate.id, estimate.amount FROM "Estimate" estimate
        WHERE estimate."jobCardId" = job.id
        ORDER BY estimate.version DESC, estimate."createdAt" DESC, estimate.id DESC LIMIT 1
      ) latest
      WHERE job."customerId" = ${customerId} AND job."billedAt" IS NULL
        AND UPPER(job.status) NOT IN ('BILLED', 'DELIVERED', 'CLOSED', 'CANCELLED', 'CANCELED')
      ON CONFLICT ("estimateId") DO NOTHING
    `;
  }
  if (jobCardId) {
    const latest = await tx.estimate.findFirst({
      where: { jobCardId },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { id: true, amount: true },
    });
    if (latest) await recordEstimateCreditCheck(tx, customerId, latest.id, undefined, latest.amount.toNumber());
  }
}

export async function listCreditRequests(actor: CreditActor, page: number, limit: number) {
  const coo = actor.role === ROLES.COO;
  const branch = coo ? null : creditControlViewBranch(actor);
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    customerId: string;
    customerName: string;
    kind: RequestKind;
    status: RequestRow["status"];
    amount: Prisma.Decimal;
    creditDays: number;
    reason: string;
    jobCardId: string | null;
    decisionComment: string | null;
  }>>(Prisma.sql`
    SELECT request.id, request."customerId", request.kind::text, request.status::text,
      request.amount, request."creditDays", request.reason, request."jobCardId",
      (SELECT decision.comment FROM "CreditRequestDecision" decision
        WHERE decision."requestId" = request.id AND decision.status =
          CASE WHEN request.status = 'CLOSED' THEN 'APPROVED'::"CreditRequestStatus" ELSE request.status END
        AND decision.status <> 'RAISED') AS "decisionComment",
      COALESCE(NULLIF(customer."companyName", ''), CONCAT_WS(' ', customer."firstName", customer."lastName")) AS "customerName"
    FROM "CreditControlRequest" request
    JOIN "Customer" customer ON customer.id = request."customerId"
    WHERE customer."mergedIntoId" IS NULL
    ${branch ? Prisma.sql`AND customer."branchId" = ${branch} AND (
          request."jobCardId" IS NULL OR EXISTS (
            SELECT 1 FROM "JobCard" job WHERE job.id = request."jobCardId" AND job."branchId" = ${branch}
          )
        )` : Prisma.empty}
    ${coo ? Prisma.sql`AND (
      (request.kind = 'SIGNED_MOU' AND request.status = 'RAISED')
      OR request.status IN ('RECOMMENDED', 'NOT_RECOMMENDED')
      OR EXISTS (
        SELECT 1 FROM "CreditRequestDecision" decision
        WHERE decision."requestId" = request.id AND decision."actorId" = ${actor.userId}
          AND decision.status IN ('APPROVED', 'DECLINED')
      )
    )` : Prisma.empty}
    ORDER BY request."createdAt" DESC, request.id DESC
    LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}
  `);
  const requests = rows.slice(0, limit);
  const documentCustomers = requests.filter(row => row.kind === "SIGNED_MOU").map(row => row.customerId);
  const documents = documentCustomers.length ? await prisma.customerDocument.findMany({
    where: { customerId: { in: documentCustomers } },
    select: { customerId: true, type: true, url: true },
    orderBy: [{ uploadedAt: "desc" }, { id: "desc" }],
  }) : [];
  const byCustomer = new Map<string, Array<{ type: string; url: string }>>();
  for (const document of documents) {
    const officialType = requiredCreditDocuments.find(type => type.toLowerCase() === document.type.trim().toLowerCase());
    if (!officialType || !(document.url.startsWith("https://") || /^\/credit-control\/documents\/[a-f0-9-]{36}$/.test(document.url))) continue;
    const list = byCustomer.get(document.customerId) ?? [];
    if (!list.some(item => item.type === officialType)) list.push({ type: officialType, url: document.url });
    byCustomer.set(document.customerId, list);
  }
  return {
    page, limit, hasMore: rows.length > limit,
    requests: requests.map(row => ({ ...row, amount: row.amount.toNumber(), documents: byCustomer.get(row.customerId) ?? [] })),
  };
}

export async function getCreditDocument(id: string, actor: CreditActor) {
  const coo = actor.role === ROLES.COO;
  const branch = coo ? null : creditControlViewBranch(actor);
  const [file] = await prisma.$queryRaw<Array<{ pdf: Buffer }>>(Prisma.sql`
    SELECT file.pdf FROM "CreditDocumentFile" file
    JOIN "CustomerDocument" doc ON doc.id = file."documentId"
    JOIN "Customer" customer ON customer.id = doc."customerId"
    WHERE doc.id = ${id} AND customer."mergedIntoId" IS NULL
      ${branch ? Prisma.sql`AND customer."branchId" = ${branch}` : Prisma.empty}
      ${coo ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "CreditControlRequest" request
        WHERE request."customerId" = customer.id AND request.kind = 'SIGNED_MOU'
          AND (request.status = 'RAISED' OR EXISTS (
            SELECT 1 FROM "CreditRequestDecision" decision WHERE decision."requestId" = request.id
              AND decision."actorId" = ${actor.userId} AND decision.status IN ('APPROVED', 'DECLINED')
          ))
      )` : Prisma.empty}
  `);
  if (!file) throw new NotFoundError("Credit document not found.");
  return Buffer.from(file.pdf);
}
