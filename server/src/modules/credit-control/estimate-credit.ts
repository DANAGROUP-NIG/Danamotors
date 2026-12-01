import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { BadRequestError } from "../../shared/errors/appError";
import { permitsCreditCheckOverride } from "./credit-policy";

export async function recordEstimateCreditCheck(
  tx: Prisma.TransactionClient,
  customerId: string | null,
  estimateId: string,
  previousEstimateId: string | undefined,
  amount: number,
) {
  if (!customerId) return;
  if (previousEstimateId) {
    await tx.$executeRaw`
      UPDATE "CreditCheck" SET status = 'SUPERSEDED'
      WHERE "estimateId" = ${previousEstimateId} AND status <> 'SUPERSEDED'
    `;
  }
  await tx.$executeRaw`
    INSERT INTO "CreditCheck" (id, "customerId", "estimateId", amount)
    SELECT ${randomUUID()}, id, ${estimateId}, ${new Prisma.Decimal(amount)}
    FROM "Customer" customer
    WHERE id = ${customerId} AND (
      "creditType" = 'SIGNED_MOU' OR ("creditType" = 'ONE_TIME_APPROVED' AND EXISTS (
        SELECT 1 FROM "CreditControlRequest" request
        JOIN "Estimate" estimate ON estimate."jobCardId" = request."jobCardId"
        WHERE estimate.id = ${estimateId} AND request."customerId" = customer.id
          AND request.kind = 'ONE_TIME' AND request.status = 'APPROVED'
      ))
    )
    ON CONFLICT ("estimateId") DO NOTHING
  `;
}

export async function assertEstimateCreditApproved(
  tx: Prisma.TransactionClient,
  customerId: string | null,
  estimateId: string | undefined,
) {
  if (!customerId) return;
  const [credit] = await tx.$queryRaw<Array<{ required: boolean; approved: boolean }>>`
    SELECT customer."creditType" <> 'NONE' AS required,
      EXISTS (
        SELECT 1 FROM "CreditCheck"
        WHERE "customerId" = customer.id AND "estimateId" = ${estimateId ?? null}
          AND status = 'APPROVED'
      ) AS approved
    FROM "Customer" customer
    WHERE customer.id = ${customerId}
  `;
  if (credit?.required && !credit.approved && !permitsCreditCheckOverride()) {
    throw new BadRequestError(
      "Credit Control must approve the latest estimate before this job can proceed.",
    ).withCode("CREDIT_CHECK_APPROVAL_REQUIRED");
  }
}

export async function creditDeliveryAuthorization(
  tx: Prisma.TransactionClient,
  customerId: string | null,
  jobCardId: string,
) {
  if (!customerId) return null;
  const [credit] = await tx.$queryRaw<Array<{ limit: Prisma.Decimal | null }>>`
    SELECT (
      SELECT credit.amount
      FROM "Estimate" estimate
      JOIN "CreditCheck" credit ON credit."estimateId" = estimate.id
      WHERE estimate."jobCardId" = ${jobCardId} AND credit."customerId" = customer.id
        AND credit.status = 'APPROVED'
        AND NOT EXISTS (
          SELECT 1 FROM "Estimate" successor WHERE successor."supersedesId" = estimate.id
        )
      ORDER BY estimate.version DESC, estimate."createdAt" DESC, estimate.id DESC
      LIMIT 1
    ) AS "limit"
    FROM "Customer" customer
    WHERE customer.id = ${customerId} AND customer."creditType" <> 'NONE'
  `;
  return credit ?? null;
}
