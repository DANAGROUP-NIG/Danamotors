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
    outstanding: money(new Prisma.Decimal(billedOutstanding).toNumber()),
    reserved: money(new Prisma.Decimal(reservedEstimates).toNumber()),
    available: money(available.toNumber()),
    overLimit: money(Prisma.Decimal.max(0, excess).toNumber()),
    fits: excess.lte(0),
  };
}

export function creditSplit(total: Prisma.Decimal.Value, available: Prisma.Decimal.Value) {
  const amount = new Prisma.Decimal(total).toDecimalPlaces(2);
  const creditPortion = Prisma.Decimal.max(0, Prisma.Decimal.min(amount, available)).toDecimalPlaces(2);
  return { creditPortion, cashPortion: amount.minus(creditPortion) };
}
