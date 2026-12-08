import { ROLES } from "../../shared/constants/roles";
import {
  answerQueryBody,
  expectedDateProblem,
  partAnswerBody,
  partsCheckProblems,
  partsCheckSummary,
  queryAnswerSummary,
  rateDifference,
  suggestedAnswer,
} from "./job-parts-check.logic";
import {
  availableActions,
  checkStageAction,
  currentSubStep,
  stageActionPermitted,
  stageOwnerFor,
  stageSummaries,
  workNotStarted,
  type StageFacts,
} from "./job-stage.logic";

const facts = (overrides: Partial<StageFacts> = {}): StageFacts => ({
  stage: "DIAGNOSIS",
  status: "OPEN",
  qcState: "PENDING",
  technicianId: "tech-1",
  complaintCount: 1,
  openingSignatureProblem: null,
  checkInGates: null,
  approvalProblem: null,
  depositProblem: null,
  warrantyRelevant: false,
  diagnosisSubmitted: true,
  findingProblems: [],
  warrantyProblems: [],
  billed: false,
  creditApproved: false,
  unansweredCampaigns: 0,
  ...overrides,
});
const supervisor = { id: "wm-1", role: ROLES.WORKSHOP_MANAGER };
const store = { id: "so-1", role: ROLES.BRANCH_STORE_MANAGER };
const generalStore = { id: "gs-1", role: ROLES.GENERAL_STORE_MANAGER };
const advisor = { id: "sa-1", role: ROLES.SERVICE_ADVISOR };
const names = (views: { action: string }[]) => views.map((view) => view.action);

describe("store parts check in the job flow", () => {
  it("diagnosis with parts goes to the store; without parts straight to warranty or the advisor", () => {
    expect(names(availableActions(facts({ partsNeeded: true }), supervisor))).toEqual(["SEND_TO_STORE", "RETURN_TO_TECHNICIAN", "CANCEL"]);
    expect(checkStageAction("SEND_TO_STORE", facts({ partsNeeded: true }), supervisor)).toEqual({ ok: true, to: "PARTS_CHECK", toStatus: undefined });
    expect(names(availableActions(facts({ partsNeeded: false }), supervisor))).toEqual(["SEND_TO_ADVISOR", "RETURN_TO_TECHNICIAN", "CANCEL"]);
    expect(names(availableActions(facts({ partsNeeded: false, warrantyRelevant: true }), supervisor))).toEqual(["SEND_TO_WARRANTY", "RETURN_TO_TECHNICIAN", "CANCEL"]);
    // The store cannot act at diagnosis.
    expect(checkStageAction("SEND_TO_STORE", facts({ partsNeeded: true }), store)).toMatchObject({ ok: false, kind: "forbidden" });
  });

  it("the store answers every part before it hands the job to the workshop supervisor", () => {
    const checking = facts({ stage: "PARTS_CHECK", partsNeeded: true, partsCheckAnswered: false, partsCheckProblems: ["Answer the stock check for Oil filter."] });
    expect(currentSubStep(checking)).toBe("STORE_CHECK");
    expect(availableActions(checking, store)).toEqual([
      { action: "STORE_TO_SUPERVISOR", kind: "primary", enabled: false, reasons: ["Answer the stock check for Oil filter."], requiresNote: false },
    ]);
    expect(checkStageAction("STORE_TO_SUPERVISOR", { ...checking, partsCheckProblems: [] }, generalStore)).toEqual({ ok: true, to: "PARTS_CHECK", toStatus: undefined });
    // The supervisor waits for the store: nothing to confirm yet (only cancel).
    expect(names(availableActions(checking, supervisor))).toEqual(["CANCEL"]);
    expect(stageOwnerFor("PARTS_CHECK", { status: "OPEN", serviceAdvisorId: "sa-1", technicianId: "tech-1", qualityInspectorId: null, deliveryAdvisorId: null })).toEqual({
      ownerId: null,
      ownerRole: ROLES.BRANCH_STORE_MANAGER,
    });
  });

  it("the supervisor confirms the store's answers, returns them to the store or to the technician", () => {
    const review = facts({ stage: "PARTS_CHECK", partsNeeded: true, partsCheckAnswered: true });
    expect(currentSubStep(review)).toBe("PARTS_REVIEW");
    expect(names(availableActions(review, supervisor))).toEqual(["SEND_TO_ADVISOR", "RETURN_TO_TECHNICIAN", "RETURN_TO_STORE", "CANCEL"]);
    expect(names(availableActions({ ...review, warrantyRelevant: true }, supervisor))[0]).toBe("SEND_TO_WARRANTY");
    expect(checkStageAction("RETURN_TO_TECHNICIAN", review, supervisor)).toEqual({ ok: true, to: "DIAGNOSIS", toStatus: undefined });
    expect(checkStageAction("RETURN_TO_STORE", review, supervisor)).toEqual({ ok: true, to: "PARTS_CHECK", toStatus: undefined });
    expect(checkStageAction("STORE_TO_SUPERVISOR", review, store)).toMatchObject({ ok: false, kind: "unavailable" });
    expect(stageOwnerFor("PARTS_CHECK", { status: "OPEN", serviceAdvisorId: "sa-1", technicianId: "tech-1", qualityInspectorId: null, deliveryAdvisorId: null, partsCheckAnswered: true })).toEqual({
      ownerId: null,
      ownerRole: ROLES.WORKSHOP_MANAGER,
    });
  });

  it("store staff without jobcard:update can still hand the parts check on", () => {
    expect(stageActionPermitted({ role: ROLES.BRANCH_STORE_MANAGER, permissions: ["partissuance:create"] }, "STORE_TO_SUPERVISOR")).toBe(true);
    expect(stageActionPermitted({ role: ROLES.BRANCH_STORE_MANAGER, permissions: ["partissuance:create"] }, "SEND_TO_WARRANTY")).toBe(false);
  });

  it("a parts query holds the estimate with the store and blocks the release", () => {
    const estimate = facts({ stage: "ESTIMATE", partsQueryOpen: true, estimate: { hasEstimate: true, presented: true, decided: false, outcome: null, charge: "NONE" } });
    expect(currentSubStep(estimate)).toBe("PARTS_QUERY");
    expect(stageOwnerFor("ESTIMATE", { status: "OPEN", serviceAdvisorId: "sa-1", technicianId: null, qualityInspectorId: null, deliveryAdvisorId: null, partsQueryOpen: true, advanceHeldByBilling: true })).toEqual({
      ownerId: null,
      ownerRole: ROLES.BRANCH_STORE_MANAGER,
    });
    const decided = { ...estimate, estimate: { hasEstimate: true, presented: true, decided: true, outcome: "APPROVED" as const, charge: "NONE" as const } };
    expect(checkStageAction("RELEASE_TO_REPAIR", decided, advisor)).toMatchObject({ ok: false, reasons: [expect.stringMatching(/parts query/)] });
  });

  it("the step list shows the parts check as skipped when no parts were needed", () => {
    const at = new Date("2026-12-02T09:00:00Z");
    const summaries = stageSummaries("ESTIMATE", [
      { fromStage: "CHECK_IN", toStage: "DIAGNOSIS", actorName: "Ada", createdAt: at },
      { fromStage: "DIAGNOSIS", toStage: "ESTIMATE", actorName: "Bayo", createdAt: at, note: "Not under warranty" },
    ]);
    expect(summaries.map((row) => [row.stage, row.state, row.reason])).toEqual([
      ["CHECK_IN", "COMPLETED", null],
      ["DIAGNOSIS", "COMPLETED", null],
      ["PARTS_CHECK", "SKIPPED", "No parts to check"],
      ["WARRANTY", "SKIPPED", "Not under warranty"],
    ]);
    const checked = stageSummaries("ESTIMATE", [
      { fromStage: "DIAGNOSIS", toStage: "PARTS_CHECK", actorName: "Bayo", createdAt: at },
      { fromStage: "PARTS_CHECK", toStage: "ESTIMATE", actorName: "Bayo", createdAt: at, note: "Not under warranty" },
    ]);
    expect(checked.find((row) => row.stage === "PARTS_CHECK")).toMatchObject({ state: "COMPLETED", by: "Bayo" });
    expect(checked.find((row) => row.stage === "WARRANTY")).toMatchObject({ state: "SKIPPED" });
    expect(workNotStarted("PARTS_CHECK", "OPEN")).toBe(true);
  });
});

describe("parts check answers", () => {
  it("suggests the answer from the stock figures", () => {
    expect(suggestedAnswer(5, 2)).toBe("IN_STOCK");
    expect(suggestedAnswer(1, 2)).toBe("PARTLY_IN_STOCK");
    expect(suggestedAnswer(0, 2)).toBe("ORDER_REQUIRED");
  });

  it("validates an answer: a reason for not available, a date only for an order, one change at a time", () => {
    expect(partAnswerBody.safeParse({ answer: "IN_STOCK" }).success).toBe(true);
    expect(partAnswerBody.safeParse({ answer: "ORDER_REQUIRED", expectedOn: "2026-12-05" }).success).toBe(true);
    const missingReason = partAnswerBody.safeParse({ answer: "NOT_AVAILABLE" });
    expect(missingReason.success).toBe(false);
    expect(missingReason.error?.issues[0]).toMatchObject({ path: ["note"] });
    expect(partAnswerBody.safeParse({ answer: "IN_STOCK", expectedOn: "2026-12-05" }).error?.issues[0].path).toEqual(["expectedOn"]);
    expect(
      partAnswerBody.safeParse({ answer: "IN_STOCK", replacement: { sparePartId: "6f1c3c1e-4a3b-4d55-9a0b-0d3c3f6c1a11", reason: "ALTERNATE" }, restoreRequested: true }).success,
    ).toBe(false);
    expect(partAnswerBody.safeParse({ answer: "IN_STOCK", quantity: 1.005 }).success).toBe(false);
    expect(expectedDateProblem("2026-12-01", "2026-12-02")).toBe("The expected arrival date cannot be in the past");
    expect(expectedDateProblem("2026-12-02", "2026-12-02")).toBeNull();
  });

  it("names the parts still to answer and summarises the answers", () => {
    expect(partsCheckProblems([{ description: "Oil filter", stockAnswer: null }, { description: "Belt", stockAnswer: "IN_STOCK" }])).toEqual(["Answer the stock check for Oil filter."]);
    const five = Array.from({ length: 5 }, (_, index) => ({ description: `Part ${index + 1}`, stockAnswer: null }));
    expect(partsCheckProblems(five)).toHaveLength(4);
    expect(partsCheckSummary([
      { stockAnswer: "IN_STOCK", changeReason: null },
      { stockAnswer: "IN_STOCK", changeReason: "ALTERNATE" },
      { stockAnswer: "ORDER_REQUIRED", changeReason: null },
    ])).toBe("3 parts: 2 in stock, 1 to order. 1 changed by the store.");
  });
});

describe("parts queries", () => {
  it("each queried line gets parts or a no-option answer", () => {
    const line = "6f1c3c1e-4a3b-4d55-9a0b-0d3c3f6c1a11";
    const part = "7a1c3c1e-4a3b-4d55-9a0b-0d3c3f6c1a12";
    const requestId = "8b1c3c1e-4a3b-4d55-9a0b-0d3c3f6c1a13";
    expect(answerQueryBody.safeParse({ lines: [{ lineId: line, optionPartIds: [part], noOption: false }], requestId }).success).toBe(true);
    expect(answerQueryBody.safeParse({ lines: [{ lineId: line, optionPartIds: [], noOption: true }], requestId }).success).toBe(true);
    expect(answerQueryBody.safeParse({ lines: [{ lineId: line, optionPartIds: [], noOption: false }], requestId }).success).toBe(false);
    expect(answerQueryBody.safeParse({ lines: [{ lineId: line, optionPartIds: [part, part], noOption: false }], requestId }).success).toBe(false);
  });

  it("tells the advisor what the store found and what each part saves", () => {
    expect(queryAnswerSummary([{ optionCount: 2, noOption: false }, { optionCount: 0, noOption: true }])).toBe(
      "The store offered 2 parts for 1 of 2 lines. Open the estimate to use them.",
    );
    expect(queryAnswerSummary([{ optionCount: 0, noOption: true }])).toBe("The store has no other parts for the lines you asked about.");
    expect(rateDifference("480000.00", 310000)).toBe("170000.00");
    expect(rateDifference("100.10", "120.15")).toBe("-20.05");
  });
});
