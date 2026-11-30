import { Prisma } from "@prisma/client";
import { lagosDay } from "../finance/credit-terms";
import { creditPosition } from "./credit-policy";

interface ExposureRow {
  customerId: string;
  creditLimit: Prisma.Decimal;
  billedOutstanding: Prisma.Decimal;
  reservedEstimates: Prisma.Decimal;
  overdueBills: number;
  overdueAmount: Prisma.Decimal;
}

/** Call with authorised customer IDs. The limit belongs to the customer across all branches. */
export async function creditExposure(
  tx: Prisma.TransactionClient,
  customerIds: readonly string[],
) {
  if (!customerIds.length) return new Map<string, ReturnType<typeof mapExposure>>();
  const ids = Prisma.join(customerIds);
  const today = lagosDay(new Date());
  const rows = await tx.$queryRaw<ExposureRow[]>(Prisma.sql`
    WITH unpaid AS (
      SELECT "customerId", SUM(ROUND("outstandingAmount"::numeric, 2)) AS balance,
        COUNT(*) FILTER (WHERE ("dueDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date < ${today}::date)::int AS overdue_count,
        SUM(ROUND("outstandingAmount"::numeric, 2)) FILTER (
          WHERE ("dueDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date < ${today}::date
        ) AS overdue_amount
      FROM "Invoice"
      WHERE "customerId" IN (${ids})
        AND "cancelledAt" IS NULL
        AND UPPER(status) NOT IN ('CANCELLED', 'CANCELED', 'VOID')
        AND ROUND("outstandingAmount"::numeric, 2) > 0
      GROUP BY "customerId"
    ), reserved AS (
      SELECT check_record."customerId", SUM(check_record.amount) AS balance
      FROM "CreditCheck" check_record
      JOIN "Estimate" estimate ON estimate.id = check_record."estimateId"
      JOIN "JobCard" job ON job.id = estimate."jobCardId"
      WHERE check_record."customerId" IN (${ids})
        AND check_record.status = 'APPROVED'
        AND job."customerId" = check_record."customerId"
        AND job."billedAt" IS NULL
        AND UPPER(job.status) NOT IN ('BILLED', 'CANCELLED', 'CANCELED', 'DELIVERED', 'CLOSED')
      GROUP BY check_record."customerId"
    )
    SELECT customer.id AS "customerId",
      ROUND(COALESCE(customer."creditLimit", 0)::numeric, 2) AS "creditLimit",
      COALESCE(unpaid.balance, 0) AS "billedOutstanding",
      COALESCE(reserved.balance, 0) AS "reservedEstimates",
      COALESCE(unpaid.overdue_count, 0) AS "overdueBills",
      COALESCE(unpaid.overdue_amount, 0) AS "overdueAmount"
    FROM "Customer" customer
    LEFT JOIN unpaid ON unpaid."customerId" = customer.id
    LEFT JOIN reserved ON reserved."customerId" = customer.id
    WHERE customer.id IN (${ids})
  `);
  return new Map(rows.map(row => [row.customerId, mapExposure(row)]));
}

function mapExposure(row: ExposureRow) {
  return {
    ...creditPosition(row.creditLimit, row.billedOutstanding, row.reservedEstimates),
    overdueBills: row.overdueBills,
    overdueAmount: row.overdueAmount.toNumber(),
  };
}

export async function customerCreditSummary(
  tx: Prisma.TransactionClient,
  customerId: string,
  estimateId?: string,
  branchId?: string | null,
) {
  const [credit] = await tx.$queryRaw<Array<{
    creditType: "SIGNED_MOU" | "ONE_TIME_APPROVED";
    creditLimit: number | null;
    creditDays: number | null;
    checkStatus: "PENDING" | "APPROVED" | "DECLINED" | "SUPERSEDED" | null;
  }>>(Prisma.sql`
    SELECT customer."creditType"::text, customer."creditLimit", customer."creditDays",
      credit.status::text AS "checkStatus"
    FROM "Customer" customer
    LEFT JOIN "CreditCheck" credit ON credit."customerId" = customer.id AND credit."estimateId" = ${estimateId ?? null}
    WHERE customer.id = ${customerId} AND customer."creditType" <> 'NONE'
      ${branchId === undefined ? Prisma.empty : Prisma.sql`AND customer."branchId" = ${branchId}`}
  `);
  if (!credit) return null;
  return { ...credit, exposure: (await creditExposure(tx, [customerId])).get(customerId) };
}

export async function estimateCreditStatuses(tx: Prisma.TransactionClient, jobCardId: string) {
  const rows = await tx.$queryRaw<Array<{ estimateId: string; status: "PENDING" | "APPROVED" | "DECLINED" | "SUPERSEDED" }>>`
    SELECT credit."estimateId", credit.status::text
    FROM "CreditCheck" credit JOIN "Estimate" estimate ON estimate.id = credit."estimateId"
    WHERE estimate."jobCardId" = ${jobCardId}
  `;
  return Object.fromEntries(rows.map(row => [row.estimateId, row.status]));
}
