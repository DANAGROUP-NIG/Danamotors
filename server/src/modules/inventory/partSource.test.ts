import {
  bySourceOrder,
  defaultSourceCategory,
  indentProblem,
  isOtherRecord,
  resolveByNumber,
  resolveCountedNumber,
  sourceLabel,
  sourcePartCode,
  sourceRecordProblem,
} from "./partSource";
import { reviewApprovedScope } from "../service/estimate-approval";

const main = { partNumber: "546512S000", partFlag: "O", sourceOfPartId: null, role: "MAIN" };

describe("part source records", () => {
  it("labels every source code and passes unknown codes through", () => {
    expect(sourceLabel("O")).toBe("Mobis (original part)");
    expect(sourceLabel("U")).toBe("Second-hand / used");
    expect(sourceLabel("R")).toBe("Repaired");
    expect(sourceLabel("Z")).toBe("Z");
  });

  it("keeps the source in the internal part code, never in the part number", () => {
    expect(sourcePartCode(" 54651 ", "U")).toBe("54651-U");
  });

  it("prices local, used and repaired records like legacy local parts (category L) and others like the main part", () => {
    expect(defaultSourceCategory("L", "C")).toBe("L");
    expect(defaultSourceCategory("U", "C")).toBe("L");
    expect(defaultSourceCategory("R", null)).toBe("L");
    expect(defaultSourceCategory("A", "C")).toBe("C");
  });

  it("allows one record per source, never the main part's own source, and only one level deep", () => {
    expect(sourceRecordProblem(main, "U")).toBeNull();
    expect(sourceRecordProblem(main, "O")).toContain("already a Mobis (original part) part");
    expect(sourceRecordProblem(main, "U", ["L", "U"])).toContain("already has a Second-hand / used record");
    expect(sourceRecordProblem({ ...main, partFlag: "U", sourceOfPartId: "m1" }, "R")).toContain(
      "itself a source record",
    );
    expect(sourceRecordProblem({ ...main, role: "ALTERNATE" }, "U")).toContain("alternate part");
  });

  it("keeps local, used and repaired records off CPD indents", () => {
    expect(indentProblem(main)).toBeNull();
    expect(indentProblem({ ...main, partFlag: "A" })).toBeNull();
    expect(indentProblem({ ...main, partFlag: "L" })).toContain("bought by the branch");
    expect(indentProblem({ partNumber: "546512S000", partFlag: "A", sourceOfPartId: "m1" })).toContain("cannot be indented");
  });

  it("treats each source record as its own approved scope", () => {
    const estimate = {
      id: "e1",
      status: "Approved",
      currency: "NGN",
      amount: 9000,
      approvals: [{ approved: true, customerId: "c1" }],
      lines: [{ type: "PART", referenceId: "used-record", partSource: "U", description: "Shock absorber", quantity: 1, rate: 9000, amount: 9000 }],
    };
    const used = reviewApprovedScope(estimate, [{ type: "PART", referenceId: "used-record", description: "Shock absorber", quantity: 1, rate: 9000, amount: 9000 }], "c1");
    expect(used.canBill).toBe(true);
    const mobis = reviewApprovedScope(estimate, [{ type: "PART", referenceId: "mobis-record", description: "Shock absorber", quantity: 1, rate: 41400, amount: 41400 }], "c1");
    expect(mobis.canBill).toBe(false);
    expect(mobis.issues.join(" ")).toContain("Not in approved scope");
  });
});

describe("a part number shared by a main part and its source records", () => {
  // Same real number, one record per source (28113-2J000 from Mobis and bought locally).
  const mobis = { id: "m", partNumber: "28113-2J000", partFlag: "O", sourceOfPartId: null };
  const local = { id: "l", partNumber: "28113-2J000", partFlag: "L", sourceOfPartId: "m" };
  const used = { id: "u", partNumber: "28113-2J000", partFlag: "U", sourceOfPartId: "m" };

  it("means the main part when no source is given, and the picked source otherwise", () => {
    expect(resolveByNumber([local, used, mobis])).toBe(mobis);
    expect(resolveByNumber([local, mobis, used], "U")).toBe(used);
    expect(resolveByNumber([mobis, local], "R")).toBeNull();
    expect(resolveByNumber([])).toBeNull();
  });

  it("takes a lone source record on its own number (one the migration left alone), never one of several", () => {
    const leftover = { ...local, partNumber: "28113-2J000X" };
    expect(resolveByNumber([leftover])).toBe(leftover);
    expect(resolveByNumber([local, used])).toBeNull();
  });

  it("lists the main part first, then its sources in code order", () => {
    expect([used, local, mobis].sort(bySourceOrder).map((r) => r.partFlag)).toEqual(["O", "L", "U"]);
  });

  it("treats the same number with another flag as a different record on a handheld pick", () => {
    expect(isOtherRecord(mobis, "28113-2j000")).toBe(false);
    expect(isOtherRecord(mobis, "28113-2J000", "O")).toBe(false);
    expect(isOtherRecord(mobis, "28113-2J000", "L")).toBe(true);
    expect(isOtherRecord(mobis, "28113-2J100")).toBe(true);
    expect(isOtherRecord(mobis, "  ")).toBe(false);
  });

  it("counts a number on the record already on the stock taking, else on the main part with a note", () => {
    expect(resolveCountedNumber([mobis], new Set())).toEqual({ part: mobis, note: null });
    expect(resolveCountedNumber([mobis, local], new Set(["l"]))).toEqual({ part: local, note: null });
    const both = resolveCountedNumber([local, mobis], new Set(["l", "m"]));
    expect(both.part).toBe(mobis);
    expect(both.note).toContain("also stocked as Local purchase");
    const none = resolveCountedNumber([local, used, mobis], new Set());
    expect(none.part).toBe(mobis);
    expect(none.note).toContain("Local purchase, Second-hand / used");
    expect(resolveCountedNumber([], new Set())).toEqual({ part: null, note: null });
  });
});
