/**
 * Pure business rules for the stock transfer workflow (issue #62, Process A).
 *
 * Everything in this file is deterministic and database-free so it can be
 * unit tested directly. The service layer loads data, calls these helpers and
 * persists the results inside a single transaction.
 */
import { isQty, roundQty } from "../../shared/quantity";
import { IndentStatus } from "@prisma/client";
import { BadRequestError, ConflictError } from "../../shared/errors/appError";

// ── Document numbering ───────────────────────────────────────────────────────

export const DOC_TYPES = {
  INDENT: "INDENT",
  PICKING: "PICKING",
  STN: "STN",
  CASE: "CASE",
  PACKING: "PACKING",
  MIT: "MIT",
  MRN: "MRN",
  /** Receipt of an internal transfer (legacy SRN): its own series, separate from vendor and Mobis MRNs. */
  SRN: "SRN",
  GATE_PASS: "GATE_PASS",
  CPO: "CPO",
  COUNTER_SALE: "COUNTER_SALE",
  SALE_RETURN: "SALE_RETURN",
  CHALLAN: "CHALLAN",
  CHALLAN_RETURN: "CHALLAN_RETURN",
  STOCK_TAKE: "STOCK_TAKE",
  STOCK_TAKE_SHEET: "STOCK_TAKE_SHEET",
  VENDOR_RETURN: "VENDOR_RETURN",
  HANDHELD: "HANDHELD",
} as const;

export type DocType = (typeof DOC_TYPES)[keyof typeof DOC_TYPES];

/** Legacy document number format: four-digit year followed by a six-digit sequence. */
export function formatDocumentNumber(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999999) {
    throw new Error(`Document sequence out of range: ${sequence}`);
  }
  return `${year}${String(sequence).padStart(6, "0")}`;
}

/**
 * Legacy number expansion: typing the short number (141) finds 2026000141, 2025000141 and so on,
 * not every number that merely contains 141. Null when the search is not a short number.
 */
export function shortDocumentNumberSuffix(search: string | undefined | null): string | null {
  const s = search?.trim() ?? "";
  return /^\d{1,6}$/.test(s) ? s.padStart(6, "0") : null;
}

// ── Status transitions ───────────────────────────────────────────────────────

export type IndentAction =
  | "submit"
  | "approve"
  | "pick"
  | "reject"
  | "cancel"
  | "dispatch"
  | "close";

/** The statuses from which each user action is allowed. */
export const ALLOWED_FROM: Record<IndentAction, IndentStatus[]> = {
  submit: [IndentStatus.DRAFT],
  approve: [IndentStatus.SUBMITTED],
  // Picking runs again for the back order: before the first dispatch or after a partial one.
  pick: [IndentStatus.APPROVED, IndentStatus.PARTLY_DISPATCHED],
  reject: [IndentStatus.SUBMITTED],
  cancel: [
    IndentStatus.DRAFT,
    IndentStatus.SUBMITTED,
    IndentStatus.APPROVED,
    IndentStatus.PICKED,
  ],
  dispatch: [IndentStatus.PICKED],
  // Stop supplying the rest: the back order is written off and the indent closes once received.
  close: [IndentStatus.APPROVED, IndentStatus.PICKED, IndentStatus.PARTLY_DISPATCHED],
};

export interface IndentLineTally {
  approvedQuantity: number | null;
  dispatchedQuantity: number;
  /** Received + damaged + short across every STN line for this indent line. */
  accountedQuantity: number;
}

/**
 * The supply-side status follows the quantities once the indent is approved:
 * an open pick wins, then anything still to ship keeps it PARTLY_DISPATCHED,
 * and a fully shipped indent moves through IN_TRANSIT to COMPLETED as STNs are received.
 */
export function deriveIndentStatus(lines: IndentLineTally[], hasOpenPick: boolean): IndentStatus {
  if (hasOpenPick) return IndentStatus.PICKED;
  const approved = lines.reduce((s, l) => s + (l.approvedQuantity ?? 0), 0);
  const dispatched = lines.reduce((s, l) => s + l.dispatchedQuantity, 0);
  const accounted = lines.reduce((s, l) => s + l.accountedQuantity, 0);
  if (dispatched === 0) return IndentStatus.APPROVED;
  if (dispatched < approved) return IndentStatus.PARTLY_DISPATCHED;
  if (accounted >= dispatched) return IndentStatus.COMPLETED;
  return accounted > 0 ? IndentStatus.PARTIALLY_RECEIVED : IndentStatus.IN_TRANSIT;
}

/** Statuses in which an indent still has something left to supply that can be cancelled. */
export const PENDING_SUPPLY_STATUSES: IndentStatus[] = [
  IndentStatus.DRAFT,
  IndentStatus.SUBMITTED,
  IndentStatus.APPROVED,
  IndentStatus.PICKED,
  IndentStatus.PARTLY_DISPATCHED,
];

/**
 * What is still to supply on a line and can be cancelled (legacy pending qty): before approval
 * the request less anything cancelled, after it the approved quantity less what has shipped.
 */
export function pendingSupply(line: {
  requestedQuantity: number;
  approvedQuantity: number | null;
  dispatchedQuantity: number;
  cancelledQuantity: number;
}): number {
  const supplyable = line.approvedQuantity ?? line.requestedQuantity - line.cancelledQuantity;
  return Math.max(0, supplyable - line.dispatchedQuantity);
}

export function assertTransition(current: IndentStatus, action: IndentAction): void {
  const allowed = ALLOWED_FROM[action];
  if (!allowed.includes(current)) {
    throw new ConflictError(
      `Cannot ${action} an indent in ${current} status. Allowed from: ${allowed.join(", ")}`,
    );
  }
}

// ── Money ────────────────────────────────────────────────────────────────────

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

// ── Alternate parts ──────────────────────────────────────────────────────────

export interface PartFamilyInfo {
  id: string;
  mainPartId: string | null;
}

/**
 * A supplied part is acceptable when it is the requested part itself, or
 * belongs to the same one-level main/alternate family.
 */
export function isSameFamily(requested: PartFamilyInfo, supplied: PartFamilyInfo): boolean {
  if (requested.id === supplied.id) return true;
  const requestedRoot = requested.mainPartId ?? requested.id;
  const suppliedRoot = supplied.mainPartId ?? supplied.id;
  return requestedRoot === suppliedRoot;
}

// ── Picking ──────────────────────────────────────────────────────────────────

export interface PickPlan {
  pickedQuantity: number;
  backOrderQuantity: number;
}

/** Pick only what is available; everything else becomes back order. */
export function planPick(approvedQuantity: number, availableQuantity: number): PickPlan {
  const available = Math.max(0, availableQuantity);
  const picked = Math.min(approvedQuantity, available);
  return { pickedQuantity: picked, backOrderQuantity: approvedQuantity - picked };
}

// ── Dispatch ─────────────────────────────────────────────────────────────────

export interface PickedLine {
  id: string;
  pickedQuantity: number;
}

export interface DispatchOverride {
  pickingLineId: string;
  quantity: number;
}

/**
 * Resolve how much of each picked line is dispatched. Without overrides the
 * full picked quantity ships. Overrides may only reduce a line.
 */
export function resolveDispatchQuantities(
  pickedLines: PickedLine[],
  overrides?: DispatchOverride[],
): Map<string, number> {
  const byId = new Map(pickedLines.map((line) => [line.id, line]));
  const result = new Map<string, number>();
  for (const line of pickedLines) result.set(line.id, line.pickedQuantity);

  const seen = new Set<string>();
  for (const override of overrides ?? []) {
    const line = byId.get(override.pickingLineId);
    if (!line) {
      throw new BadRequestError(
        `Picking line ${override.pickingLineId} is not on the picking lists being dispatched`,
      );
    }
    if (seen.has(override.pickingLineId)) {
      throw new BadRequestError(`Picking line ${override.pickingLineId} is listed more than once`);
    }
    seen.add(override.pickingLineId);
    if (!isQty(override.quantity) || override.quantity < 0) {
      throw new BadRequestError("Dispatch quantity must be 0 or more, with at most 2 decimals");
    }
    if (override.quantity > line.pickedQuantity) {
      throw new BadRequestError(
        `Cannot dispatch ${override.quantity} on a line that picked only ${line.pickedQuantity}`,
      );
    }
    result.set(line.id, override.quantity);
  }

  const total = [...result.values()].reduce((sum, qty) => sum + qty, 0);
  if (total <= 0) {
    throw new BadRequestError("Nothing to dispatch: every line has a quantity of zero");
  }
  return result;
}

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ── Cases ────────────────────────────────────────────────────────────────────

export interface CaseInput {
  packerName?: string;
  weight?: number;
  lines: { pickingLineId: string; quantity: number }[];
}

export interface CasePlan {
  packerName?: string;
  weight?: number;
  lines: { pickingLineId: string; quantity: number }[];
}

/**
 * Distribute dispatched quantities into cases. With no input everything goes
 * into one case. When cases are given, every dispatched unit must be packed
 * exactly once, and a case may hold any number of parts.
 */
export function planCases(
  dispatched: Map<string, number>,
  cases?: CaseInput[],
  defaultPacker?: string,
  /** How an error names a line: a picking line for STNs, the part for a counter sale. */
  nameOf: (key: string) => string = (key) => `picking line ${key}`,
): CasePlan[] {
  const shipping = [...dispatched.entries()].filter(([, qty]) => qty > 0);

  if (!cases || cases.length === 0) {
    return [
      {
        packerName: defaultPacker,
        lines: shipping.map(([pickingLineId, quantity]) => ({ pickingLineId, quantity })),
      },
    ];
  }

  const packed = new Map<string, number>();
  const plans: CasePlan[] = cases.map((input, index) => {
    if (!input.lines || input.lines.length === 0) {
      throw new BadRequestError(`Case ${index + 1} has no parts`);
    }
    const merged = new Map<string, number>();
    for (const line of input.lines) {
      if (!dispatched.has(line.pickingLineId) || (dispatched.get(line.pickingLineId) ?? 0) === 0) {
        throw new BadRequestError(
          `Case ${index + 1} contains ${nameOf(line.pickingLineId)}, which is not being dispatched`,
        );
      }
      if (!isQty(line.quantity) || line.quantity <= 0) {
        throw new BadRequestError(`Case ${index + 1} has a quantity that is not above zero with at most 2 decimals`);
      }
      merged.set(line.pickingLineId, roundQty((merged.get(line.pickingLineId) ?? 0) + line.quantity));
      packed.set(line.pickingLineId, roundQty((packed.get(line.pickingLineId) ?? 0) + line.quantity));
    }
    return {
      packerName: input.packerName ?? defaultPacker,
      weight: input.weight,
      lines: [...merged.entries()].map(([pickingLineId, quantity]) => ({ pickingLineId, quantity })),
    };
  });

  for (const [pickingLineId, qty] of shipping) {
    const inCases = packed.get(pickingLineId) ?? 0;
    if (roundQty(inCases) !== roundQty(qty)) {
      throw new BadRequestError(
        `${upperFirst(nameOf(pickingLineId))} dispatches ${qty} but the cases hold ${roundQty(inCases)}`,
      );
    }
  }
  return plans;
}

// ── STN tax form and VAT ─────────────────────────────────────────────────────

/** Legacy `taxform` master, the same five codes in all three databases. */
export const STN_TAX_FORMS = {
  X: "Transfer without VAT",
  L: "Sale (VAT)",
  Z: "Purchase local",
  Y: "Purchase local with VAT",
  P: "Purchase imported",
} as const;
export type StnTaxForm = keyof typeof STN_TAX_FORMS;
export const STN_TAX_FORM_CODES = Object.keys(STN_TAX_FORMS) as [StnTaxForm, ...StnTaxForm[]];
/** X on 99.8% of legacy STNs since 2021. */
export const DEFAULT_STN_TAX_FORM: StnTaxForm = "X";
/**
 * Legacy charged VAT on an STN only under forms L and Z (ABJ 2021000132 and 2025000027, CPD 2023000616);
 * X, Y and P never carried VAT. The receiving branch booked those goods without the VAT.
 */
export const STN_VAT_FORMS: StnTaxForm[] = ["L", "Z"];

/** VAT on one STN line: the rate applies to taxable parts under a VAT form. */
export function stnLineVat(taxForm: string | null | undefined, taxable: boolean, amount: number, vatRate: number) {
  const vatPercent = taxable && STN_VAT_FORMS.includes((taxForm ?? DEFAULT_STN_TAX_FORM) as StnTaxForm) ? vatRate : 0;
  return { vatPercent, taxAmount: roundMoney((amount * vatPercent) / 100) };
}

/**
 * An SRN's goods value and the amount it books. Legacy Control4.RoundSRN (on at every store in KP, CPD and ABJ)
 * rounds the SRN to the naira: every legacy SRN total is whole naira, the round-off never more than ₦0.50
 * (KP 15,171 and CPD 6,029 SRNs carry one). Branch setting roundSrnTotal.
 */
export function srnTotals(amounts: number[], roundToNaira: boolean) {
  const totalValue = roundMoney(amounts.reduce((sum, a) => sum + a, 0));
  const netAmount = roundToNaira ? Math.round(totalValue) : totalValue;
  return { totalValue, roundOff: roundMoney(netAmount - totalValue), netAmount };
}

// ── STN edit ─────────────────────────────────────────────────────────────────

export interface CaseLineQty {
  id: string;
  caseId: string;
  quantity: number;
}

/**
 * New case quantities for one STN line whose quantity is edited from the sum of `caseLines` to
 * `newTotal`. Extra units go into the first case holding the part; units taken off come out of
 * the last case first. A case line left at 0 is to be deleted.
 */
export function resizeCaseLines(caseLines: CaseLineQty[], newTotal: number): CaseLineQty[] {
  if (!caseLines.length) throw new BadRequestError("The STN line is not packed in any case");
  if (!isQty(newTotal) || newTotal < 0) throw new BadRequestError("Quantity must be 0 or more, with at most 2 decimals");
  const result = caseLines.map((l) => ({ ...l }));
  let diff = newTotal - result.reduce((s, l) => s + l.quantity, 0);
  if (diff > 0) result[0].quantity += diff;
  for (let i = result.length - 1; diff < 0 && i >= 0; i--) {
    const take = Math.min(result[i].quantity, -diff);
    result[i].quantity -= take;
    diff += take;
  }
  return result;
}

/**
 * Checks a quantity change on a dispatched STN line. More units come out of the indent line's back
 * order (or, on a direct STN, free stock, checked when the stock is locked); fewer units go back to it.
 */
export function checkStnLineEdit(
  line: { partNumber: string; quantity: number; accounted: number },
  newQuantity: number,
  indentBackOrder: number | null,
) {
  if (!isQty(newQuantity) || newQuantity < 0) {
    throw new BadRequestError(`${line.partNumber}: quantity must be 0 or more, with at most 2 decimals`);
  }
  if (line.accounted > 0) throw new ConflictError(`${line.partNumber} has already been received; the STN cannot change`);
  const delta = newQuantity - line.quantity;
  if (delta > 0 && indentBackOrder !== null && delta > indentBackOrder) {
    throw new BadRequestError(
      `${line.partNumber}: only ${indentBackOrder} more unit(s) are on the indent's back order; the STN can carry ${line.quantity + indentBackOrder} at most`,
    );
  }
  return delta;
}

// ── Receipt ──────────────────────────────────────────────────────────────────

/** A line that was sent and is being received: an STN line (transfer) or a Mobis MIT line. */
export interface TransitLine {
  id: string;
  quantity: number;
  receivedQuantity: number;
  damagedQuantity: number;
  shortQuantity: number;
}

export interface ReceiptInputLine {
  /** The STN line (transfer) or MIT line (Mobis) being received. */
  lineId: string;
  receivedQuantity: number;
  damagedQuantity?: number;
  remarks?: string;
}

export interface ReceiptLinePlan {
  lineId: string;
  receivedQuantity: number;
  damagedQuantity: number;
  shortQuantity: number;
  remarks?: string;
}

export interface ReceiptPlan {
  lines: ReceiptLinePlan[];
  /** True when every transit line is fully accounted for after this receipt. */
  fullyAccounted: boolean;
  totals: { received: number; damaged: number; short: number };
}

export function outstandingQuantity(line: TransitLine): number {
  return line.quantity - line.receivedQuantity - line.damagedQuantity - line.shortQuantity;
}

/**
 * Work out what a receipt posts.
 *
 * - No input lines: everything outstanding is received in good condition.
 * - Input lines: only listed lines are posted, and they may not exceed what is outstanding.
 * - closeShort: whatever is still outstanding afterwards is recorded as short (missing),
 *   which closes the transfer.
 */
export function planReceipt(
  transitLines: TransitLine[],
  input?: ReceiptInputLine[],
  closeShort = false,
): ReceiptPlan {
  const byId = new Map(transitLines.map((line) => [line.id, line]));
  const posted = new Map<string, ReceiptLinePlan>();

  if (!input || input.length === 0) {
    for (const line of transitLines) {
      const outstanding = outstandingQuantity(line);
      if (outstanding > 0) {
        posted.set(line.id, {
          lineId: line.id,
          receivedQuantity: outstanding,
          damagedQuantity: 0,
          shortQuantity: 0,
        });
      }
    }
  } else {
    for (const entry of input) {
      const line = byId.get(entry.lineId);
      if (!line) {
        throw new BadRequestError(`Line ${entry.lineId} does not belong to this receipt`);
      }
      if (posted.has(entry.lineId)) {
        throw new BadRequestError(`Line ${entry.lineId} is listed more than once`);
      }
      const received = entry.receivedQuantity;
      const damaged = entry.damagedQuantity ?? 0;
      if (![received, damaged].every((q) => isQty(q) && q >= 0)) {
        throw new BadRequestError("Received and damaged quantities must be 0 or more, with at most 2 decimals");
      }
      const outstanding = outstandingQuantity(line);
      if (received + damaged > outstanding) {
        throw new BadRequestError(
          `Line ${entry.lineId} has ${outstanding} outstanding but ${received + damaged} was entered`,
        );
      }
      posted.set(entry.lineId, {
        lineId: entry.lineId,
        receivedQuantity: received,
        damagedQuantity: damaged,
        shortQuantity: 0,
        remarks: entry.remarks,
      });
    }
  }

  if (closeShort) {
    for (const line of transitLines) {
      const plan = posted.get(line.id);
      const remaining =
        outstandingQuantity(line) - (plan ? plan.receivedQuantity + plan.damagedQuantity : 0);
      if (remaining > 0) {
        if (plan) plan.shortQuantity = remaining;
        else
          posted.set(line.id, {
            lineId: line.id,
            receivedQuantity: 0,
            damagedQuantity: 0,
            shortQuantity: remaining,
          });
      }
    }
  }

  const lines = [...posted.values()].filter(
    (l) => l.receivedQuantity + l.damagedQuantity + l.shortQuantity > 0,
  );
  if (lines.length === 0) {
    throw new BadRequestError("Nothing to receive: all quantities are zero or already received");
  }

  const fullyAccounted = transitLines.every((line) => {
    const plan = posted.get(line.id);
    const add = plan ? plan.receivedQuantity + plan.damagedQuantity + plan.shortQuantity : 0;
    return outstandingQuantity(line) - add === 0;
  });

  const totals = lines.reduce(
    (acc, l) => ({
      received: acc.received + l.receivedQuantity,
      damaged: acc.damaged + l.damagedQuantity,
      short: acc.short + l.shortQuantity,
    }),
    { received: 0, damaged: 0, short: 0 },
  );

  return { lines, fullyAccounted, totals };
}

// ── Progress stepper ─────────────────────────────────────────────────────────

export const PROGRESS_STEPS: { key: string; label: string; statuses: IndentStatus[] }[] = [
  { key: "SUBMITTED", label: "Indent submitted", statuses: [IndentStatus.SUBMITTED] },
  { key: "APPROVED", label: "Approved", statuses: [IndentStatus.APPROVED] },
  { key: "PICKED", label: "Picked", statuses: [IndentStatus.PICKED] },
  { key: "STN_CREATED", label: "STN created", statuses: [IndentStatus.STN_CREATED] },
  { key: "PACKED", label: "Cases packed", statuses: [IndentStatus.PACKED] },
  {
    key: "DISPATCHED",
    label: "Dispatched (in transit)",
    statuses: [IndentStatus.DISPATCHED, IndentStatus.IN_TRANSIT, IndentStatus.PARTLY_DISPATCHED],
  },
  { key: "MRN_CREATED", label: "SRN created", statuses: [IndentStatus.MRN_CREATED] },
  {
    key: "RECEIVED",
    label: "Received",
    statuses: [IndentStatus.RECEIVED, IndentStatus.COMPLETED],
  },
];

export interface HistoryEntry {
  toStatus: IndentStatus;
  createdAt: Date;
  remarks: string | null;
  actor: { id: string; firstName: string; lastName: string } | null;
}

export function buildProgress(history: HistoryEntry[]) {
  return PROGRESS_STEPS.map((step) => {
    // The first time a stage was reached is the moment it completed.
    const hit = history.find((entry) => step.statuses.includes(entry.toStatus));
    return {
      key: step.key,
      label: step.label,
      completed: Boolean(hit),
      at: hit?.createdAt ?? null,
      by: hit?.actor ?? null,
      remarks: hit?.remarks ?? null,
    };
  });
}
