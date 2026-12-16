import type { Prisma } from "@prisma/client";

/**
 * Stand-in customers made by the data migration (server/migration/load.ts, placeholderFor) for legacy job cards,
 * bills, receipts and challans whose customer was deleted in legacy: code X-<branch>-<legacy code>, first name
 * "Deleted customer". They keep those documents loaded, so they stay in the database but are hidden from the
 * customer list, pickers and search unless asked for ("Show deleted customers" on the Customers page).
 */
export const LEGACY_PLACEHOLDER: Prisma.CustomerWhereInput = {
  AND: [{ code: { startsWith: "X-" } }, { firstName: "Deleted customer" }],
};

export const NOT_LEGACY_PLACEHOLDER: Prisma.CustomerWhereInput = { NOT: LEGACY_PLACEHOLDER };
