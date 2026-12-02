import type { Prisma } from "@prisma/client";
import { assertEstimateCreditApproved } from "./estimate-credit";
import { decideEstimateCreditCheck, listEstimateCreditChecks } from "./credit-check.service";
import { ROLES } from "../../shared/constants/roles";

describe("estimate credit gate", () => {
  const queryRaw = jest.fn();
  const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;

  it.each([
    [false, false],
    [true, true],
  ])("allows the action when credit required is %s and approved is %s", async (required, approved) => {
    queryRaw.mockResolvedValueOnce([{ required, approved }]);
    await expect(assertEstimateCreditApproved(tx, "customer", "estimate")).resolves.toBeUndefined();
  });

  it("rejects a credit customer without a Yes on the supplied revision", async () => {
    queryRaw.mockResolvedValueOnce([{ required: true, approved: false }]);
    await expect(assertEstimateCreditApproved(tx, "customer", "revision")).rejects.toMatchObject({
      code: "CREDIT_CHECK_APPROVAL_REQUIRED",
    });
    expect(queryRaw).toHaveBeenLastCalledWith(expect.anything(), "revision", "customer");
  });

  it.each([ROLES.ADMIN, ROLES.COO, ROLES.CREDIT_CONTROL, ROLES.ACCOUNT_MANAGER])(
    "denies a branchless %s before loading data",
    async role => {
      const actor = { userId: "actor", role, branchId: null };
      await expect(listEstimateCreditChecks(actor, 1, 25)).rejects.toMatchObject({ statusCode: 403 });
      await expect(decideEstimateCreditCheck("check", actor, true, "Approve")).rejects.toMatchObject({ statusCode: 403 });
    },
  );
});
