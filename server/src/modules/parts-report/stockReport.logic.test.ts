import { bandLabels, bandOf, dealerRateOn, reorderPlan, StockValuation, untrackedOpening } from "./stockReport.logic";

const day = (d: string) => new Date(`${d}T10:00:00+01:00`);

describe("StockValuation (FIFO)", () => {
  // CPD 54530H9100 BALL JOINT ASSY-LWR ARM, Stock Ledger Revised from 27/02/26.
  function ballJoint() {
    const stock = new StockValuation("FIFO", 39258);
    stock.receive(1, 39258, day("2026-02-23"));
    stock.receive(6, 37314, day("2026-02-27"));
    stock.receive(2, 39258, day("2026-02-27"));
    return stock;
  }

  it("issues the oldest receipt first, one piece per rate", () => {
    const stock = ballJoint();
    expect(stock.value).toBe(341658);
    // STN 000080 (03/03/26): one unit at 39,258 and one at 37,314.
    expect(stock.issue(2)).toEqual([
      { quantity: 1, rate: 39258, value: 39258 },
      { quantity: 1, rate: 37314, value: 37314 },
    ]);
    expect(stock.quantity).toBe(7);
    expect(stock.value).toBe(265086);
  });

  it("uses up decimal stock to exactly zero (legacy paint in litres)", () => {
    // KP PAINT-V9: 0.1 + 0.2 litres in, 0.3 out left 4e-16 and a zero line on Current Stock.
    for (const basis of ["FIFO", "DEALER"] as const) {
      const stock = new StockValuation(basis, 1000);
      stock.receive(0.1, 1000, day("2026-01-05"));
      stock.receive(0.2, 1000, day("2026-01-06"));
      stock.issue(0.3);
      expect(stock.quantity).toBe(0);
      expect(stock.stock).toEqual([]);
      stock.issue(0.7);
      stock.receive(0.4, 1000, day("2026-01-07"));
      stock.receive(0.3, 1000, day("2026-01-08"));
      expect(stock.quantity).toBe(0);
    }
    expect(untrackedOpening(0.3, [{ quantity: 0.1 }, { quantity: 0.2 }])).toBe(0);
  });

  it("keeps the newest receipts in stock", () => {
    const stock = ballJoint();
    stock.issue(6);
    expect(stock.stock).toEqual([
      { quantity: 1, rate: 37314, date: day("2026-02-27") },
      { quantity: 2, rate: 39258, date: day("2026-02-27") },
    ]);
  });

  it("merges consecutive pieces at the same rate", () => {
    const stock = new StockValuation("FIFO", 8829);
    stock.receive(1, 8829, null);
    stock.receive(200, 8829, day("2026-01-08"));
    expect(stock.issue(30)).toEqual([{ quantity: 30, rate: 8829, value: 264870 }]);
  });

  it("issues at value 0 when there is no stock, and makes the shortfall good from the next receipt", () => {
    const stock = new StockValuation("FIFO", 100);
    expect(stock.issue(3)).toEqual([{ quantity: 3, rate: 0, value: 0 }]);
    expect(stock.quantity).toBe(-3);
    expect(stock.value).toBe(0);
    stock.receive(5, 120, day("2026-06-04"));
    expect(stock.quantity).toBe(2);
    expect(stock.value).toBe(240);
  });

  it("applies signed movements: receipts at their rate, issues at cost", () => {
    const stock = new StockValuation("FIFO", 100);
    expect(stock.apply(4, 156762, day("2026-01-02"))).toEqual([{ quantity: 4, rate: 156762, value: 627048 }]);
    expect(stock.apply(-3, 999, day("2026-01-05"))).toEqual([{ quantity: 3, rate: 156762, value: 470286 }]);
    expect(stock.apply(0, 1, day("2026-01-05"))).toEqual([]);
  });
});

describe("StockValuation (dealer rate)", () => {
  it("values every unit, received or issued, at the dealer rate", () => {
    const stock = new StockValuation("DEALER", 4700);
    expect(stock.apply(6, 10000, day("2026-03-01"))).toEqual([{ quantity: 6, rate: 4700, value: 28200 }]);
    expect(stock.issue(8)).toEqual([{ quantity: 8, rate: 4700, value: 37600 }]);
    expect(stock.quantity).toBe(-2);
    expect(stock.value).toBe(-9400);
  });
});

describe("untrackedOpening", () => {
  it("is the stock the movements on record do not explain", () => {
    expect(untrackedOpening(10, [{ quantity: 4 }, { quantity: -2 }])).toBe(8);
    expect(untrackedOpening(0, [{ quantity: 3 }])).toBe(-3);
    expect(untrackedOpening(5, [])).toBe(5);
  });
});

describe("bandLabels", () => {
  it("labels five limits as six bands", () => {
    expect(bandLabels([30, 60, 90, 180, 365])).toEqual([
      "0–30 days",
      "31–60 days",
      "61–90 days",
      "91–180 days",
      "181–365 days",
      "Above 365 days",
    ]);
  });
});

describe("bandOf", () => {
  it("puts a value in the first band whose limit it does not pass", () => {
    const limits = [10000, 20000, 40000, 60000, 100000];
    expect([0, 10000, 10001, 59999, 100000, 100001].map((km) => bandOf(km, limits))).toEqual([0, 0, 1, 3, 4, 5]);
    expect(bandLabels(limits, "km")[5]).toBe("Above 100000 km");
  });

  it("reproduces the legacy Reorder Level Report (Kia Plaza, as on 05/06/2026, 3 months)", () => {
    // Without STN: 263202A501 14 used, stock 1; 263202R000 1 used, stock 0; CAA0 4 used, stock 3 (not listed).
    expect(reorderPlan(14, 90, null, 1, 0)).toEqual({ average: 4.67, minLevel: 4.67, reorderLevel: 4.67, orderQty: 4 });
    expect(reorderPlan(1, 90, null, 0, 0)).toEqual({ average: 0.33, minLevel: 0.33, reorderLevel: 0.33, orderQty: 1 });
    expect(reorderPlan(4, 90, null, 3, 0)).toBeNull();
    // With STN: CAA0 4 + 15 = 19, stock 3 → 6.33, order 4; N000 4 + 5 = 9, stock 6 → nothing to order.
    expect(reorderPlan(19, 90, null, 3, 0)).toEqual({ average: 6.33, minLevel: 6.33, reorderLevel: 6.33, orderQty: 4 });
    expect(reorderPlan(9, 90, null, 6, 0)).toBeNull();
    // No consumption: not listed. A back order counts as already ordered. Entered re-order qty replaces the formula.
    expect(reorderPlan(0, 90, null, 0, 0)).toBeNull();
    expect(reorderPlan(14, 90, null, 1, 2)).toMatchObject({ orderQty: 2 });
    expect(reorderPlan(0, 90, 10, 3, 0)).toEqual({ average: 0, minLevel: 10, reorderLevel: 10, orderQty: 7 });
    // Abuja's period is 12 months.
    expect(reorderPlan(24, 365, null, 0, 0)).toMatchObject({ average: 2, orderQty: 2 });
  });

  it("reproduces the legacy Reorder Level Report's unavailable qty and decimal units (Kia Plaza, as on 07/03/2026)", () => {
    // GEAR OIL (litres): 2 used. Without STN 0.67 to order, not rounded; with STN, STN 2026000031 asked 6 and sent 0.
    expect(reorderPlan(2, 90, null, 0, 0, { decimal: true })).toEqual({ average: 0.67, minLevel: 0.67, reorderLevel: 0.67, orderQty: 0.67 });
    expect(reorderPlan(2, 90, null, 0, 0, { unavailable: 6, decimal: true })).toEqual({ average: 2.67, minLevel: 2.67, reorderLevel: 2.67, orderQty: 2.67 });
    // ATF SP-III (litres): 10 used, stock 3 → 0.33. SAE 0W-20 with STN: 711.5 used, stock 18 → 219.17.
    expect(reorderPlan(10, 90, null, 3, 0, { decimal: true })).toMatchObject({ average: 3.33, orderQty: 0.33 });
    expect(reorderPlan(711.5, 90, null, 18, 0, { decimal: true })).toMatchObject({ average: 237.17, orderQty: 219.17 });
    // A whole unit with the same figures is rounded up; an entered level ignores the unavailable qty.
    expect(reorderPlan(2, 90, null, 0, 0, { unavailable: 6 })).toMatchObject({ orderQty: 3 });
    expect(reorderPlan(0, 90, 10, 3, 0, { unavailable: 6 })).toEqual({ average: 2, minLevel: 10, reorderLevel: 10, orderQty: 7 });
  });
});

describe("dealerRateOn", () => {
  it("is today's rate when the rate has not changed since the date", () => {
    expect(dealerRateOn(2210282.64, [])).toBe(2210282.64);
  });

  it("is the rate the first later change replaced (legacy froze 96160Q6030FHV at 2,196,022.75)", () => {
    expect(dealerRateOn(2300000, [{ oldDealerRate: 2196022.75 }, { oldDealerRate: 2210282.64 }])).toBe(2196022.75);
  });

  it("keeps today's rate for a part added after the date", () => {
    expect(dealerRateOn(500, [{ oldDealerRate: null }])).toBe(500);
  });
});
