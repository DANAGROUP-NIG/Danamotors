/**
 * Every notification of a branch transfer reaches the people who have to act on it, and nobody else.
 * Skipped unless TEST_DATABASE_URL is set (see stockTransfer.integration.test.ts).
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_test npx jest transferNotifications
 */
import type { PrismaClient } from "@prisma/client";
import type { StockTransferService as ServiceType } from "./stockTransfer.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("Branch transfer notifications (database)", () => {
  let prisma: PrismaClient;
  let service: ServiceType;

  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  let cpd: { id: string };
  let branch: { id: string };
  let part: { id: string };
  /** Raises the indent at the requesting branch. */
  let requester: { id: string };
  /** Holds transfer:receive at the requesting branch. */
  let receiver: { id: string };
  /** Holds transfer:approve and transfer:dispatch at CPD. */
  let cpdDispatcher: { id: string };
  /** Store staff at CPD and at the requesting branch (low-stock audience). */
  let cpdStore: { id: string };
  let branchStore: { id: string };
  /** General store manager: approves across branches and approves shortages. */
  let gsm: { id: string };
  /** A CPD user with no transfer permission. */
  let outsider: { id: string };

  /**
   * Notification types a user got since a moment, about this run's branches only: other test files run at the
   * same time, and a general store manager hears of every branch.
   */
  const got = async (user: { id: string }, since: Date) =>
    (
      await prisma.notification.findMany({
        where: {
          userId: user.id,
          createdAt: { gte: since },
          OR: [
            { branchId: { in: [cpd.id, branch.id] } },
            { message: { contains: `notify ${run}` } },
            ...documents.map((id) => ({ link: { contains: id } })),
          ],
        },
        select: { type: true },
      })
    )
      .map((n) => n.type)
      .sort();

  const setStock = (partId: string, quantity: number, minimumStock = 0) =>
    prisma.inventoryStock.upsert({
      where: { branchId_partId: { branchId: cpd.id, partId } },
      update: { quantity, reservedQuantity: 0, minimumStock },
      create: { branchId: cpd.id, partId, quantity, minimumStock },
    });

  /** Indents and STNs of this run: some notifications carry neither a branch nor a branch name. */
  const documents: string[] = [];
  const newIndent = async (stockQuantity: number) => {
    const indent = await service.createIndent(
      { requestingBranchId: branch.id, sourceBranchId: cpd.id, authorisedBy: "SM", lines: [{ partId: part.id, stockQuantity }] },
      requester.id,
    );
    documents.push(indent.id);
    return indent;
  };

  /** Waits a moment so "since" separates one step's notifications from the last. */
  const mark = async () => {
    await new Promise((r) => setTimeout(r, 5));
    return new Date();
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    const { StockTransferService } = require("./stockTransfer.service");
    service = new StockTransferService();

    const role = (name: string) => prisma.role.upsert({ where: { name }, update: {}, create: { name } });
    const grant = async (roleId: string, names: string[]) => {
      for (const name of names) {
        const permission = await prisma.permission.upsert({ where: { name }, update: {}, create: { name } });
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId, permissionId: permission.id } },
          update: {},
          create: { roleId, permissionId: permission.id },
        });
      }
    };
    // Seeded general store manager grants (as in stockTransfer.integration.test.ts).
    const gsmRole = await role("GeneralStoreManager");
    await grant(gsmRole.id, [
      "stock:discrepancy:approve",
      "inventory:cross-branch",
      "transfer:read",
      "transfer:create",
      "transfer:approve",
      "transfer:dispatch",
      "transfer:receive",
    ]);
    const storeRole = await role("StoreOfficer");
    // Roles of this run only, so their grants cannot leak into other tests.
    const requesterRole = await role(`Requester ${run}`);
    await grant(requesterRole.id, ["transfer:read", "transfer:create"]);
    const receiverRole = await role(`Receiver ${run}`);
    await grant(receiverRole.id, ["transfer:read", "transfer:receive"]);
    const dispatcherRole = await role(`Dispatcher ${run}`);
    await grant(dispatcherRole.id, ["transfer:read", "transfer:approve", "transfer:dispatch"]);
    const outsiderRole = await role(`Outsider ${run}`);
    await grant(outsiderRole.id, ["jobcard:read"]);

    cpd = await prisma.branch.create({ data: { name: `CPD notify ${run}` } });
    branch = await prisma.branch.create({ data: { name: `Kia Plaza notify ${run}` } });
    const user = (label: string, roleId: string, branchId: string | null) =>
      prisma.user.create({
        data: { email: `${label}.notify.${run}@test.local`, passwordHash: "x", firstName: label, lastName: "Test", roleId, branchId },
      });
    requester = await user("requester", requesterRole.id, branch.id);
    receiver = await user("receiver", receiverRole.id, branch.id);
    cpdDispatcher = await user("dispatcher", dispatcherRole.id, cpd.id);
    cpdStore = await user("cpdstore", storeRole.id, cpd.id);
    branchStore = await user("branchstore", storeRole.id, branch.id);
    gsm = await user("gsm", gsmRole.id, null);
    outsider = await user("outsider", outsiderRole.id, cpd.id);

    part = await prisma.sparePart.create({ data: { partNumber: `2630035505-N${run}`, name: "FILTER ASSY-ENGINE OIL", unitPrice: 9056.34 } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("tells each step's audience: submit, approve, dispatch (with low stock), receive, close back order", async () => {
    await setStock(part.id, 5, 4);

    // Submit: whoever approves at CPD, and general store managers.
    let since = await mark();
    const indent = await newIndent(8);
    expect(await got(cpdDispatcher, since)).toEqual(["INDENT_SUBMITTED"]);
    expect(await got(gsm, since)).toEqual(["INDENT_SUBMITTED"]);
    expect(await got(requester, since)).toEqual([]);
    expect(await got(outsider, since)).toEqual([]);

    // Approve with 5 of 8 in stock: the requesting side hears it was approved, CPD's dispatcher that the
    // picking list is ready, and the general store manager that 3 are missing.
    since = await mark();
    await service.approveIndent(indent.id, cpdDispatcher.id);
    expect(await got(requester, since)).toEqual(["INDENT_APPROVED"]);
    expect(await got(receiver, since)).toEqual(["INDENT_APPROVED"]);
    expect(await got(cpdDispatcher, since)).toEqual(["PICKING_LIST_READY"]);
    expect(await got(gsm, since)).toEqual(["INDENT_MISSING_PARTS"]);
    expect(await got(outsider, since)).toEqual([]);

    // Dispatch takes CPD from 5 to 0, below its minimum of 4: the requesting side is told stock is on its way,
    // and only store staff at CPD (and general store managers) get the low-stock alert.
    since = await mark();
    const dispatched = await service.dispatchIndent(indent.id, cpdDispatcher.id);
    expect(await got(requester, since)).toEqual(["STN_DISPATCHED"]);
    expect(await got(receiver, since)).toEqual(["STN_DISPATCHED"]);
    expect(await got(cpdStore, since)).toEqual(["LOW_STOCK"]);
    expect(await got(gsm, since)).toEqual(["LOW_STOCK"]);
    // The branch's store officer receives transfers, so hears of the STN, but CPD's low stock is not theirs.
    expect(await got(branchStore, since)).not.toContain("LOW_STOCK");
    expect(await got(cpdDispatcher, since)).toEqual([]);
    expect(await got(outsider, since)).toEqual([]);

    // Receive 4 good and 1 damaged: CPD hears the transfer was received; the shortage waits for approval.
    since = await mark();
    const stnLineId = dispatched.stns[0].lines[0].id;
    await service.receiveIndent(indent.id, receiver.id, { lines: [{ stnLineId, receivedQuantity: 4, damagedQuantity: 1 }] });
    expect(await got(cpdDispatcher, since)).toEqual(["TRANSFER_RECEIVED"]);
    expect(await got(gsm, since)).toEqual(["STOCK_DISCREPANCY_PENDING", "TRANSFER_RECEIVED"]);
    expect(await got(requester, since)).toEqual([]);
    expect(await got(outsider, since)).toEqual([]);

    // CPD closes the back order of 3: the requesting side is told it will not come.
    since = await mark();
    await service.closeBackOrder(indent.id, cpdDispatcher.id, "Not available at Mobis");
    expect(await got(requester, since)).toEqual(["INDENT_CANCELLED"]);
    expect(await got(receiver, since)).toEqual(["INDENT_CANCELLED"]);
    expect(await got(outsider, since)).toEqual([]);
  });

  it("tells the requesting side when an indent is rejected, and CPD when a submitted indent is cancelled", async () => {
    await setStock(part.id, 10);

    const rejected = await newIndent(1);
    let since = await mark();
    await service.rejectIndent(rejected.id, cpdDispatcher.id, "Raise it next week");
    expect(await got(requester, since)).toEqual(["INDENT_REJECTED"]);
    expect(await got(receiver, since)).toEqual(["INDENT_REJECTED"]);
    expect(await got(outsider, since)).toEqual([]);

    const cancelled = await newIndent(1);
    since = await mark();
    await service.cancelIndent(cancelled.id, requester.id, "Raised twice");
    expect(await got(requester, since)).toEqual(["INDENT_CANCELLED"]);
    expect(await got(cpdDispatcher, since)).toEqual(["INDENT_CANCELLED"]);
    expect(await got(outsider, since)).toEqual([]);
  });

  it("tells the requesting side when an STN is changed or cancelled", async () => {
    await setStock(part.id, 10);
    const indent = await newIndent(3);
    await service.approveIndent(indent.id, cpdDispatcher.id);
    const dispatched = await service.dispatchIndent(indent.id, cpdDispatcher.id);
    const stn = dispatched.stns[0];

    let since = await mark();
    await service.editStn(stn.id, cpdDispatcher.id, { reason: "One damaged in the store", lines: [{ stnLineId: stn.lines[0].id, quantity: 2 }] });
    expect(await got(requester, since)).toEqual(["STN_EDITED"]);
    expect(await got(receiver, since)).toEqual(["STN_EDITED"]);
    expect(await got(outsider, since)).toEqual([]);

    since = await mark();
    await service.cancelStn(stn.id, cpdDispatcher.id, "Truck not available");
    expect(await got(requester, since)).toEqual(["STN_CANCELLED"]);
    expect(await got(receiver, since)).toEqual(["STN_CANCELLED"]);
    expect(await got(outsider, since)).toEqual([]);
  });
});
