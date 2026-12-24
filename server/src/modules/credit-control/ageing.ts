import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { creditControlBranch, type CreditActor } from "./credit-check.service";

const ends = [30, 60, 90, 120, 180, 240, 365, Infinity];
type Bill = { customerId: string; companyName: string; age: number; remaining: Prisma.Decimal; oneTime: boolean };

export function ageBills(bills: Bill[]) {
  const rows = new Map<string, { companyName: string; oneTime: boolean; buckets: Prisma.Decimal[] }>();
  for (const bill of bills) {
    if (bill.age < 0 || bill.remaining.lte(0)) continue;
    const row = rows.get(bill.customerId) ?? { companyName: bill.companyName, oneTime: false, buckets: ends.map(() => new Prisma.Decimal(0)) };
    const index = ends.findIndex(end => bill.age <= end);
    row.buckets[index] = row.buckets[index].plus(bill.remaining);
    row.oneTime ||= bill.oneTime;
    rows.set(bill.customerId, row);
  }
  const totals = ends.map(() => new Prisma.Decimal(0));
  const values = (cells: Prisma.Decimal[]) => [Prisma.Decimal.sum(...cells), ...cells].map(n => n.toNumber());
  const result = Array.from(rows.values(), row => {
    row.buckets.forEach((value, i) => { totals[i] = totals[i].plus(value); });
    return { companyName: row.companyName, oneTime: row.oneTime, values: values(row.buckets) };
  });
  return { rows: result, totals: values(totals) };
}

export async function ageing(actor: CreditActor, asOf: string) {
  const branch = creditControlBranch(actor);
  // Stored timestamps are UTC. Lagos midnight is 23:00 UTC on the preceding day.
  const cutoff = new Date(Date.parse(asOf + "T00:00:00+01:00") + 86400000);
  const bills = await prisma.$queryRaw<Bill[]>`
    SELECT i."customerId", COALESCE(NULLIF(c."companyName",''),concat_ws(' ',c."firstName",c."lastName")) AS "companyName",
      ${asOf}::date - (i."issuedDate" + interval '1 hour')::date AS age, g.id IS NOT NULL AS "oneTime",
      round(i.total::numeric,2) - COALESCE((
        SELECT SUM(round(a.amount::numeric,2)) FROM "ReceiptAllocation" a
        LEFT JOIN "Receipt" r ON r.id=a."receiptId"
        LEFT JOIN "PartyNote" n ON n.id=a."creditNoteId"
        WHERE a."invoiceId"=i.id AND a."adjustedAt"<${cutoff}
          AND (a."reversedAt" IS NULL OR a."reversedAt">=${cutoff})
          AND (r.id IS NULL OR (r."issuedAt"<${cutoff} AND (r."cancelledAt" IS NULL OR r."cancelledAt">=${cutoff})))
          AND (n.id IS NULL OR (n.date<${cutoff} AND (n."cancelledAt" IS NULL OR n."cancelledAt">=${cutoff})))
      ),0) AS remaining
    FROM "Invoice" i JOIN "Customer" c ON c.id=i."customerId"
    LEFT JOIN "OneTimeCreditGrant" g ON g."invoiceId"=i.id
    WHERE c."branchId"=${branch} AND i."billType"='CREDIT' AND i."issuedDate"<${cutoff}
      AND (i."cancelledAt" IS NULL OR i."cancelledAt">=${cutoff})
      AND (upper(i.status) NOT IN ('CANCELLED','CANCELED','VOID') OR i."cancelledAt">=${cutoff})
    ORDER BY "companyName", i."customerId"`;
  return { asOf, ...ageBills(bills) };
}
