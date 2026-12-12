import { z } from "zod";

/**
 * Stock and document quantities. Legacy keeps them as float, so litres and kilograms carry decimals (up to two
 * here). Whole units stay the rule for a part whose unit of measure does not allow decimals (UOM master "Decimal
 * quantities allowed", legacy unitmast.decimalallow): the StockTransaction trigger refuses a fractional movement of
 * such a part (WHOLE_UNITS, a 400 from the error handler).
 */
export const QTY_STEP = 0.01;
export const QTY_DECIMALS_MESSAGE = "Quantity can have at most 2 decimals";

/** A quantity schema: a number with at most two decimals. Chain .positive() / .nonnegative() as before. */
export const qtyNumber = (message = QTY_DECIMALS_MESSAGE) => z.number().finite().multipleOf(QTY_STEP, message);

/** Rounds away float noise (0.1 + 0.2) to the two decimals quantities are kept in. */
export const roundQty = (n: number) => Math.round(n * 100) / 100;

/** True for a finite number with at most two decimals. */
export const isQty = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
