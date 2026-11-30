import { Prisma } from "@prisma/client";
import { money } from "../finance/money";

export function creditPosition(
  limit: Prisma.Decimal.Value,
  billedOutstanding: Prisma.Decimal.Value,
  reservedEstimates: Prisma.Decimal.Value,
  estimateAmount: Prisma.Decimal.Value = 0,
) {
  const outstanding = new Prisma.Decimal(billedOutstanding).plus(reservedEstimates);
  const available = new Prisma.Decimal(limit).minus(outstanding);
  const excess = new Prisma.Decimal(estimateAmount).minus(available);
  return {
    outstanding: money(outstanding.toNumber()),
    available: money(available.toNumber()),
    overLimit: money(Prisma.Decimal.max(0, excess).toNumber()),
    fits: excess.lte(0),
  };
}

export function permitsCreditCheckOverride(): boolean {
  return false;
}

export function blocksNewJobForCredit(creditType: string): boolean {
  return creditType === "ONE_TIME_APPROVED";
}
