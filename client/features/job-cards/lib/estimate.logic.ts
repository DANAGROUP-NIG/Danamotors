import { z } from "zod";
import { formatMoney, formatQuantity } from "@/lib/format";
import type {
  DraftLinePayload,
  EstimateLine,
  EstimatePayer,
  EstimateTotals,
  JobEstimateStep,
  LineDecision,
  LineKind,
  ManualExemption,
} from "../types/job-estimate.types";

/**
 * The staged estimate on the client. Totals mirror server/src/modules/service/job-estimate.logic.ts
 * exactly (whole kobo, VAT once on the subtotal, rounded half up); both are tested against the same
 * fixtures (server/src/modules/service/estimate-totals.fixtures.json).
 */

/** "12,345.67" or 12345.67 to whole kobo, without binary rounding. */
export function toKobo(value: string | number): number {
  const text = typeof value === "number" ? value.toFixed(2) : value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new RangeError(`Not a money amount: ${text}`);
  const kobo = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -kobo : kobo;
}

export function fromKobo(kobo: number): string {
  const sign = kobo < 0 ? "-" : "";
  const abs = Math.abs(kobo);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** amount x percent / 100, rounded half up, both in hundredths. */
export function percentOf(kobo: number, percentHundredths: number): number {
  return Number(
    (BigInt(kobo) * BigInt(percentHundredths) + BigInt(5000)) / BigInt(10000),
  );
}

type TotalsLine = {
  payer: EstimatePayer;
  amount: string;
  customerDecision?: LineDecision | null;
  vatRate?: string;
};

export function estimateTotals(
  lines: TotalsLine[],
  vatRate: string,
): EstimateTotals {
  const customer = lines.filter((line) => line.payer === "CUSTOMER");
  const approved = customer.filter(
    (line) => line.customerDecision !== "DECLINED",
  );
  const sum = (rows: TotalsLine[]) =>
    rows.reduce((total, line) => total + toKobo(line.amount), 0);
  const customerSubtotal = sum(customer);
  const approvedSubtotal = sum(approved);
  const vatFor = (rows: TotalsLine[]) => {
    const groups = new Map<number, number>();
    for (const line of rows) {
      const rate = toKobo(line.vatRate ?? vatRate);
      groups.set(rate, (groups.get(rate) ?? 0) + toKobo(line.amount));
    }
    return [...groups].reduce(
      (total, [rate, subtotal]) => total + percentOf(subtotal, rate),
      0,
    );
  };
  const vat = vatFor(customer);
  const approvedVat = vatFor(approved);
  return {
    customerSubtotal: fromKobo(customerSubtotal),
    vat: fromKobo(vat),
    customerTotal: fromKobo(customerSubtotal + vat),
    otherPayerTotal: fromKobo(
      sum(lines.filter((line) => line.payer !== "CUSTOMER")),
    ),
    approvedSubtotal: fromKobo(approvedSubtotal),
    approvedVat: fromKobo(approvedVat),
    approvedTotal: fromKobo(approvedSubtotal + approvedVat),
    customerLineCount: customer.length,
    declinedCount: customer.length - approved.length,
  };
}

/** The advance percentage is kept to 12 decimal places, so a typed naira amount converts back exactly. */
const PERCENT_PLACES = 12;
// 10^12, written out: older build targets turn ** into Math.pow, which cannot take a BigInt.
const PERCENT_SCALE = BigInt("1" + "0".repeat(PERCENT_PLACES));
const HUNDRED = BigInt(100);
const TWO = BigInt(2);

/** "46.511627906977" or 60 as whole units of 10^-12 percent. */
function percentUnits(percent: string | number): bigint {
  const text =
    typeof percent === "number"
      ? percent.toFixed(PERCENT_PLACES)
      : percent.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new RangeError(`Not a percentage: ${text}`);
  const fraction = (match[2] ?? "")
    .padEnd(PERCENT_PLACES, "0")
    .slice(0, PERCENT_PLACES);
  return BigInt(match[1]) * PERCENT_SCALE + BigInt(fraction);
}

/** The suggested advance: the percentage of the customer total, rounded half up to the kobo. */
export function suggestedAdvance(
  total: string,
  percent: string | number,
): string {
  const units = percentUnits(percent);
  if (units > HUNDRED * PERCENT_SCALE)
    throw new RangeError("Advance percentage must be between 0 and 100");
  const denominator = HUNDRED * PERCENT_SCALE;
  const kobo =
    (BigInt(toKobo(total)) * units * TWO + denominator) / (TWO * denominator);
  return fromKobo(Number(kobo));
}

/** The typed advance, without thousands separators, as the money string the helpers take. */
export interface AdvanceReceiveState {
  /** Whether the billing officer can take (or link) another advance payment. */
  open: boolean;
  /** Shown beside the Receive advance button: why it is closed, or what is left after a part payment. */
  note: string | null;
}

/**
 * Receive advance closes once the suggested advance is paid in full; further money is taken on the
 * invoice at billing. After a part payment it stays open and says what is left to pay.
 */
export function advanceReceiveState(advance: {
  paidInFull: boolean;
  suggestedAmount: string;
  received: string;
  stillToPay: string;
}): AdvanceReceiveState {
  if (advance.paidInFull)
    return {
      open: false,
      note: `The advance of ${formatMoney(advance.suggestedAmount)} is paid in full. Take further payments on the invoice at billing.`,
    };
  if (Number(advance.received) > 0 && Number(advance.stillToPay) > 0)
    return {
      open: true,
      note: `${formatMoney(advance.received)} received, ${formatMoney(advance.stillToPay)} still to pay.`,
    };
  return { open: true, note: null };
}

/**
 * The amount the advance receipt opens with: what is left of the suggested advance, so the full
 * suggestion on the first receipt and the remainder after a part payment. Empty when nothing is left.
 */
export function advancePrefillAmount(advance: {
  paidInFull: boolean;
  stillToPay: string;
}): string {
  return !advance.paidInFull && toKobo(advance.stillToPay) > 0
    ? advance.stillToPay
    : "";
}

export function advanceAmountText(amount: string): string {
  return amount.replace(/,/g, "").trim();
}

/**
 * The percentage of the customer total a typed advance is, to 12 decimal places (rounded half up),
 * so suggestedAdvance(total, advancePercent(amount, total)) gives the amount back to the kobo.
 */
export function advancePercent(amount: string, total: string): string {
  const totalKobo = BigInt(toKobo(total));
  if (totalKobo <= BigInt(0)) return "0";
  const units =
    (BigInt(toKobo(advanceAmountText(amount))) * HUNDRED * PERCENT_SCALE * TWO +
      totalKobo) /
    (TWO * totalKobo);
  const whole = units / PERCENT_SCALE;
  const fraction = (units % PERCENT_SCALE)
    .toString()
    .padStart(PERCENT_PLACES, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** What is wrong with the typed advance, naming the fix; null when it can be saved. */
export function advanceAmountProblem(
  amount: string,
  total: string,
): string | null {
  const text = advanceAmountText(amount);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(text))
    return "Enter the advance in naira, for example 50000";
  if (toKobo(text) > toKobo(total))
    return `The advance cannot be more than the customer total of ${formatMoney(total)}`;
  return null;
}

/** The live total on the customer's screen while they choose. */
export function liveApproval(
  lines: EstimateLine[],
  decisions: Record<string, LineDecision>,
  vatRate: string,
) {
  const totals = estimateTotals(
    lines.map((line) => ({
      payer: line.payer,
      amount: line.amount,
      vatRate: line.vatRate,
      customerDecision:
        line.payer === "CUSTOMER" ? (decisions[line.id] ?? null) : null,
    })),
    vatRate,
  );
  const customer = lines.filter((line) => line.payer === "CUSTOMER");
  return {
    total: totals.approvedTotal,
    approvedCount: customer.filter((line) => decisions[line.id] !== "DECLINED")
      .length,
    declinedCount: totals.declinedCount,
    allDeclined:
      customer.length > 0 &&
      customer.length === lines.length &&
      customer.every((line) => decisions[line.id] === "DECLINED"),
  };
}

/** Every customer-pay line starts as Approve; the customer turns off what they do not want. */
export function initialDecisions(
  lines: EstimateLine[],
): Record<string, LineDecision> {
  return Object.fromEntries(
    lines
      .filter((line) => line.payer === "CUSTOMER")
      .map((line) => [line.id, "APPROVED" as const]),
  );
}

// ---------------------------------------------------------------------------------------------
// Words on screen

export const PAYER_SECTION: Record<EstimatePayer, string> = {
  CUSTOMER: "Customer pays",
  WARRANTY: "Warranty (not charged to customer)",
  GOODWILL: "Goodwill (not charged to customer)",
  CAMPAIGN: "Campaign (not charged to customer)",
};

export const KIND_LABEL: Record<LineKind, string> = {
  PART: "Part",
  OIL: "Oil",
  LABOUR: "Labour",
  SERVICE: "Service",
  REQUEST: "Request",
};

export const EXEMPTION_OPTIONS: { value: ManualExemption; label: string }[] = [
  { value: "FREE_SERVICE", label: "Free service" },
  { value: "INTERNAL", label: "Internal job" },
  { value: "CREDIT_APPROVED", label: "Credit approved" },
];

const PAYER_ORDER: EstimatePayer[] = [
  "CUSTOMER",
  "WARRANTY",
  "GOODWILL",
  "CAMPAIGN",
];

/** Lines in sections by payer; the customer section is always shown (it has Add line). */
export function payerSections<T extends { payer: EstimatePayer }>(lines: T[]) {
  return PAYER_ORDER.flatMap((payer) => {
    const rows = lines.filter((line) => line.payer === payer);
    return payer === "CUSTOMER" || rows.length
      ? [{ payer, title: PAYER_SECTION[payer], lines: rows }]
      : [];
  });
}

/** "1 h" for labour, "4.5" for parts and oil. */
export function quantityText(
  line: Pick<EstimateLine, "kind" | "quantity">,
): string {
  const value = formatQuantity(line.quantity);
  return line.kind === "LABOUR" ? `${value} h` : value;
}

/** Customer-pay lines grouped under the customer's requests, in their words; lines with no request come last. */
export function customerGroups(
  lines: EstimateLine[],
  requests: JobEstimateStep["requests"],
) {
  const customer = lines.filter((line) => line.payer === "CUSTOMER");
  const groups = requests
    .map((request) => ({
      key: request.id,
      number: request.number as number | null,
      title: request.description,
      lines: customer.filter((line) => line.complaintId === request.id),
    }))
    .filter((group) => group.lines.length);
  const known = new Set(requests.map((request) => request.id));
  const unmatched = customer.filter(
    (line) => !line.complaintId || !known.has(line.complaintId),
  );
  const service = unmatched.filter((line) => line.kind === "SERVICE");
  const other = unmatched.filter((line) => line.kind !== "SERVICE");
  return [
    ...(service.length
      ? [{ key: "service", number: null, title: "Service", lines: service }]
      : []),
    ...groups,
    ...(other.length
      ? [
          {
            key: "other",
            number: null,
            title: "Other recommended work",
            lines: other,
          },
        ]
      : []),
  ];
}

/** "Covered by warranty: AC compressor, AC refrigerant recharge. No charge to you." or null. */
export function noChargeNote(lines: EstimateLine[]): string | null {
  const covered = lines.filter((line) => line.payer !== "CUSTOMER");
  if (!covered.length) return null;
  const by = new Set(covered.map((line) => line.payer));
  const who =
    by.size === 1 && by.has("WARRANTY")
      ? "Covered by warranty"
      : by.size === 1 && by.has("CAMPAIGN")
        ? "Covered by a campaign"
        : "Covered at no charge to you";
  return `${who}: ${covered.map((line) => line.description).join(", ")}. No charge to you.`;
}

export type EstimateTab = "PREPARE" | "APPROVAL" | "ADVANCE";

/** Which part of the step the job is on: Prepare, Customer approval, or Advance and release. */
export function currentTab(
  step: Pick<JobEstimateStep, "estimate">,
): EstimateTab {
  const estimate = step.estimate;
  if (!estimate) return "PREPARE";
  if (estimate.approval) return "ADVANCE";
  return estimate.presentedAt ? "APPROVAL" : "PREPARE";
}

export const TAB_LABELS: Record<EstimateTab, string> = {
  PREPARE: "Prepare",
  APPROVAL: "Customer approval",
  ADVANCE: "Advance and release",
};

/** "Estimate, revision 1, draft" and the like. */
export function estimateTitle(estimate: {
  version: number;
  supplementary?: boolean;
  approval: unknown;
  presentedAt: string | null;
  outcome: string | null;
}): string {
  const state = !estimate.approval
    ? estimate.presentedAt
      ? "with the customer"
      : "draft"
    : estimate.outcome === "ALL_DECLINED"
      ? "declined"
      : estimate.outcome === "PARTIAL"
        ? "partly approved"
        : "approved";
  return `Estimate, revision ${estimate.version}${estimate.supplementary ? " (supplementary)" : ""}, ${state}`;
}

/** The disabled Release reason with who can fix it. */
export function advanceMissingReason(cashiers: string[]): string {
  if (!cashiers.length)
    return "Ask the billing officer to record the advance. Nobody in this branch can record receipts yet.";
  return `Ask the billing officer to record the advance. Billing officer on duty: ${cashiers.slice(0, 2).join(", ")}${cashiers.length > 2 ? " and others" : ""}.`;
}

// ---------------------------------------------------------------------------------------------
// Draft editing

export interface DraftLine {
  key: string;
  type: "PART" | "LABOUR" | "SERVICE";
  kind: LineKind;
  referenceId: string;
  description: string;
  quantity: string;
  rate: string;
  vatRate?: string;
  payer: EstimatePayer;
  findingItemId: string | null;
  complaintId: string | null;
  /** The service charge line follows the service type; it cannot be removed here. */
  locked: boolean;
  stock?: EstimateLine["stock"];
  partChange?: EstimateLine["partChange"];
}

export function draftFromLines(lines: EstimateLine[]): DraftLine[] {
  return lines
    .filter((line) => ["PART", "LABOUR", "SERVICE"].includes(line.type))
    .map((line) => ({
      key: line.id,
      type: line.type as DraftLine["type"],
      kind: line.kind,
      referenceId: line.referenceId ?? "",
      description: line.description,
      quantity: Number(line.quantity).toString(),
      rate: line.rate,
      vatRate: line.vatRate,
      payer: line.payer,
      findingItemId: line.findingItemId,
      complaintId: line.complaintId,
      locked: line.type === "SERVICE",
      stock: line.stock ?? null,
      partChange: line.partChange ?? null,
    }));
}

/** An amount shown while editing: quantity times rate, or null when the quantity is not valid yet. */
export function draftAmount(
  line: Pick<DraftLine, "quantity" | "rate">,
): string | null {
  const problem = quantityProblem(line.quantity);
  if (problem) return null;
  return fromKobo(percentOf(toKobo(line.rate), toKobo(line.quantity) * 100));
}

export function quantityProblem(quantity: string): string | null {
  if (!quantity.trim()) return "Enter the quantity";
  if (!/^\d+(\.\d{1,2})?$/.test(quantity.trim()))
    return "Enter the quantity as a number with at most 2 decimal places";
  const value = Number(quantity);
  if (value <= 0) return "Quantity must be more than 0";
  if (value > 100000) return "Quantity must be 100,000 or less";
  return null;
}

export function draftPayload(lines: DraftLine[]): DraftLinePayload[] {
  return lines.map((line) => ({
    type: line.type,
    referenceId: line.referenceId,
    quantity: Number(line.quantity),
    payer: line.payer,
    findingItemId: line.findingItemId,
    complaintId: line.complaintId,
  }));
}

// ---------------------------------------------------------------------------------------------
// Phone approval and the customer's signature

const PHONE = /^(\+?234|0)[789][01]\d{8}$/;

export function phoneProblem(phone: string): string | null {
  const digits = phone.replace(/\s+/g, "");
  if (!digits) return "Enter the phone number";
  return PHONE.test(digits)
    ? null
    : "Enter a Nigerian mobile number, for example 0803 555 0142";
}

export interface PhoneForm {
  approverName: string;
  approverPhone: string;
  /** datetime-local value in Lagos time, "2026-11-25T10:36". */
  approvedAt: string;
  approvedLineIds: string[];
  note: string;
}

export function phoneFormProblems(
  form: PhoneForm,
  now: Date,
  estimateCreatedAt: string,
): Partial<Record<keyof PhoneForm, string>> {
  const problems: Partial<Record<keyof PhoneForm, string>> = {};
  if (!form.approverName.trim())
    problems.approverName = "Enter who approved on the phone";
  const phone = phoneProblem(form.approverPhone);
  if (phone) problems.approverPhone = phone;
  if (!form.approvedAt)
    problems.approvedAt = "Enter the date and time of the call";
  else {
    const at = lagosLocalToDate(form.approvedAt);
    if (at.getTime() > now.getTime() + 5 * 60 * 1000)
      problems.approvedAt =
        "The date and time of the call cannot be in the future";
    else if (at.getTime() < new Date(estimateCreatedAt).getTime() - 60 * 1000)
      problems.approvedAt = "The call must be after the estimate was prepared";
  }
  if (form.note.length > 1000)
    problems.note = "Use at most 1,000 characters for the note";
  return problems;
}

/** Lagos is UTC+1 all year (no daylight saving). */
export function lagosLocalToDate(local: string): Date {
  return new Date(`${local}:00+01:00`);
}

export function dateToLagosLocal(date: Date): string {
  return new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 16);
}

export interface SignForm {
  signer: "OWNER" | "REPRESENTATIVE";
  name: string;
  phone: string;
  signature: string | null;
  accepted: boolean;
}

export function signFormProblems(
  form: SignForm,
): Partial<Record<"name" | "phone" | "signature" | "accepted", string>> {
  const problems: Partial<
    Record<"name" | "phone" | "signature" | "accepted", string>
  > = {};
  if (form.signer === "REPRESENTATIVE") {
    if (!form.name.trim()) problems.name = "Enter the representative's name";
    const phone = phoneProblem(form.phone);
    if (phone)
      problems.phone =
        phone === "Enter the phone number"
          ? "Enter the representative's phone number"
          : phone;
  }
  if (!form.signature)
    problems.signature = "Ask the customer to sign in the box";
  if (!form.accepted)
    problems.accepted = "The customer must accept the estimate terms";
  return problems;
}

export function waiverReasonProblem(reason: string): string | null {
  return reason.trim().length < 5
    ? "Write the reason for the waiver (at least 5 characters)"
    : reason.length > 1000
      ? "Use at most 1,000 characters for the reason"
      : null;
}

export function exemptionReasonProblem(reason: string): string | null {
  return reason.trim().length < 5
    ? "Write the reason no advance is needed (at least 5 characters)"
    : reason.length > 1000
      ? "Use at most 1,000 characters for the reason"
      : null;
}

/** Quick buttons beside the advance: each fills in that share of the customer total. */
export const ADVANCE_PRESETS = ["30", "50", "60", "100"] as const;

/** One word for an estimate revision, in lists and summaries (job card detail data). */
export function estimateStateLabel(estimate: {
  status: string;
  approvals?: {
    signatureState?: string;
    channel?: string;
    signatureDueAtDelivery?: boolean;
  }[];
}): string {
  const approval = estimate.approvals?.[0];
  if (approval?.signatureState === "invalid") return "Needs a new signature";
  const status = estimate.status.toUpperCase();
  if (status === "SUPERSEDED") return "Replaced by a later revision";
  if (status === "DECLINED") return "Declined";
  if (status === "APPROVED")
    return approval?.channel === "PHONE" ? "Approved by phone" : "Approved";
  return "Waiting for the customer";
}

/** The billing officer's note when handing a job back before the advance is paid in full. */
export const BILLING_RETURN_NOTE_MAX = 1000;
export const billingReturnSchema = z.object({
  note: z
    .string()
    .trim()
    .min(
      1,
      "Write a note for the service advisor, for example when the customer will pay the rest of the advance.",
    )
    .max(
      BILLING_RETURN_NOTE_MAX,
      `Keep the note under ${BILLING_RETURN_NOTE_MAX} characters.`,
    ),
});
export type BillingReturnValues = z.infer<typeof billingReturnSchema>;

/** Notify billing officer stays offered until the advance is paid in full (a part payment can be followed up). */
export function canAskForAdvance(advance: {
  required: boolean;
  paidInFull: boolean;
}): boolean {
  return advance.required && !advance.paidInFull;
}
