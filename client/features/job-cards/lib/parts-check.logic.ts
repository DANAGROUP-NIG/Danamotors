import type { StatusTone } from "@/components/ui/table-components/StatusBadge";
import { formatDate, formatMoney, formatQuantity } from "@/lib/format";
import { partSourceLabel } from "@/features/inventory/lib/part-codes";
import { fromKobo, toKobo } from "./estimate.logic";
import type {
  PartChangeReason,
  PartOption,
  PartsCheckItem,
  PartsQueryLine,
  QueryOption,
  StockAnswer,
} from "../types/job-parts-check.types";

/**
 * Store in the job card flow: the one mapping for stock answers, change reasons and the wording the
 * parts check, the estimate and the store's answers use. Components only render what these return.
 */

export const STOCK_ANSWERS: StockAnswer[] = ["IN_STOCK", "PARTLY_IN_STOCK", "ORDER_REQUIRED", "NOT_AVAILABLE"];

export const STOCK_ANSWER_BADGE: Record<StockAnswer, { label: string; tone: StatusTone; help: string }> = {
  IN_STOCK: { label: "In stock", tone: "emerald", help: "The store has the full quantity." },
  PARTLY_IN_STOCK: { label: "Partly in store", tone: "amber", help: "The store has some; the rest has to be ordered." },
  ORDER_REQUIRED: { label: "To order", tone: "amber", help: "The store has to order the part." },
  NOT_AVAILABLE: { label: "Not available", tone: "red", help: "The part cannot be had, for example discontinued." },
};

export const CHANGE_REASON_LABELS: Record<PartChangeReason, string> = {
  ALTERNATE: "Alternate part",
  PART_NUMBER: "Part number corrected",
  CHEAPER_OPTION: "Cheaper part for the customer",
};

export const RELATION_LABELS: Record<PartOption["relation"], string> = {
  ALTERNATE: "Alternate",
  SOURCE: "Other source",
  SEARCH: "Search result",
};

export function stockAnswerBadge(answer: StockAnswer | null | undefined) {
  return answer ? STOCK_ANSWER_BADGE[answer] : { label: "Not checked", tone: "gray" as const, help: "The store has not answered yet." };
}

/** "In stock", "To order, expected 5 Dec 2026" or "To order" when the date is not known. */
export function stockAnswerText(answer: StockAnswer, expectedOn: string | null | undefined): string {
  const label = STOCK_ANSWER_BADGE[answer].label;
  return answer === "ORDER_REQUIRED" && expectedOn ? `${label}, expected ${formatDate(expectedOn)}` : label;
}

/** "4 available, rack B-12" or "None available". */
export function stockLine(figures: { available: number; rack: string | null }): string {
  const count = figures.available > 0 ? `${formatQuantity(figures.available)} available` : "None available";
  return figures.rack ? `${count}, rack ${figures.rack}` : count;
}

/** "Mobis (original part)" style source, for store staff only. */
export function optionSource(option: Pick<PartOption, "partFlag" | "relation">): string {
  const source = partSourceLabel(option.partFlag);
  return option.relation === "SEARCH" ? source : `${RELATION_LABELS[option.relation]}, ${source}`;
}

/** What changed on the part: "Alternate part. Asked for 58101-D9A00 Brake pad set, quantity 1." */
export function changeText(item: Pick<PartsCheckItem, "change" | "quantity">): string | null {
  const change = item.change;
  if (!change) return null;
  const reason = change.reason ? `${CHANGE_REASON_LABELS[change.reason]}. ` : "Quantity changed. ";
  const asked = [change.partNumber, change.description].filter(Boolean).join(" ");
  return `${reason}The technician asked for ${asked}, quantity ${formatQuantity(change.quantity)}.`;
}

export interface AnswerDraft {
  answer: StockAnswer;
  expectedOn: string;
  note: string;
  quantity: string;
}

/** The store's form for one part, from its saved answer or the stock suggestion. */
export function answerDraft(item: PartsCheckItem): AnswerDraft {
  return {
    answer: item.answer?.stockAnswer ?? item.suggested,
    expectedOn: item.answer?.expectedOn ?? "",
    note: item.answer?.note ?? "",
    quantity: Number(item.quantity).toString(),
  };
}

/** Field problems before sending, worded as the server words them. */
export function answerProblems(draft: AnswerDraft, today: string): Partial<Record<"note" | "expectedOn" | "quantity", string>> {
  const problems: Partial<Record<"note" | "expectedOn" | "quantity", string>> = {};
  if (draft.answer === "NOT_AVAILABLE" && !draft.note.trim()) problems.note = "Say why the part cannot be had, for example discontinued or no supplier has it";
  if (draft.answer === "ORDER_REQUIRED" && draft.expectedOn && draft.expectedOn < today) problems.expectedOn = "The expected arrival date cannot be in the past";
  const quantity = Number(draft.quantity);
  if (!draft.quantity.trim() || !Number.isFinite(quantity) || quantity <= 0) problems.quantity = "Enter a quantity above zero";
  else if (Math.round(quantity * 100) !== quantity * 100) problems.quantity = "Use at most 2 decimal places for the quantity";
  else if (quantity > 9999) problems.quantity = "Enter a quantity of at most 9999";
  if (draft.note.length > 500) problems.note = "Use at most 500 characters for the note";
  return problems;
}

/** "2 of 3 parts answered" for the store's progress line. */
export function answeredLine(items: Pick<PartsCheckItem, "answer">[]): string {
  const answered = items.filter((item) => item.answer).length;
  return `${answered} of ${items.length} ${items.length === 1 ? "part" : "parts"} answered`;
}

/** Saving per unit for the customer: "Saves ₦170,000.00 each", "Costs ₦2,000.00 more each" or "Same price". */
export function savingText(option: Pick<QueryOption, "savingPerUnit">): string | null {
  if (option.savingPerUnit == null) return null;
  const value = Number(option.savingPerUnit);
  if (value === 0) return "Same price";
  return value > 0 ? `Saves ${formatMoney(option.savingPerUnit)} each` : `Costs ${formatMoney(option.savingPerUnit.replace("-", ""))} more each`;
}

/** The store's answer for a queried line, for the advisor. */
export function queryLineAnswer(line: Pick<PartsQueryLine, "noOption" | "options" | "appliedPartId">): string {
  if (line.appliedPartId) return "Store's part is on the estimate";
  if (line.noOption) return "No other part";
  return `${line.options.length} ${line.options.length === 1 ? "part" : "parts"} offered`;
}

/** Per unit price: "₦310,000.00" or "Price not set". */
export function priceText(rate: string | null): string {
  return rate == null ? "Price not set" : formatMoney(rate);
}

/** Saving per unit (two decimals, positive is cheaper) for a part found by search, in whole kobo. */
export function savingPerUnitFor(lineRate: string, optionRate: string | null): string | null {
  if (optionRate == null) return null;
  return fromKobo(toKobo(lineRate) - toKobo(optionRate));
}

/** The estimate's customer part lines the advisor can ask the store about. */
export function queryableLines<T extends { type: string; payer: string; referenceId: string | null; carriedOver: boolean }>(lines: T[]): T[] {
  return lines.filter((line) => line.type === "PART" && line.payer === "CUSTOMER" && !!line.referenceId && !line.carriedOver);
}
