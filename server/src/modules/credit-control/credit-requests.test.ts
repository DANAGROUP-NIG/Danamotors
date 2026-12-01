import { ROLES } from "../../shared/constants/roles";
import { canTransitionCreditRequest, decideCreditRequest, raiseCreditRequest } from "./credit-requests.service";

describe("credit request policy", () => {
  it("rejects a 16-day one-time request before reading the database", async () => {
    await expect(raiseCreditRequest({
      customerId: "customer", jobCardId: "job", kind: "ONE_TIME",
      amount: 100, creditDays: 16, reason: "Waiting for funds",
    }, { userId: "advisor", role: ROLES.SERVICE_ADVISOR, branchId: "branch" }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it("requires review and a recommendation before the COO can act on one-time credit", () => {
    expect(canTransitionCreditRequest("ONE_TIME", "RAISED", "APPROVED")).toBe(false);
    expect(canTransitionCreditRequest("ONE_TIME", "RAISED", "UNDER_REVIEW")).toBe(true);
    expect(canTransitionCreditRequest("ONE_TIME", "UNDER_REVIEW", "RECOMMENDED")).toBe(true);
    expect(canTransitionCreditRequest("ONE_TIME", "RECOMMENDED", "APPROVED")).toBe(true);
    expect(canTransitionCreditRequest("ONE_TIME", "NOT_RECOMMENDED", "DECLINED")).toBe(true);
    expect(canTransitionCreditRequest("ONE_TIME", "APPROVED", "DECLINED")).toBe(false);
    expect(canTransitionCreditRequest("ONE_TIME", "CLOSED", "APPROVED")).toBe(false);
  });

  it("routes a signed customer application from submission to COO decision", () => {
    expect(canTransitionCreditRequest("SIGNED_MOU", "RAISED", "UNDER_REVIEW")).toBe(false);
    expect(canTransitionCreditRequest("SIGNED_MOU", "RAISED", "APPROVED")).toBe(true);
    expect(canTransitionCreditRequest("SIGNED_MOU", "RAISED", "DECLINED")).toBe(true);
  });

  it("rejects a final decision from an account manager", async () => {
    await expect(decideCreditRequest("request", "APPROVED", "Reviewed", {
      userId: "manager", role: ROLES.ACCOUNT_MANAGER, branchId: "branch",
    })).rejects.toMatchObject({ statusCode: 403 });
  });
});
