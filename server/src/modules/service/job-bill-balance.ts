import type { Prisma } from "@prisma/client";
import type prisma from "../../prisma/client";
import { money } from "../finance/money";

type Db = Prisma.TransactionClient | typeof prisma;

export const activeBill = (status: string) => !["CANCELLED", "CANCELED", "VOID"].includes(status.toUpperCase());

/** The job's active bill: its own, or a consolidated bill it is part of. */
export async function activeBillFor(db: Db, jobCardId: string) {
  const bills = await db.invoice.findMany({
    where: { OR: [{ jobCardId }, { jobCards: { some: { id: jobCardId } } }] },
    orderBy: [{ issuedDate: "desc" }, { id: "desc" }],
    select: { id: true, status: true, total: true, outstandingAmount: true },
  });
  return bills.find((bill) => activeBill(bill.status)) ?? null;
}

/**
 * The invoiced job still has money to collect before delivery: its active bill has a balance and no
 * credit was approved (the same rule as deliveryPaymentProblem for a billed job). The billing officer
 * holds such a job.
 */
export async function hasBalanceToCollect(db: Db, jobCardId: string): Promise<boolean> {
  const job = await db.jobCard.findUniqueOrThrow({ where: { id: jobCardId }, select: { creditApprovedById: true } });
  if (job.creditApprovedById) return false;
  const bill = await activeBillFor(db, jobCardId);
  return !!bill && money(bill.outstandingAmount) > 0;
}
