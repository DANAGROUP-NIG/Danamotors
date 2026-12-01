import { blocksNewJobForCredit, creditPosition, permitsCreditCheckOverride } from "./credit-policy";

describe("credit policy", () => {
  it("counts unpaid invoices and approved estimates against the limit", () => {
    expect(creditPosition("100.00", "51.24", "30.15", "18.62")).toEqual({
      outstanding: 81.39,
      available: 18.61,
      overLimit: 0.01,
      fits: false,
    });
  });

  it("allows an estimate at the exact remaining credit", () => {
    expect(creditPosition("0.30", "0.10", "0.10", "0.10")).toEqual({
      outstanding: 0.2,
      available: 0.1,
      overLimit: 0,
      fits: true,
    });
  });

  it("preserves a negative available balance and reports the full excess", () => {
    expect(creditPosition("100", "110", "0", "1")).toEqual({
      outstanding: 110,
      available: -10,
      overLimit: 11,
      fits: false,
    });
  });

  it("blocks new jobs for open one-time credit and disallows overrides", () => {
    expect(blocksNewJobForCredit("ONE_TIME_APPROVED")).toBe(true);
    expect(blocksNewJobForCredit("SIGNED_MOU")).toBe(false);
    expect(blocksNewJobForCredit("NONE")).toBe(false);
    expect(permitsCreditCheckOverride()).toBe(false);
  });
});
