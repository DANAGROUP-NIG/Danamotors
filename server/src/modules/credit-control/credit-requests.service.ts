import { creditDocuments } from "./document-storage";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/appError";
import { lockParty } from "../finance/party-account.service";
import { money } from "../finance/money";
import { creditControlBranch, creditControlViewBranch, type CreditActor } from "./credit-check.service";
import { notifyCreditRecipients } from "./credit-notifications";

const configuredCreditDocuments = process.env.CREDIT_CONTROL_REQUIRED_DOCUMENTS
  ?.split(",").map(type => type.trim()).filter(Boolean) ?? [];
export const requiredCreditDocuments = configuredCreditDocuments.length
  ? [...new Map(configuredCreditDocuments.map(type => [type.toLowerCase(), type])).values()]
  : [];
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
  draft?: boolean;
}

const vpTarget = { label: "VP", roles: [ROLES.VP], allBranches: true };
const controlTarget = { label: "Credit Control", roles: [ROLES.CREDIT_CONTROL] };

const raiseRoles = new Set<string>([
  ROLES.CCU_MANAGER, ROLES.GENERAL_CCU_MANAGER, ROLES.CCU_OFFICER,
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
    where: { customerId, OR: [{ mimeType: { not: null } }, { creditFile: { isNot: null } }] },
    select: { type: true },
  });
  const present = new Set(documents.map(document => document.type.trim().toLowerCase()));
  const missing = requiredCreditDocuments.filter(type => !present.has(type.toLowerCase()));
  if (missing.length) throw new BadRequestError(`Upload the required documents: ${missing.join(", ")}.`);
}

export async function raiseCreditRequest(input: RequestInput, actor: CreditActor) {
  const branch = raiseBranch(actor, input.kind);
  if (input.kind === "SIGNED_MOU" && (input.jobCardId || input.estimateId)) throw new BadRequestError("Submit the MOU against the corporate customer only.");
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
    const [customer] = await tx.$queryRaw<Array<{ id: string; type: string; creditType: string; branchId: string }>>(Prisma.sql`
      SELECT id, type, "branchId", "creditType"::text FROM "Customer" WHERE id = ${input.customerId}
        AND "mergedIntoId" IS NULL
        ${branch ? Prisma.sql`AND "branchId" = ${branch}` : Prisma.empty}
    `);
    if (!customer) throw new NotFoundError("Customer not found.");
    if (customer.type !== "CORPORATE") throw new BadRequestError("Only corporate customers can request credit.");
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
    if (existing?.replay && input.kind === "SIGNED_MOU" && input.draft) return { id: existing.id };
    if (existing) throw new ConflictError("This customer already has an open credit request.");
    if (input.kind === "SIGNED_MOU") {
      if (!input.draft) await assertOnboardingDocuments(tx, customer.id);
    }
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO "CreditControlRequest"
        (id, "customerId", "jobCardId", "estimateId", kind, amount, "creditDays", reason, "createdById")
      VALUES (${id}, ${customer.id}, ${jobCardId}, ${input.estimateId ?? null}, ${input.kind}::"CreditRequestKind",
        ${new Prisma.Decimal(amount)}, ${input.creditDays}, ${input.reason}, ${actor.userId})
    `;
    await recordRequestDecision(tx, id, "RAISED", actor.userId, input.reason);
    if (input.draft && input.kind === "SIGNED_MOU") {
      await tx.$executeRaw`UPDATE "CreditControlRequest" SET "isDraft"=true WHERE id=${id}`;
      return { id, warning: null };
    }
    const warning = await notifyCreditRecipients(tx, {
      eventId: id, branchId: customer.branchId, actorId: actor.userId,
      targets: input.kind === "SIGNED_MOU" ? [vpTarget] : [controlTarget, vpTarget],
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
  customerType: string;
  currentType: string;
}

export function canTransitionCreditRequest(kind: RequestKind, status: RequestRow["status"], target: Decision) {
  const final = target === "APPROVED" || target === "DECLINED";
  if (kind === "SIGNED_MOU") return final && status === "RAISED";
  if (target === "UNDER_REVIEW") return status === "RAISED";
  if (final) return status === "RAISED" || status === "UNDER_REVIEW" || status === "RECOMMENDED" || status === "NOT_RECOMMENDED";
  return status === "UNDER_REVIEW";
}

export async function decideCreditRequest(id: string, target: Decision, comment: string, actor: CreditActor) {
  const final = target === "APPROVED" || target === "DECLINED";
  if (final && actor.role !== ROLES.VP) throw new ForbiddenError("Only the VP can decide credit requests.");
  if (!comment.trim()) throw new BadRequestError("Enter a remark for this decision.");
  const branch = final ? null : creditControlBranch(actor);
  return prisma.$transaction(async tx => {
    const load = async () => {
      const [row] = await tx.$queryRaw<RequestRow[]>(Prisma.sql`
        SELECT request.id, request.kind::text, request.status::text, request.amount,
          request."creditDays", request."customerId", request."jobCardId",
          customer.type AS "customerType", customer."branchId", customer."creditType"::text AS "currentType"
        FROM "CreditControlRequest" request
        JOIN "Customer" customer ON customer.id = request."customerId"
        WHERE request.id = ${id} AND NOT request."isDraft" AND customer."mergedIntoId" IS NULL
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
    if (request.kind === "ONE_TIME") {
      if (final) await tx.$executeRaw`UPDATE "OneTimeCreditGrant" SET "vpRemark"=${comment}, "decidedById"=${actor.userId}, "decidedAt"=CURRENT_TIMESTAMP WHERE id=${id}`;
      else if (target !== "UNDER_REVIEW") await tx.$executeRaw`UPDATE "OneTimeCreditGrant" SET "creditOfficerRecommendation"=${comment}, "recommendedById"=${actor.userId} WHERE id=${id}`;
    }
    const targets = final
      ? request.kind === "SIGNED_MOU"
        ? [controlTarget]
        : [
            controlTarget,
            { label: "CCU", roles: [ROLES.CCU_OFFICER, ROLES.CCU_MANAGER, ROLES.GENERAL_CCU_MANAGER] },
            { label: "Service manager", roles: [ROLES.SERVICE_MANAGER] },
            { label: "Service advisors", roles: [ROLES.SERVICE_ADVISOR] },
            ...(target === "APPROVED" ? [
              { label: "Workshop manager", roles: [ROLES.WORKSHOP_MANAGER] },
              { ...vpTarget, userId: actor.userId },
            ] : []),
          ]
      : target === "UNDER_REVIEW" ? [] : [vpTarget];
    const wording = target === "APPROVED" ? "approved" : target === "DECLINED" ? "declined" : "ready for VP review";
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
  if (request.customerType !== "CORPORATE") throw new BadRequestError("Only corporate customers can receive credit.");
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
  if (request.kind === "ONE_TIME") return;
  const type = "SIGNED_MOU";
  await tx.$queryRaw`SELECT set_config('danamotors.credit_terms_actor', ${actorId}, true)`;
  await tx.$executeRaw`
    UPDATE "Customer" SET "creditType" = ${type}::"CreditType", "creditLimit" = ${amount.toNumber()},
      "creditDays" = ${creditDays}, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${customerId}
  `;
}

export async function listCreditRequests(actor: CreditActor, page: number, limit: number) {
  const vp = actor.role === ROLES.VP;
  const branch = vp ? null : creditControlBranch(actor);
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
    SELECT request.id, request."isDraft", request."customerId", request.kind::text,
      CASE WHEN grant_record.status IN ('USED','SETTLED','CLOSED','CANCELLED') THEN grant_record.status ELSE request.status::text END AS status,
      request.amount, request."creditDays", request.reason, request."jobCardId",
      (SELECT decision.comment FROM "CreditRequestDecision" decision
        WHERE decision."requestId" = request.id AND decision.status =
          CASE WHEN request.status = 'CLOSED' THEN 'APPROVED'::"CreditRequestStatus" ELSE request.status END
        AND decision.status <> 'RAISED') AS "decisionComment",
      COALESCE(NULLIF(customer."companyName", ''), CONCAT_WS(' ', customer."firstName", customer."lastName")) AS "customerName"
    FROM "CreditControlRequest" request
    LEFT JOIN "OneTimeCreditGrant" grant_record ON grant_record.id=request.id
    JOIN "Customer" customer ON customer.id = request."customerId"
    WHERE customer."mergedIntoId" IS NULL
    ${branch ? Prisma.sql`AND customer."branchId" = ${branch} AND (
          request."jobCardId" IS NULL OR EXISTS (
            SELECT 1 FROM "JobCard" job WHERE job.id = request."jobCardId" AND job."branchId" = ${branch}
          )
        )` : Prisma.empty}
    ${vp ? Prisma.sql`AND NOT request."isDraft" AND (
      request.status IN ('RAISED', 'UNDER_REVIEW')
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
    select: { customerId: true, type: true, url: true, mimeType: true, fileName: true, sizeBytes: true, uploadedAt: true, uploadedById: true, documentType: true },
    orderBy: [{ uploadedAt: "desc" }, { id: "desc" }],
  }) : [];
  const byCustomer = new Map<string, Array<{ type: string; url: string }>>();
  for (const document of documents) {
    const officialType = requiredCreditDocuments.find(type => type.toLowerCase() === document.type.trim().toLowerCase());
    if ((!officialType && !document.mimeType) || !(document.url.startsWith("https://") || /^\/credit-control\/documents\/[a-f0-9-]{36}$/.test(document.url))) continue;
    const list = byCustomer.get(document.customerId) ?? [];
    list.push({ ...document, type: officialType ?? document.type });
    byCustomer.set(document.customerId, list);
  }
  return {
    page, limit, hasMore: rows.length > limit,
    requests: requests.map(row => ({ ...row, amount: row.amount.toNumber(), documents: byCustomer.get(row.customerId) ?? [] })),
  };
}

export async function getCreditDocument(id: string, actor: CreditActor) {
  const vp = actor.role === ROLES.VP;
  const branch = vp ? null : creditControlViewBranch(actor);
  const [file] = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT doc.id FROM "CustomerDocument" doc
    JOIN "Customer" customer ON customer.id = doc."customerId"
    WHERE doc.id = ${id} AND customer."mergedIntoId" IS NULL
      ${branch ? Prisma.sql`AND customer."branchId" = ${branch}` : Prisma.empty}
      ${vp ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "CreditControlRequest" request
        WHERE request."customerId" = customer.id AND NOT request."isDraft" AND request.kind = 'SIGNED_MOU'
          AND (request.status = 'RAISED' OR EXISTS (
            SELECT 1 FROM "CreditRequestDecision" decision WHERE decision."requestId" = request.id
              AND decision."actorId" = ${actor.userId} AND decision.status IN ('APPROVED', 'DECLINED')
          ))
      )` : Prisma.empty}
  `);
  if (!file) throw new NotFoundError("Credit document not found.");
  const result = await creditDocuments.read(prisma, id);
  if (!result) throw new NotFoundError("Credit document not found.");
  return result;
}

export async function submitDraft(id: string, actor: CreditActor) {
  const branchId = creditControlBranch(actor);
  return prisma.$transaction(async tx => {
    const [draft] = await tx.$queryRaw<Array<{ customerId: string }>>`
      SELECT r."customerId" FROM "CreditControlRequest" r JOIN "Customer" c ON c.id=r."customerId"
      WHERE r.id=${id} AND r."isDraft" AND r.kind='SIGNED_MOU' AND c."branchId"=${branchId}
      AND c.type='CORPORATE' AND c."mergedIntoId" IS NULL AND c."creditType"='NONE' FOR UPDATE`;
    if (!draft) throw new BadRequestError("Select an unsubmitted draft for a corporate customer in your branch.");
    await assertOnboardingDocuments(tx, draft.customerId);
    await tx.$executeRaw`UPDATE "CreditControlRequest" SET "isDraft"=false WHERE id=${id}`;
    const warning = await notifyCreditRecipients(tx, { eventId: id, branchId, actorId: actor.userId, targets: [vpTarget],
      type: "CREDIT_REQUEST_RAISED", title: "Credit profile submitted", message: "Review the signed MOU request.", link: "/credit-control" });
    return { id, warning };
  });
}
