import { Prisma } from "@prisma/client";
import { ConflictError } from "../../shared/errors/appError";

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

/** Parts whose number differs from this one only by spaces, hyphens, punctuation, case or hidden characters. */
export async function findSimilarParts(db: Db, partNumber: string, excludeId?: string | null): Promise<SimilarPart[]> {
  const exact = cleanPartNumber(partNumber);
  const key = partNumberKey(exact);
  if (!key) return [];
  return db.$queryRaw<SimilarPart[]>`
    SELECT "id", "partNumber", "name", "partFlag" FROM "SparePart"
    WHERE regexp_replace(upper("partNumber"), '[^A-Z0-9]', '', 'g') = ${key}
      AND "partNumber" <> ${exact}
      ${excludeId ? Prisma.sql`AND "id" <> ${excludeId}` : Prisma.empty}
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
