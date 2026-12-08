import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { PERMISSIONS, ROLES } from "../../shared/constants/roles";
import { applyApprovedScopeDiscounts } from "./estimate-approval";
import { estimateTotals } from "./job-estimate.logic";
import { priceReviewLines, reviewDecision } from "./estimate-review.logic";
import { JobEstimateService } from "./job-estimate.service";

jest.mock("../../prisma/client", () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(), $queryRaw: jest.fn(),
    jobCard: { findUnique: jest.fn() }, user: { findMany: jest.fn() },
    estimate: { findFirst: jest.fn(), update: jest.fn() }, estimateLine: { update: jest.fn() },
    auditLog: { create: jest.fn() }, notification: { createMany: jest.fn() },
  },
}));

const D = (value: string | number) => new Prisma.Decimal(value);
const estimateId = "ad7ce2df-9c24-4ad2-9435-d84a368c9337";
const partId = "f3f968cd-fdfd-4fcc-9f76-7910c4a8060a";
const serviceId = "d0c427ce-1184-4121-bd89-97fb767a799e";
const advisor = { id: "advisor", role: ROLES.SERVICE_ADVISOR, branchId: "home", permissions: [PERMISSIONS.JOBCARD_UPDATE, PERMISSIONS.ESTIMATE_CREATE] };
const admin = { id: "reviewer", role: ROLES.ADMIN, branchId: "home", permissions: [] };
const pricedLine = (id: string, type = "PART") => ({
  id, type, description: type, quantity: D(2), rate: D(50), amount: D(100), grossAmount: null,
  payer: "CUSTOMER" as const, vatRate: null, carriedOver: false, discountType: null, discountValue: null,
});

it("calculates percentage and fixed discounts before each rate's VAT and keeps exempt lines at zero", () => {
  const lines = priceReviewLines([
    pricedLine(partId),
    { ...pricedLine(serviceId, "SERVICE"), vatRate: D(5) },
    { ...pricedLine("exempt", "LABOUR"), vatRate: D(0) },
  ], D(7.5), [
    { lineId: partId, type: "PERCENTAGE", value: "10" },
    { lineId: serviceId, type: "VALUE", value: "20" },
    { lineId: "exempt", type: "VALUE", value: "100" },
  ]);
  expect(lines.map(({ grossAmount, netAmount, vatAmount, lineTotal }) =>
    [grossAmount, netAmount, vatAmount, lineTotal].map(value => value.toFixed(2)))).toEqual([
    ["100.00", "90.00", "6.75", "96.75"],
    ["100.00", "80.00", "4.00", "84.00"],
    ["100.00", "0.00", "0.00", "0.00"],
  ]);
  expect(estimateTotals(lines.map(line => ({ ...line, amount: line.netAmount, payer: "CUSTOMER" })), D(7.5)))
    .toMatchObject({ customerSubtotal: "170.00", vat: "10.75", customerTotal: "180.75" });
});

it("preserves document rounding and rejects discounts above the limits", () => {
  const small = { ...pricedLine(partId), rate: D("0.03") };
  const lines = priceReviewLines([small, { ...small, id: serviceId }], D(7.5));
  expect(lines.map(line => line.vatAmount.toFixed(2))).toEqual(["0.00", "0.01"]);
  for (const type of ["VALUE", "PERCENTAGE"] as const) {
    expect(() => priceReviewLines([pricedLine(partId)], D(7.5), [{ lineId: partId, type, value: "100.01" }])).toThrow();
    expect(priceReviewLines([pricedLine(partId)], D(7.5), [{ lineId: partId, type, value: "0" }])[0].netAmount.toFixed(2)).toBe("100.00");
  }
  expect(reviewDecision.safeParse({ action: "reject", estimateId, updatedAt: new Date().toISOString(), remark: "  " }).success).toBe(false);
});

it("applies one approved discount across split part issues without losing a kobo", () => {
  const scope = { ...pricedLine(partId), referenceId: partId, discountAmount: D("10.01") };
  const actual = { type: "PART", description: "Part", referenceId: partId, quantity: 1, amount: 50, rate: 50 };
  const result = applyApprovedScopeDiscounts({ id: estimateId, status: "Approved", amount: 89.99, lines: [scope], approvals: [] }, [actual, actual]);
  expect(result.map(line => line.amount)).toEqual([44.99, 45]);
});

describe("branch estimate review", () => {
  const service = new JobEstimateService();
  const initialTime = new Date("2026-12-04T12:00:00.000Z");
  let revision: {
    id: string; updatedAt: Date; reviewStatus: string; reviewRevision: number; version: number;
    vatRate: Prisma.Decimal; approvals: unknown[]; lines: ReturnType<typeof pricedLine>[];
  };
  const identity = () => ({ estimateId, updatedAt: revision.updatedAt.toISOString() });

  beforeEach(() => {
    jest.resetAllMocks();
    revision = { id: estimateId, updatedAt: initialTime, reviewStatus: "DRAFT", reviewRevision: 0,
      version: 1, vatRate: D(7.5), approvals: [], lines: [pricedLine(partId)] };
    (prisma.$transaction as jest.Mock).mockImplementation(operation => operation(prisma));
    (prisma.jobCard.findUnique as jest.Mock).mockResolvedValue({
      id: "job", jobNumber: "JOB-1", branchId: "home", stage: "ESTIMATE", jobType: "SERVICE", serviceAdvisorId: advisor.id,
    });
    (prisma.estimate.findFirst as jest.Mock).mockImplementation(async () => revision);
    (prisma.estimate.update as jest.Mock).mockImplementation(async ({ data }) => {
      revision = { ...revision, ...data, updatedAt: new Date(revision.updatedAt.getTime() + 1) };
      return revision;
    });
    (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: admin.id }]);
    jest.spyOn(service, "view").mockResolvedValue(undefined as unknown as Awaited<ReturnType<typeof service.view>>);
  });

  it("snapshots submission, rejection, resubmission and approval, and notifies only the reviewer and owner", async () => {
    await service.submitReview("job", advisor, identity());
    expect(prisma.user.findMany).toHaveBeenCalledWith({ where: { branchId: "home", isActive: true, role: { name: ROLES.ADMIN } }, select: { id: true } });
    const stale = identity();
    await service.decideReview("job", admin, { ...identity(), action: "reject", remark: "Check the price" });
    await expect(service.decideReview("job", admin, { ...stale, action: "approve", discounts: [] })).rejects.toThrow("Reload");
    await service.submitReview("job", advisor, identity());
    await service.decideReview("job", admin, { ...identity(), action: "approve", discounts: [{ lineId: partId, type: "PERCENTAGE", value: "20" }] });
    expect(revision).toMatchObject({ reviewStatus: "ESTIMATE_APPROVED", reviewRevision: 2 });
    const audit = (prisma.auditLog.create as jest.Mock).mock.calls.map(([arg]) => [arg.data.action, JSON.parse(arg.data.details)]);
    expect(audit.map(([action, data]) => [action, data.revision, data.totals.vat])).toEqual([
      ["ESTIMATE_PENDING_APPROVAL", 1, "7.50"], ["ESTIMATE_REJECTED", 1, "7.50"],
      ["ESTIMATE_PENDING_APPROVAL", 2, "7.50"], ["ESTIMATE_APPROVED", 2, "6.00"],
    ]);
    const notices = (prisma.notification.createMany as jest.Mock).mock.calls.map(([arg]) => arg.data[0]);
    expect(notices.map(notice => notice.userId)).toEqual([admin.id, advisor.id, admin.id, advisor.id]);
    expect(notices[1]).toMatchObject({ link: "/job-cards/job", message: expect.stringContaining("Check the price") });
  });

  it("blocks missing reviewers, invalid transitions, other branches, SuperAdmin and advisers", async () => {
    await expect(service.decideReview("job", admin, { ...identity(), action: "approve", discounts: [] })).rejects.toThrow();
    (prisma.user.findMany as jest.Mock).mockResolvedValueOnce([]);
    await expect(service.submitReview("job", advisor, identity())).rejects.toThrow("no active branch administrator");
    await service.submitReview("job", advisor, identity());
    for (const actor of [{ ...admin, branchId: "other" }, { ...admin, role: ROLES.SUPER_ADMIN }, advisor])
      await expect(service.decideReview("job", actor, { ...identity(), action: "approve", discounts: [] })).rejects.toThrow("administrator of this branch");
    await expect(service.submitReview("job", advisor, identity())).rejects.toThrow("current review status");
    await service.decideReview("job", admin, { ...identity(), action: "approve", discounts: [] });
    expect(revision.reviewStatus).toBe("ESTIMATE_APPROVED");
  });
});
