/**
 * Stock and document quantities: up to two decimals (litres, kilograms), as legacy keeps them. Whether a part may
 * take decimals depends on its unit of measure (UOM master "Decimal quantities allowed"); the server refuses a
 * fractional quantity of a part counted in whole units with a clear message.
 */
export const QTY_STEP = 0.01;

/** True for a finite number with at most two decimals. */
export const isQty = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/** Message for a quantity that is not a number with at most two decimals. */
export const QTY_MESSAGE = "Enter a quantity with at most 2 decimals";

/** Rounds away float noise (0.1 + 0.2) to the two decimals quantities are kept in. */
export const roundQty = (n: number) => Math.round(n * 100) / 100;
