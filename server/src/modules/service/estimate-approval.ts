import { assertEstimateCreditApproved } from "../credit-control/estimate-credit";
import { signatureState, type ApprovalEvidence } from "./estimate-signature";
import { Prisma, type FindingPayer, type LineDecision } from "@prisma/client";
import {
  serviceChargeDescription,
  serviceChargeReference,
} from "./job-service-charge";
import { BadRequestError } from "../../shared/errors/appError";
import { lineAmount, money, sumMoney } from "../finance/money";

// Part lines carry a snapshot of the record's source (part flag); each source is its own part record.
export type ScopeLine = {
  type: string;
  referenceId?: string | null;
  partSource?: string | null;
  description: string;
  quantity: number;
  rate: number;
  amount: number;
};
type Num = number | { toString(): string };
/** An estimate line as stored (Decimal money) with the staged payer and the customer's answer. */
export type EstimateScopeLine = Omit<
  ScopeLine,
  "quantity" | "rate" | "amount"
> & {
  quantity: Num;
  rate: Num;
  amount: Num;
  payer?: FindingPayer;
  customerDecision?: LineDecision | null;
  discountAmount?: Num | null;
};
export type ApprovalEstimate = {
  id: string;
  version?: number;
  status: string;
  currency?: string;
  amount: Num;
  vatRate?: Num;
  upfrontPaymentPercent?: Num;
  lines: EstimateScopeLine[];
  approvals: ({
    approved: boolean | null;
    customerId: string;
  } & ApprovalEvidence)[];
};
const asScope = (line: EstimateScopeLine): ScopeLine => ({
  ...line,
  quantity: Number(String(line.quantity)),
  rate: Number(String(line.rate)),
  amount: Number(String(line.amount)),
});
// Every operation gate must load the evidence used to verify the signed revision.
export const latestEstimateQuery = {
  orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  take: 1,
  include: {
    lines: true,
    approvals: {
      include: {
        signature: {
          select: {
            estimateVersion: true,
            totalSigned: true,
            contentHash: true,
            hashVersion: true,
          },
        },
      },
    },
  },
} satisfies Prisma.EstimateFindManyArgs;
const baseType = (type: string) => type.replace("INCLUDED_", "");
const key = (line: ScopeLine) =>
  `${baseType(line.type)}:${line.referenceId ?? ""}`;

/** Spread the approved discount across actual quantities, preserving kobo across split issues. */
export function applyApprovedScopeDiscounts<T extends ScopeLine>(
  estimate: ApprovalEstimate | undefined,
  actual: T[],
): T[] {
  const planned = new Map(
    (estimate?.lines ?? [])
      .filter(
        (line) =>
          line.customerDecision !== "DECLINED" &&
          line.discountAmount != null &&
          ["PART", "LABOUR"].includes(line.type),
      )
      .map((line) => [`${line.type}:${line.referenceId ?? ""}`, line]),
  );
  const used = new Map<string, Prisma.Decimal>();
  return actual.map((line) => {
    const id = key(line);
    const source = planned.get(id);
    if (!source || line.quantity <= 0) return line;
    const quantity = new Prisma.Decimal(String(source.quantity));
    if (quantity.lte(0)) return line;
    const discount = new Prisma.Decimal(String(source.discountAmount));
    const before = used.get(id) ?? new Prisma.Decimal(0);
    const after = Prisma.Decimal.min(quantity, before.plus(line.quantity));
    used.set(id, after);
    const share = (count: Prisma.Decimal) =>
      discount
        .times(count)
        .div(quantity)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    return {
      ...line,
      amount: Prisma.Decimal.max(
        0,
        new Prisma.Decimal(line.amount).minus(
          share(after).minus(share(before)),
        ),
      ).toNumber(),
    };
  });
}

export function reviewApprovedScope(
  estimate: ApprovalEstimate | undefined,
  actual: ScopeLine[],
  customerId?: string | null,
) {
  const approved =
    !!estimate &&
    estimate.status.toUpperCase() === "APPROVED" &&
    estimate.approvals.some(
      (a) =>
        a.approved === true &&
        a.customerId === customerId &&
        signatureState(estimate, a) !== "invalid",
    );
  const issues: string[] = [];
  const invalid = estimate?.approvals.some(
    (a) => signatureState(estimate, a) === "invalid",
  );
  if (invalid)
    issues.push(
      "Estimate signature is invalid. Revise and obtain a new signature.",
    );
  if (!approved)
    issues.push(
      !estimate
        ? "Prepare an estimate and record customer approval first."
        : "The latest estimate needs customer approval.",
    );
  if (estimate?.currency && estimate.currency !== "NGN")
    issues.push("Create an NGN estimate revision before proceeding.");
  const expected = new Map<string, ScopeLine>();
  // Declined lines are not part of the approved scope; the work and the bill must leave them out.
  for (const line of (estimate?.lines ?? [])
    .filter((row) => row.customerDecision !== "DECLINED")
    .map(asScope)) {
    if (line.type === "COMPLAINT") continue;
    if (expected.has(key(line)))
      issues.push(
        `Revise the estimate to remove duplicate scope: ${line.description}.`,
      );
    expected.set(key(line), line);
  }
  const grouped = new Map<string, ScopeLine>();
  for (const line of applyApprovedScopeDiscounts(estimate, actual)) {
    const previous = grouped.get(key(line));
    grouped.set(
      key(line),
      previous
        ? {
            ...previous,
            quantity: previous.quantity + line.quantity,
            amount: sumMoney([previous.amount, line.amount]),
            rate: Math.max(previous.rate, line.rate),
          }
        : { ...line },
    );
  }
  const rows = [...new Set([...expected.keys(), ...grouped.keys()])].map(
    (id) => {
      const planned = expected.get(id);
      const used = grouped.get(id);
      const included = !!planned?.type.startsWith("INCLUDED_");
      const actualAmount = included ? 0 : money(used?.amount ?? 0);
      const approvedAmount = included ? 0 : money(planned?.amount ?? 0);
      let reason: string | null = null;
      if (used && !planned) reason = "Not in approved scope";
      else if (used && planned && used.quantity > planned.quantity + 0.000001)
        reason = "Quantity / hours exceed approval";
      else if (
        used &&
        planned &&
        !included &&
        (money(used.rate) > money(planned.rate) ||
          actualAmount > approvedAmount)
      )
        reason = "Charge exceeds approval";
      if (reason)
        issues.push(
          `${used?.description ?? planned?.description}: ${reason}. Revise the estimate and obtain approval.`,
        );
      return {
        type: baseType((used ?? planned)!.type),
        referenceId: (used ?? planned)!.referenceId,
        partSource: (used ?? planned)!.partSource ?? null,
        description: (used ?? planned)!.description,
        approvedQuantity: planned?.quantity ?? 0,
        actualQuantity: used?.quantity ?? 0,
        approvedAmount,
        actualAmount,
        difference: money(actualAmount - approvedAmount),
        included,
        reason,
      };
    },
  );
  return {
    estimateId: estimate?.id ?? null,
    status: invalid
      ? "Invalid"
      : !estimate
        ? "Draft"
        : approved
          ? issues.length
            ? "Revision Required"
            : "Approved"
          : estimate.status.toUpperCase() === "DECLINED"
            ? "Revision Required"
            : "Awaiting Approval",
    canBill: issues.length === 0,
    issues,
    rows,
    approvedSubtotal: sumMoney(rows.map((row) => row.approvedAmount)),
    actualSubtotal: sumMoney(rows.map((row) => row.actualAmount)),
  };
}

/**
 * The revision that sets the approved scope for work. Normally the latest. While a supplementary
 * revision (repair, phase 6) waits for the customer, the revision it replaced still governs, so the
 * work already approved continues; the new lines join the scope once the customer approves them.
 */
export function governingEstimate<
  T extends ApprovalEstimate & { supplementary?: boolean },
>(newestFirst: T[]): T | undefined {
  const [latest, previous] = newestFirst;
  if (!latest?.supplementary || latest.approvals.length || !previous)
    return latest;
  // The replaced revision is marked superseded; for the gate it keeps the status its decision gave it.
  const decided = previous.approvals.find(
    (approval) => approval.approved !== null,
  );
  return decided
    ? { ...previous, status: decided.approved ? "Approved" : "Declined" }
    : previous;
}

// Call while holding the JobCard row lock. All estimate decisions and work writes share it.
export async function assertApprovedOperation(
  tx: Prisma.TransactionClient,
  jobCardId: string,
  customerId: string | null,
  actual: ScopeLine[],
  operation?: "parts issue",
) {
  const estimates = await tx.estimate.findMany({
    where: { jobCardId },
    ...latestEstimateQuery,
    take: 2,
  });
  const review = reviewApprovedScope(
    governingEstimate(estimates),
    actual,
    customerId,
  );
  if (!review.canBill) {
    const reason = review.issues.join(" ");
    if (operation === "parts issue") {
      throw new BadRequestError(
        `Cannot issue parts. ${reason} Ask the service advisor to resolve the estimate and record customer approval, then retry the issue.`,
      ).withCode("PARTS_ISSUE_ESTIMATE_APPROVAL_REQUIRED");
    }
    throw new BadRequestError(reason);
  }
  await assertEstimateCreditApproved(tx, customerId, estimates[0]?.id);
  return review;
}

export async function assertRecordedScope(
  tx: Prisma.TransactionClient,
  jobCardId: string,
) {
  const card = await tx.jobCard.findUniqueOrThrow({
    where: { id: jobCardId },
    include: {
      service: true,
      serviceType: { select: { description: true } },
      partIssuances: {
        include: {
          sparePart: true,
          returns: true,
          requisitionLine: {
            include: { requisition: { select: { status: true } } },
          },
        },
      },
      labourLines: { include: { chargeLine: true } },
    },
  });
  const lines: ScopeLine[] = [];
  const chargeReference = serviceChargeReference(card);
  const charge =
    card.serviceCharge == null ? 0 : money(card.serviceCharge.toNumber());
  if (chargeReference)
    lines.push({
      type: "SERVICE",
      referenceId: chargeReference,
      description: serviceChargeDescription(card),
      quantity: 1,
      rate: charge,
      amount: charge,
    });
  for (const row of card.partIssuances) {
    if (row.requisitionLine?.requisition.status === "CANCELLED") continue;
    const quantity =
      row.quantity -
      row.returns
        .filter(
          (r) => !["REJECTED", "CANCELLED"].includes(r.status.toUpperCase()),
        )
        .reduce((sum, r) => sum + r.quantity, 0);
    if (quantity > 0) {
      if (row.requisitionLine) {
        const rate = row.requisitionLine.rate.toNumber();
        lines.push({
          type: "PART",
          referenceId: row.sparePartId,
          partSource: row.partSource,
          description: row.requisitionLine.description,
          quantity,
          rate,
          amount: lineAmount(quantity, rate),
        });
        continue;
      }
      if (row.sparePart.retailRate == null)
        throw new BadRequestError(
          "Set the part retail rate before completing this job",
        );
      lines.push({
        type: "PART",
        referenceId: row.sparePartId,
        partSource: row.partSource ?? row.sparePart.partFlag,
        description: row.sparePart.name,
        quantity,
        rate: row.sparePart.retailRate,
        amount: money(quantity * row.sparePart.retailRate),
      });
    }
  }
  for (const row of card.labourLines) {
    if (row.labourSlipId && !row.chargeLine)
      throw new BadRequestError("Labour slip charge is missing");
    lines.push({
      type: "LABOUR",
      referenceId: row.labourItemId,
      description: row.description,
      quantity: row.labourSlipId ? row.chargeLine!.quantity : row.hours,
      rate: row.rate,
      amount: row.amount,
    });
  }
  return assertApprovedOperation(tx, jobCardId, card.customerId, lines);
}
