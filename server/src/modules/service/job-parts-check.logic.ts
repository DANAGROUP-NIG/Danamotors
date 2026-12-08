import { Prisma } from "@prisma/client";
import { z } from "zod";

/**
 * Store in the job card flow (2 Dec 2026). After the workshop supervisor confirms the technician's
 * findings, the store checks every part asked for: in stock, part in stock, to order (with the expected
 * date) or not available, and can put an alternate part or the correct part number in its place. The
 * supervisor then confirms what the store found before the warranty check and the estimate. At the
 * estimate the advisor can ask the store for cheaper parts when the customer cannot afford the estimate.
 */

export const STOCK_ANSWERS = ["IN_STOCK", "PARTLY_IN_STOCK", "ORDER_REQUIRED", "NOT_AVAILABLE"] as const;
export type StockAnswer = (typeof STOCK_ANSWERS)[number];

/** Why the store put another part in place of the one the technician asked for. */
export const STORE_CHANGE_REASONS = ["ALTERNATE", "PART_NUMBER"] as const;

export const STORE_NOTE_MAX = 500;
export const QUERY_NOTE_MAX = 500;
export const MAX_OPTIONS_PER_LINE = 5;
const QUANTITY_MAX = 9999;

const uuid = (message: string) => z.string({ required_error: message }).uuid(message);
const requestId = uuid("Reload the page and try again");
const note = (max: number, label: string) => z.string().trim().max(max, `Use at most ${max} characters for the ${label}`);

/** The store's answer for one part. */
export const partAnswerBody = z
  .object({
    answer: z.enum(STOCK_ANSWERS, { errorMap: () => ({ message: "Choose what the store has for this part" }) }),
    /** ORDER_REQUIRED: the expected arrival day (YYYY-MM-DD, Lagos). Optional: not always known. */
    expectedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the expected arrival date")
      .nullable()
      .optional(),
    note: note(STORE_NOTE_MAX, "note").optional(),
    /** A different quantity than the technician asked for (a pack size, say). */
    quantity: z
      .number({ invalid_type_error: "Enter the quantity as a number" })
      .positive("Enter a quantity above zero")
      .max(QUANTITY_MAX, `Enter a quantity of at most ${QUANTITY_MAX}`)
      .refine((value) => Math.round(value * 100) === value * 100, "Use at most 2 decimal places for the quantity")
      .optional(),
    /** Put another part in place of the requested one. */
    replacement: z
      .object({
        sparePartId: uuid("Choose the part from the list"),
        reason: z.enum(STORE_CHANGE_REASONS, { errorMap: () => ({ message: "Say why the part changes: an alternate part or the correct part number" }) }),
      })
      .strict()
      .nullable()
      .optional(),
    /** Go back to the part the technician asked for. */
    restoreRequested: z.boolean().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.answer === "NOT_AVAILABLE" && !body.note?.trim())
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say why the part cannot be had, for example discontinued or no supplier has it" });
    if (body.answer !== "ORDER_REQUIRED" && body.expectedOn)
      ctx.addIssue({ code: "custom", path: ["expectedOn"], message: "An arrival date is only for a part that has to be ordered" });
    if (body.replacement && body.restoreRequested)
      ctx.addIssue({ code: "custom", path: ["replacement"], message: "Choose a new part or go back to the requested one, not both" });
  });
export type PartAnswerInput = z.infer<typeof partAnswerBody>;

/** The day must not be in the past (Lagos calendar day). */
export function expectedDateProblem(expectedOn: string | null | undefined, todayLagos: string): string | null {
  if (!expectedOn) return null;
  return expectedOn < todayLagos ? "The expected arrival date cannot be in the past" : null;
}

/** Lagos calendar day as YYYY-MM-DD. */
export function lagosDay(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** Noon in Lagos on that day, so the stored instant reads as the same day everywhere. */
export function lagosNoon(day: string): Date {
  return new Date(`${day}T11:00:00.000Z`);
}

/** What the store would most likely answer from the stock figures, offered as the starting choice. */
export function suggestedAnswer(available: number, quantity: number): StockAnswer {
  if (available >= quantity) return "IN_STOCK";
  return available > 0 ? "PARTLY_IN_STOCK" : "ORDER_REQUIRED";
}

/** What stops the store sending its answers: each part without one, named. */
export function partsCheckProblems(items: { description: string; stockAnswer: StockAnswer | null }[]): string[] {
  const missing = items.filter((item) => !item.stockAnswer);
  if (!missing.length) return [];
  const named = missing.slice(0, 3).map((item) => `Answer the stock check for ${item.description}.`);
  return missing.length > 3 ? [...named, `${missing.length - 3} more parts still need an answer.`] : named;
}

/** "3 parts: 2 in stock, 1 to order. 1 replaced." for the stage note and the supervisor's notice. */
export function partsCheckSummary(items: { stockAnswer: StockAnswer | null; changeReason: string | null }[]): string {
  const count = (answer: StockAnswer) => items.filter((item) => item.stockAnswer === answer).length;
  const parts = [
    [count("IN_STOCK"), "in stock"],
    [count("PARTLY_IN_STOCK"), "partly in stock"],
    [count("ORDER_REQUIRED"), "to order"],
    [count("NOT_AVAILABLE"), "not available"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, label]) => `${n} ${label}`);
  const changed = items.filter((item) => !!item.changeReason).length;
  const total = `${items.length} ${items.length === 1 ? "part" : "parts"}`;
  return `${total}: ${parts.join(", ") || "no answers"}.${changed ? ` ${changed} changed by the store.` : ""}`;
}

// -------------------------------------------------------------------------------------------------
// Price queries at the estimate

export const askQueryBody = z
  .object({
    estimateId: uuid("Reload the estimate and try again"),
    lineIds: z.array(uuid("Reload the estimate and try again")).min(1, "Choose at least one part to ask the store about").max(50),
    note: note(QUERY_NOTE_MAX, "note").min(1, "Tell the store what the customer needs, for example a cheaper part"),
    requestId,
  })
  .strict();

export const answerQueryBody = z
  .object({
    lines: z
      .array(
        z
          .object({
            lineId: uuid("Reload the page and try again"),
            optionPartIds: z.array(uuid("Choose the part from the list")).max(MAX_OPTIONS_PER_LINE, `Offer at most ${MAX_OPTIONS_PER_LINE} parts for one line`),
            noOption: z.boolean(),
            note: note(STORE_NOTE_MAX, "note").optional(),
          })
          .strict(),
      )
      .min(1),
    note: note(STORE_NOTE_MAX, "note").optional(),
    requestId,
  })
  .strict()
  .superRefine((body, ctx) => {
    body.lines.forEach((line, index) => {
      if (!line.noOption && !line.optionPartIds.length)
        ctx.addIssue({ code: "custom", path: ["lines", index, "optionPartIds"], message: "Offer at least one part, or say there is no other option" });
      if (line.noOption && line.optionPartIds.length)
        ctx.addIssue({ code: "custom", path: ["lines", index, "noOption"], message: "Offer parts or say there is no other option, not both" });
      if (new Set(line.optionPartIds).size !== line.optionPartIds.length)
        ctx.addIssue({ code: "custom", path: ["lines", index, "optionPartIds"], message: "Each part can be offered once" });
    });
  });

export const applyOptionBody = z
  .object({ lineId: uuid("Reload the estimate and try again"), sparePartId: uuid("Choose one of the store's parts") })
  .strict();

export const withdrawQueryBody = z.object({ queryId: uuid("Reload the estimate and try again") }).strict();

/** "The store offered 2 parts for 1 of 2 lines." for the advisor's notice. */
export function queryAnswerSummary(lines: { optionCount: number; noOption: boolean }[]): string {
  const offered = lines.filter((line) => line.optionCount > 0);
  const options = offered.reduce((sum, line) => sum + line.optionCount, 0);
  if (!offered.length) return "The store has no other parts for the lines you asked about.";
  return `The store offered ${options} ${options === 1 ? "part" : "parts"} for ${offered.length} of ${lines.length} ${lines.length === 1 ? "line" : "lines"}. Open the estimate to use them.`;
}

/** The customer's saving per unit (positive) or extra cost (negative), as a two-place decimal string. */
export function rateDifference(current: Prisma.Decimal.Value, option: Prisma.Decimal.Value): string {
  return new Prisma.Decimal(current).minus(option).toFixed(2);
}
