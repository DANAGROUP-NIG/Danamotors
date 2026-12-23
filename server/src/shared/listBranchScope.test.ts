import { branchFilter } from "./listBranchScope";

describe("branchFilter", () => {
  it("adds no filter for all branches", () => {
    expect(branchFilter(undefined)).toEqual({});
    expect(branchFilter("")).toEqual({});
  });

  it("filters on one branch, or a branch and its store locations", () => {
    expect(branchFilter("kp")).toEqual({ branchId: "kp" });
    expect(branchFilter(["kp"])).toEqual({ branchId: "kp" });
    expect(branchFilter(["kp", "qs"])).toEqual({ branchId: { in: ["kp", "qs"] } });
  });

  it("filters on another column", () => {
    expect(branchFilter(["cpd", "ps"], "sourceBranchId")).toEqual({ sourceBranchId: { in: ["cpd", "ps"] } });
  });
});
