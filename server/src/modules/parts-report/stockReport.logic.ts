/**
 * Stock valuation for the stock reports (legacy "Based on: FIFO / Dealer Rate").
 *
 * A branch's stock of one part is replayed movement by movement. On FIFO the oldest receipt
 * is issued first, so the stock left is always the newest receipts; on dealer rate every unit
 * is worth the part's dealer rate. Issues made when there was no stock to cost them against
 * go out at value 0, as on the legacy ledger ("All values in Issue are at Cost").
 */
import { money } from "../finance/money";
import { roundQty } from "../../shared/quantity";

export type Basis = "FIFO" | "DEALER";

export interface Layer {
  quantity: number;
  rate: number;
  /** When the units were received; null for stock with no receipt on record (opening stock). */
  date: Date | null;
}

export interface Piece {
  quantity: number;
  rate: number;
  value: number;
}

/** Movement types that change a branch's stock quantity. RESERVED/UNRESERVED do not. */
export const STOCK_MOVEMENTS = ["STOCKED", "RECEIVED", "TRANSFER_IN", "RETURNED", "ADJUSTMENT", "ISSUED", "TRANSFER_OUT", "VENDOR_RETURN"];
/** Movement types that consume stock (issues, for slow-moving and consumption). */
export const ISSUE_MOVEMENTS = ["ISSUED", "TRANSFER_OUT"];

export class StockValuation {
  private layers: Layer[] = [];
  /** Units issued with nothing in stock; later receipts make them good first. */
  private deficit = 0;

  constructor(
    private readonly basis: Basis,
    private readonly dealerRate: number,
  ) {}

  get quantity() {
    // Quantities keep two decimals: rounding each step stops float noise (legacy litres and kilograms, e.g. paint) from
    // leaving a used-up part at 1e-15 and showing it as a zero stock line.
    return roundQty(this.layers.reduce((s, l) => s + l.quantity, 0) - this.deficit) || 0;
  }

  get value() {
    if (this.basis === "DEALER") return money(this.quantity * this.dealerRate);
    return money(this.layers.reduce((s, l) => s + l.quantity * l.rate, 0));
  }

  /** The units in stock, oldest first. */
  get stock(): readonly Layer[] {
    return this.layers;
  }

  receive(quantity: number, rate: number, date: Date | null) {
    const covered = Math.min(quantity, this.deficit);
    this.deficit = roundQty(this.deficit - covered);
    const left = roundQty(quantity - covered);
    if (left > 0) this.layers.push({ quantity: left, rate: this.basis === "FIFO" ? rate : this.dealerRate, date });
  }

  /** Takes units out oldest first; consecutive pieces at the same rate are merged. */
  issue(quantity: number): Piece[] {
    const pieces: Piece[] = [];
    const take = (q: number, rate: number) => {
      const last = pieces[pieces.length - 1];
      if (last && last.rate === rate) last.quantity = roundQty(last.quantity + q);
      else pieces.push({ quantity: q, rate, value: 0 });
    };
    let left = quantity;
    while (left > 0 && this.layers.length) {
      const layer = this.layers[0];
      const q = Math.min(left, layer.quantity);
      take(q, layer.rate);
      layer.quantity = roundQty(layer.quantity - q);
      left = roundQty(left - q);
      if (layer.quantity <= 0) this.layers.shift();
    }
    if (left > 0) {
      this.deficit = roundQty(this.deficit + left);
      take(left, this.basis === "FIFO" ? 0 : this.dealerRate);
    }
    return pieces.map((p) => ({ ...p, value: money(p.quantity * p.rate) }));
  }

  /** Applies a signed movement: receipts at `rate`, issues at cost. */
  apply(quantity: number, rate: number, date: Date): Piece[] {
    if (quantity > 0) {
      this.receive(quantity, rate, date);
      const unit = this.basis === "FIFO" ? rate : this.dealerRate;
      return [{ quantity, rate: unit, value: money(quantity * unit) }];
    }
    return quantity < 0 ? this.issue(-quantity) : [];
  }
}

/**
 * The dealer rate in force on a date, from the part's rate changes made after it, oldest first: the
 * rate the first of them replaced. With no later change, today's rate. A part added after the date
 * (no old rate) keeps today's rate. Legacy Year End froze the opening value at the dealer rate of
 * the day it ran, so a report as on 31 December gives the same value whenever it is run.
 */
export function dealerRateOn(current: number, laterChanges: { oldDealerRate: number | null }[]) {
  return laterChanges[0]?.oldDealerRate ?? current;
}

/**
 * Stock held before the first movement on record (migrated or seeded stock): what the current
 * quantity cannot be explained by the movements.
 */
export function untrackedOpening(currentQuantity: number, movements: { quantity: number }[]) {
  return roundQty(currentQuantity - movements.reduce((s, m) => s + m.quantity, 0)) || 0;
}

/** Legacy default: ageing in years (1 to 5). */
export const DEFAULT_AGE_LIMITS = [365, 730, 1095, 1460, 1825];

/** Band labels for five increasing limits, e.g. "0–365 days" … "Above 1825 days". */
export function bandLabels(limits: number[], unit = "days") {
  return [...limits.map((limit, i) => `${i === 0 ? 0 : limits[i - 1] + 1}–${limit} ${unit}`), `Above ${limits[limits.length - 1]} ${unit}`];
}

/** The band a value falls in: 0 up to the first limit … `limits.length` above the last. */
export function bandOf(value: number, limits: number[]) {
  const i = limits.findIndex((limit) => value <= limit);
  return i < 0 ? limits.length : i;
}

/**
 * Legacy Reorder Level Report. Average monthly consumption over the period (legacy control1.reordermonth: 3 months
 * at Lagos and CPD, 12 at Abuja; the period is in days, counted in whole months: 90 = 3, 365 = 12). The minimum and
 * re-order levels are that average ("Calculate based on Formula") or the entered re-order quantity. The quantity to
 * order is the level less closing stock and back order; null when there is nothing to order.
 * Kia Plaza 05/06/2026, 263202A501: 14 used in 3 months → 4.67, stock 1 → order 4.
 *
 * - `unavailable`: demand in the period that could not be supplied (legacy "Unavail. Qty"). Legacy adds it to the
 *   consumption before averaging: Kia Plaza 07/03/2026 with Include STN, GEAR OIL 2 used + 6 unavailable → 2.67.
 * - `decimal`: the part's unit allows decimal quantities (UOM master, legacy UnitMast.DecimalAllow). Legacy rounds
 *   the quantity to order up only for whole units: GEAR OIL (litres) 0.67, a filter 0.33 → 1.
 */
export function reorderPlan(
  consumed: number,
  days: number,
  entered: number | null,
  closing: number,
  backOrder: number,
  { unavailable = 0, decimal = false }: { unavailable?: number; decimal?: boolean } = {},
) {
  const months = Math.max(1, Math.round(days / 30));
  const average = Math.round(((consumed + unavailable) / months) * 100) / 100;
  const level = entered ?? average;
  const exact = Math.round((level - closing - backOrder) * 100) / 100;
  const orderQty = decimal ? exact : Math.ceil(exact);
  if (!(orderQty > 0)) return null;
  return { average, minLevel: level, reorderLevel: level, orderQty };
}
