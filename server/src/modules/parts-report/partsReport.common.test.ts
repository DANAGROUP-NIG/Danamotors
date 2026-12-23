import { lineValues } from "./partsReport.common";

describe("lineValues", () => {
  it("values a bill line with trade discount, cash discount, handling and VAT", () => {
    expect(lineValues(2, 100, 10, 7.5)).toEqual({ gross: 200, tradeDiscount: 0, discount: 20, handling: 0, vat: 13.5, net: 193.5, beforeVat: 180 });
  });

  it("values a legacy line with nothing issued at zero instead of stopping the report", () => {
    expect(lineValues(0, 4249.32, 5, 7.5, { tradeDiscountPercent: 2, handlingPercent: 1 })).toEqual({ gross: 0, tradeDiscount: 0, discount: 0, handling: 0, vat: 0, net: 0, beforeVat: 0 });
  });
});
