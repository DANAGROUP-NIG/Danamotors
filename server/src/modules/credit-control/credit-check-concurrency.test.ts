jest.mock("../../prisma/client", () => ({
  __esModule: true,
  default: { $transaction: jest.fn() },
}));
jest.mock("./credit-exposure", () => ({ creditExposure: jest.fn() }));

import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { decideEstimateCreditCheck } from "./credit-check.service";
import { creditExposure } from "./credit-exposure";

it("rechecks the same customer balance after taking the lock for concurrent approvals", async () => {
  const actor = { userId: "reviewer", role: ROLES.CREDIT_CONTROL, branchId: "branch" };
  const decisions = new Map<string, string>();
  let customerLock = Promise.resolve();
  (creditExposure as jest.Mock).mockImplementation(async () => {
    const outstanding = decisions.size * 60;
    return new Map([["customer", { outstanding, available: 100 - outstanding }]]);
  });
  (prisma.$transaction as jest.Mock).mockImplementation(async callback => {
    let release: () => void = () => undefined;
    const tx = {
      customer: { findUnique: jest.fn().mockResolvedValue({ id: "customer", mergedIntoId: null }) },
      $queryRaw: jest.fn(async (query: Prisma.Sql | TemplateStringsArray) => {
        if ("sql" in query && query.sql.includes('FROM "Customer" WHERE')) {
          const first = customerLock;
          customerLock = new Promise(resolve => { release = resolve; });
          await first;
          return [];
        }
        if (!("sql" in query)) return [];
        const id = String(query.values[0]);
        return [{
          id, customerId: "customer", jobCardId: id, active: true,
          amount: new Prisma.Decimal(60), status: decisions.get(id) ?? "PENDING",
        }];
      }),
      $executeRaw: jest.fn(async (_query: TemplateStringsArray, status: string, _actorId: string, _comment: string, id: string) => {
        decisions.set(id, status);
        return 1;
      }),
    };
    try {
      return await callback(tx);
    } finally {
      release();
    }
  });
  const results = await Promise.allSettled([
    decideEstimateCreditCheck("first", actor, true, "Reviewed"),
    decideEstimateCreditCheck("second", actor, true, "Reviewed"),
  ]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter(result => result.status === "rejected")).toEqual([
    expect.objectContaining({ reason: expect.objectContaining({ statusCode: 409 }) }),
  ]);
  expect([...decisions.values()]).toEqual(["APPROVED"]);
});
