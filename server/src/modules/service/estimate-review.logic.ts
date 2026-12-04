import { Prisma, type EstimateLine } from "@prisma/client";
import { z } from "zod";
import { ROLES } from "../../shared/constants/roles";
import { BadRequestError } from "../../shared/errors/appError";

export const reviewIdentity = z.object({
  estimateId: z.string().uuid(),
  updatedAt: z.string().datetime(),
});
const discountInput = z.object({
  lineId: z.string().uuid(),
  type: z.enum(["PERCENTAGE", "VALUE"]),
  value: z
    .string()
    .regex(
      /^\d{1,16}(?:\.\d{1,2})?$/,
      "Enter a non-negative amount with up to two decimal places",
    ),
});
export const reviewDecision = z.discriminatedUnion("action", [
  reviewIdentity.extend({
    action: z.literal("approve"),
    discounts: z.array(discountInput).max(1000),
  }),
  reviewIdentity.extend({
    action: z.literal("reject"),
    remark: z.string().trim().min(1, "Enter a rejection remark").max(1000),
  }),
]);

export const isBranchEstimateAdmin = (
  actor: { role: string; branchId?: string | null },
  branchId: string,
) => actor.role === ROLES.ADMIN && actor.branchId === branchId;

export const reviewedForCustomer = (status?: string) =>
  status === "ESTIMATE_APPROVED" || status === "LEGACY" || status === undefined;

const D = Prisma.Decimal;
const round = (amount: Prisma.Decimal) =>
  amount.toDecimalPlaces(2, D.ROUND_HALF_UP);

/** Allocate each rate group's VAT by rounded cumulative difference, preserving document rounding. */
export function priceReviewLines(
  lines: Pick<
    EstimateLine,
    | "id"
    | "type"
    | "quantity"
    | "rate"
    | "amount"
    | "grossAmount"
    | "payer"
    | "vatRate"
    | "carriedOver"
    | "discountType"
    | "discountValue"
  >[],
  defaultVat: Prisma.Decimal,
  discounts: z.infer<typeof discountInput>[] = [],
) {
  const inputs = new Map(
    discounts.map((discount) => [discount.lineId, discount]),
  );
  if (
    inputs.size !== discounts.length ||
    discounts.some(
      (discount) => !lines.some((line) => line.id === discount.lineId),
    )
  )
    throw new BadRequestError(
      "Choose one discount for each current estimate line",
    );
  const taxable = new Map<string, Prisma.Decimal>();
  return lines.map((line) => {
    const input = inputs.get(line.id);
    const eligible =
      !line.carriedOver &&
      !line.type.startsWith("INCLUDED_") &&
      ["PART", "SERVICE", "LABOUR"].includes(line.type);
    if (input && !eligible)
      throw new BadRequestError(
        "Only current priced part, service and labour lines can be discounted",
      );
    const grossAmount =
      line.grossAmount ??
      (line.type.startsWith("INCLUDED_") || line.carriedOver
        ? line.amount
        : round(line.quantity.times(line.rate)));
    const discountType = input?.type ?? line.discountType ?? null;
    const discountValue = new D(input?.value ?? line.discountValue ?? 0);
    if (discountType === "PERCENTAGE" && discountValue.gt(100))
      throw new BadRequestError("Enter a percentage from 0 to 100");
    const discountAmount =
      discountType === "PERCENTAGE"
        ? round(grossAmount.times(discountValue).div(100))
        : discountValue;
    if (discountAmount.lt(0) || discountAmount.gt(grossAmount))
      throw new BadRequestError("A discount cannot exceed its line amount");
    const netAmount = grossAmount.minus(discountAmount);
    const vatRate =
      line.payer === "CUSTOMER" ? (line.vatRate ?? defaultVat) : new D(0);
    const rate = vatRate.toFixed(2);
    const before = taxable.get(rate) ?? new D(0);
    const after = before.plus(netAmount);
    taxable.set(rate, after);
    const vatAmount = round(after.times(vatRate).div(100)).minus(
      round(before.times(vatRate).div(100)),
    );
    return {
      id: line.id,
      discountType,
      discountValue,
      grossAmount,
      discountAmount,
      netAmount,
      vatRate,
      vatAmount,
      lineTotal: netAmount.plus(vatAmount),
    };
  });
}
