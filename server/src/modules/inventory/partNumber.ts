import { Prisma } from "@prisma/client";
import { ConflictError } from "../../shared/errors/appError";
import { resolveByNumber } from "./partSource";

/**
 * Near-duplicate part numbers. Legacy Part Master took "0K566 12121" beside "0K56612121", "175/70 R 14" beside
 * "175/70R14", and numbers with a hidden character at the end (144 such groups at Kia Plaza, 152 at Abuja, stock
 * split between the two records). We warn before a second form is saved and let the user confirm it is a
 * different part, because some are (tyre brands, for example).
 */

export const SIMILAR_PART_NUMBER = "SIMILAR_PART_NUMBER";

/** No-break and other odd spaces become a plain space; zero-width and control characters go; ends trimmed. */
export function cleanPartNumber(value: string) {
  return value
    .replace(/[  -   　]/g, " ")
    .replace(/[\u0000-\u001F\u007F​-‍⁠﻿]/g, "")
    .trim();
}

/** Letters and digits only, upper case: how two forms of one number are compared ("0K566 12121" = "0K56612121"). */
export function partNumberKey(value: string) {
  return cleanPartNumber(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export interface SimilarPart {
  id: string;
  partNumber: string;
  name: string;
  partFlag: string | null;
}

type Db = Pick<Prisma.TransactionClient, "$queryRaw">;

/**
 * Parts whose number differs from this one only by spaces, hyphens, punctuation, case or hidden characters.
 * `excludeId` leaves out that part and its source records (they carry its number and follow it).
 */
export async function findSimilarParts(db: Db, partNumber: string, excludeId?: string | null): Promise<SimilarPart[]> {
  const exact = cleanPartNumber(partNumber);
  const key = partNumberKey(exact);
  if (!key) return [];
  return db.$queryRaw<SimilarPart[]>`
    SELECT "id", "partNumber", "name", "partFlag" FROM "SparePart"
    WHERE regexp_replace(upper("partNumber"), '[^A-Z0-9]', '', 'g') = ${key}
      AND "partNumber" <> ${exact}
      ${excludeId ? Prisma.sql`AND "id" <> ${excludeId} AND "sourceOfPartId" IS DISTINCT FROM ${excludeId}` : Prisma.empty}
    ORDER BY "partNumber"
    LIMIT 10`;
}

/**
 * Refuses a part number that only differs from an existing one by spacing, case or hidden characters, unless the
 * user confirmed it is a different part. The 409 carries the similar parts so the form can show them.
 */
export async function assertNotSimilarPart(db: Db, partNumber: string, confirmed: boolean | undefined, excludeId?: string | null) {
  if (confirmed) return;
  const similar = await findSimilarParts(db, partNumber, excludeId);
  if (!similar.length) return;
  const list = similar.map((p) => p.partNumber).join(", ");
  throw new ConflictError(
    `Part Master already has ${list}, which differs from ${cleanPartNumber(partNumber)} only by spaces, hyphens, case or hidden characters. ` +
      `Use the existing part if it is the same one; if it is a different part, confirm that and save again.`,
  ).withCode(SIMILAR_PART_NUMBER, { similar });
}

type PartDb = Pick<Prisma.TransactionClient, "sparePart">;

/**
 * The record a typed, scanned or uploaded part number means. A main part and its source records (local, used,
 * repaired…) share one number, so a bare number means the main part; with `source` (a part flag the user picked)
 * it means that source's record. Case is ignored, but a record written exactly as typed wins. Null when no such
 * record exists. Callers fetch what they need by the returned id.
 */
export async function findPartIdByNumber(db: PartDb, partNumber: string, source?: string | null): Promise<string | null> {
  const number = cleanPartNumber(partNumber);
  if (!number) return null;
  const records = await db.sparePart.findMany({
    where: { partNumber: { equals: number, mode: "insensitive" }, ...(source ? { partFlag: source } : {}) },
    select: { id: true, partNumber: true, partFlag: true, sourceOfPartId: true },
  });
  const exact = records.filter((r) => r.partNumber === number);
  return (resolveByNumber(exact, source) ?? resolveByNumber(records, source))?.id ?? null;
}
