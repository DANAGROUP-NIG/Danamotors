/**
 * Stock received through a Mobis MIT becomes issuable at that branch (end to end, real database).
 *
 * The store finds a part at 0 while issuing to a job, brings it in on a Mobis MIT, and issues it once the MRN is
 * posted. Importing the MIT alone adds nothing (goods in transit); only the MRN's received units are added, and
 * damaged or short units never become available.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated localhost database.
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_test npx jest mitToIssue.integration
 */
import type { PrismaClient } from "@prisma/client";
import type { MobisPurchaseService } from "./mobisPurchase.service";
import type { RequisitionService } from "../requisition/requisition.service";
import type { RequisitionActor } from "../requisition/requisition.logic";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("MIT receipt feeds part issuing (database)", () => {
  let db: PrismaClient;
  let mobis: MobisPurchaseService;
  let requisitions: RequisitionService;
  let listOptions: typeof import("../requisition/requisition-part-options.service").listRequisitionPartOptions;
  let actor: RequisitionActor;
  let branchId: string;
  let customerId: string;
  let part: { id: string; partNumber: string };
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);

  beforeAll(async () => {
    if (!TEST_DB || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(TEST_DB).hostname))
      throw new Error("MIT-to-issue tests require a disposable localhost database");
    process.env.DATABASE_URL = TEST_DB;
    db = require("../../prisma/client").default;
    mobis = new (require("./mobisPurchase.service").MobisPurchaseService)();
    requisitions = new (require("../requisition/requisition.service").RequisitionService)();
    listOptions = require("../requisition/requisition-part-options.service").listRequisitionPartOptions;
    // The MIT takes Finance's conversion rate; stubbed so parallel suites don't race on it.
    jest
      .spyOn(require("../finance/mobis-pricing.service"), "getMobisPricing")
      .mockResolvedValue({ conversionRate: 2700, dealerFactor: 0.616, updatedAt: null });

    branchId = (await db.branch.create({ data: { name: `MIT issue ${run}` } })).id;
    const role = await db.role.create({ data: { name: `MitIssueFixture${run}` } });
    const user = await db.user.create({
      data: {
        firstName: "Store",
        lastName: "Manager",
        email: `mit-issue-${run}@example.test`,
        passwordHash: "test-fixture-not-a-login-hash",
        roleId: role.id,
        branchId,
      },
    });
    actor = { userId: user.id, branchId, allBranches: false, goodwill: false };
    customerId = (await db.customer.create({ data: { firstName: "MIT", lastName: "Issue", branchId } })).id;
    part = await db.sparePart.create({
      data: {
        partCode: `MITISS${run}`,
        partNumber: `MITISS${run}`,
        name: "FILTER ASSY-OIL",
        unitPrice: 5000,
        retailRate: 5000,
        partFlag: "O",
      },
    });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  /** An open job whose approved estimate covers `quantity` of the part, as the store sees it at the counter. */
  async function job(quantity: number) {
    const card = await db.jobCard.create({
      data: {
        branchId,
        customerId,
        jobNumber: `MITISS-${run}-${Math.floor(Math.random() * 1e6)}`,
        description: "MIT to issue test job",
        status: "OPEN",
        partsRequestedAt: new Date(),
      },
    });
    await db.estimate.create({
      data: {
        branchId,
        jobCardId: card.id,
        customerId,
        description: "Approved scope",
        amount: 5000 * quantity,
        status: "Approved",
        lines: {
          create: [
            { type: "PART", referenceId: part.id, description: "FILTER ASSY-OIL", quantity, rate: 5000, amount: 5000 * quantity },
          ],
        },
        approvals: {
          create: { customerId, approved: true, status: "Approved", signatureRequired: false, overrideReason: "Synthetic test approval" },
        },
      },
    });
    return card;
  }

  const issue = (jobCardId: string, quantity: number) =>
    requisitions.create(
      {
        branchId,
        jobCardId,
        chargeType: "CUSTOMER",
        lines: [{ sparePartId: part.id, quantityRequired: quantity, quantityIssued: quantity }],
      },
      actor,
    );

  const onHand = async () =>
    (await db.inventoryStock.findUnique({ where: { branchId_partId: { branchId, partId: part.id } } }))?.quantity ?? 0;

  /** What the issue screen shows as available for this part at the branch. */
  const shownAvailable = async () => {
    const result = await listOptions({ partId: part.id, branchId, page: 1, limit: 25 } as never, actor);
    return result.options.find((o) => o.id === part.id)?.available;
  };

  const invoice = (suffix: string, quantity: number) => ({
    destinationBranchId: branchId,
    invoiceNumber: `MITISS${run}${suffix}`,
    receivedMode: "SEA" as const,
    sourceFileName: `MITISS${run}${suffix}.xls`,
    lines: [
      {
        orderNumber: `ORD${run}`,
        lineNumber: "0001",
        partNumber: part.partNumber,
        partName: "FILTER ASSY-OIL",
        quantity,
        unitPrice: 2.5,
        amount: 2.5 * quantity,
        caseNumber: `CASE${run}`,
      },
    ],
  });

  it("refuses to issue a part with 0 available, and the issue screen shows 0", async () => {
    expect(await onHand()).toBe(0);
    expect(await shownAvailable()).toBe(0);
    const card = await job(4);
    await expect(issue(card.id, 4)).rejects.toThrow("Insufficient available stock at this branch");
    expect(await db.partIssuance.count({ where: { jobCardId: card.id } })).toBe(0);
  });

  it("adds nothing while the MIT is only in transit; the MRN adds the received units and the part can be issued", async () => {
    const card = await job(4);

    const mit = await mobis.importMit(invoice("A", 6), actor.userId);
    expect(mit.status).toBe("IN_TRANSIT");
    // Imported, not received: still nothing to issue.
    expect(await onHand()).toBe(0);
    expect(await shownAvailable()).toBe(0);
    await expect(issue(card.id, 4)).rejects.toThrow("Insufficient available stock at this branch");

    const received = await mobis.createMrn(mit.id, actor.userId, {
      lines: [{ mitLineId: mit.lines[0].id, receivedQuantity: 6 }],
    });
    expect(received.status).toBe("RECEIVED");
    expect(received.mrns[0]).toMatchObject({ totalReceived: 6, totalDamaged: 0, totalShort: 0 });

    // Branch stock went up by exactly what was received, with a RECEIVED movement against the MRN.
    expect(await onHand()).toBe(6);
    expect(await shownAvailable()).toBe(6);
    const movements = await db.stockTransaction.findMany({ where: { referenceId: received.mrns[0].id } });
    expect(movements.map((m) => [m.type, m.quantity, m.branchId])).toEqual([["RECEIVED", 6, branchId]]);

    // The same issue that was refused now goes through and takes the stock down.
    const document = await issue(card.id, 4);
    expect(document.lines[0].partIssuanceId).not.toBeNull();
    expect(await onHand()).toBe(2);
    expect(await shownAvailable()).toBe(2);

    // Only what is left can be issued.
    const next = await job(3);
    await expect(issue(next.id, 3)).rejects.toThrow("Insufficient available stock at this branch");
    await issue(next.id, 2);
    expect(await onHand()).toBe(0);
    expect(await shownAvailable()).toBe(0);
  });

  it("never makes damaged or short units available", async () => {
    const before = await onHand();
    const mit = await mobis.importMit(invoice("B", 5), actor.userId);
    const received = await mobis.createMrn(mit.id, actor.userId, {
      lines: [{ mitLineId: mit.lines[0].id, receivedQuantity: 2, damagedQuantity: 1 }],
    });
    expect(received.mrns[0]).toMatchObject({ totalReceived: 2, totalDamaged: 1, totalShort: 2 });
    expect(await onHand()).toBe(before + 2);
    expect(await shownAvailable()).toBe(before + 2);
  });

  it("puts the stock only at the MIT's receiving branch", async () => {
    const other = await db.branch.create({ data: { name: `MIT issue other ${run}` } });
    const otherStock = await db.inventoryStock.findUnique({
      where: { branchId_partId: { branchId: other.id, partId: part.id } },
    });
    expect(otherStock).toBeNull();
  });
});
