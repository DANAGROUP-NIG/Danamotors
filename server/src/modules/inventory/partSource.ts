// Part sources share the legacy part flag codes ("Source of purchase"), plus U and R.
// A local, used or repaired version of a part is its own Part Master record (a source record),
// linked to its main part by sourceOfPartId, with its own stock, rates and bin. It carries the main
// part's real number; its source is its part flag, shown as a label on internal screens only.
// Sources are internal and never shown to the customer.
export const PART_SOURCES = {
  O: "Mobis (original part)",
  A: "Authorised source",
  F: "FOC item",
  L: "Local purchase",
  U: "Second-hand / used",
  R: "Repaired",
} as const;

export type PartSourceCode = keyof typeof PART_SOURCES;
export const PART_SOURCE_CODES = Object.keys(PART_SOURCES) as [PartSourceCode, ...PartSourceCode[]];

export const sourceLabel = (code: string) => PART_SOURCES[code as PartSourceCode] ?? code;

/** Sources a branch buys itself. CPD never supplies them on an indent. */
export const BRANCH_BOUGHT_SOURCES: string[] = ["L", "U", "R"];

/**
 * Price category for a new local, used or repaired record: legacy local purchases are priced at
 * 1.5x (category L, local consumable), far below the Mobis general category (C, 3.33x). Other
 * sources keep the main part's category.
 */
export const LOCAL_PRICE_CATEGORY = "L";
export const defaultSourceCategory = (source: string, mainCategory: string | null) =>
  BRANCH_BOUGHT_SOURCES.includes(source) ? LOCAL_PRICE_CATEGORY : mainCategory;

/**
 * Internal part code of a source record: the number and the source code, e.g. 54651-U. The part number itself
 * stays the main part's real number; this code only keeps partCode (unique) apart from the main part's.
 */
export const sourcePartCode = (mainPartNumber: string, source: string) => `${mainPartNumber.trim()}-${source}`;

/** Main part first, then sources in code order (O, A, F, L, U, R): the order a number's records are offered in. */
export const SOURCE_ORDER = "OAFLUR";
export const bySourceOrder = <T extends { partFlag: string; sourceOfPartId?: string | null }>(a: T, b: T) =>
  Number(!!a.sourceOfPartId) - Number(!!b.sourceOfPartId) || SOURCE_ORDER.indexOf(a.partFlag) - SOURCE_ORDER.indexOf(b.partFlag);

/**
 * Prisma filter for the record a bare part number means: the main part, never one of its source records.
 * Used where a number is typed, scanned or uploaded without a source (Mobis invoices, bulletins, catalogue).
 */
export const mainPartWhere = { sourceOfPartId: null } as const;

/**
 * Picks the record a part number means from the records that carry it (a main part and its source records).
 * With `source`, the record of that source; without, the main part. Null when there is no such record.
 */
export function resolveByNumber<T extends { partFlag: string; sourceOfPartId: string | null }>(records: T[], source?: string | null): T | null {
  if (source) return records.find((r) => r.partFlag === source) ?? null;
  // A source record is taken on its own number only when nothing else carries it: a record the 15 Dec 2026
  // migration left with a number of its own (it did not follow "<main>-<source>").
  return records.find((r) => !r.sourceOfPartId) ?? (records.length === 1 ? records[0] : null);
}

type SourceLinkedPart = { partNumber: string; partFlag: string; sourceOfPartId?: string | null };

/** Why `main` cannot take a source record from `source`, or null when it can. */
export function sourceRecordProblem(main: SourceLinkedPart & { role?: string }, source: string, existing: string[] = []) {
  if (main.sourceOfPartId) return `${main.partNumber} is itself a source record; add the source to its main part`;
  if (main.role && main.role !== "MAIN") return `${main.partNumber} is an alternate part; add the source to its main part`;
  if (source === main.partFlag) return `${main.partNumber} is already a ${sourceLabel(source)} part`;
  if (existing.includes(source)) return `${main.partNumber} already has a ${sourceLabel(source)} record`;
  return null;
}

/** Why a branch cannot indent `part` from CPD, or null when it can. CPD supplies Mobis parts. */
export function indentProblem(part: SourceLinkedPart) {
  if (part.sourceOfPartId || BRANCH_BOUGHT_SOURCES.includes(part.partFlag))
    return `${part.partNumber} is a ${sourceLabel(part.partFlag)} part, bought by the branch; it cannot be indented from CPD`;
  return null;
}

/**
 * The record a count sent by number alone (the handheld counts by number) belongs to, when a main part and its source
 * records share the number: the only record with the number; else the only one already on the stock taking; else the
 * main part, with a note naming the other sources so the store can check the count went to the right one.
 */
export function resolveCountedNumber<T extends { id: string; partNumber: string; partFlag: string; sourceOfPartId: string | null }>(
  records: T[],
  onTake: ReadonlySet<string>,
): { part: T | null; note: string | null } {
  if (records.length <= 1) return { part: records[0] ?? null, note: null };
  const listed = records.filter((r) => onTake.has(r.id));
  if (listed.length === 1) return { part: listed[0], note: null };
  const part = resolveByNumber(listed.length ? listed : records);
  if (!part) return { part: null, note: null };
  const others = records.filter((r) => r.id !== part.id).map((r) => sourceLabel(r.partFlag));
  return {
    part,
    note: `Counted by number as ${sourceLabel(part.partFlag)}; ${part.partNumber} is also stocked as ${others.join(", ")}: check the source`,
  };
}

/**
 * Whether a handheld pick (the scanned number, and the source the picker chose with "Pick another flag") is a
 * different record from the line's part. A main part and its source records share a number, so the same number
 * with another flag is a different record; the same number with no flag is the line's own part.
 */
export function isOtherRecord(line: { partNumber: string; partFlag: string }, number?: string | null, flag?: string | null) {
  const n = number?.trim();
  if (!n) return false;
  return n.toUpperCase() !== line.partNumber.toUpperCase() || (!!flag && flag !== line.partFlag);
}

/** Prisma filter for parts a branch can indent from CPD (see indentProblem). */
export const indentablePartWhere = { sourceOfPartId: null, partFlag: { notIn: BRANCH_BOUGHT_SOURCES } };
