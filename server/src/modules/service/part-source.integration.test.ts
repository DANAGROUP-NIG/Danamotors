/**
 * Part source records end to end against a real database: a main (Mobis) part with used and
 * local source records, stock received through a vendor receipt, a Mobis quote declined and
 * revised to the cheaper records, the used record issued, and the job card line and bill priced
 * from the issued record. Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from "@prisma/client";
import type { InventoryService as InventoryType } from "../inventory/inventory.service";
import type { ServiceService as ServiceType } from "./service.service";
import type { VendorReceiptService as ReceiptType } from "../vendor-receipt/vendorReceipt.service";
import type { JobCardLineService as LineType } from "../job-card-line/jobCardLine.service";
import type { JobBillingService as BillingType } from "../finance/job-billing.service";
import { estimateContentHash } from "./estimate-signature";

jest.mock("../notification/notification.service", () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    notifyRole: jest.fn(),
    notifyUsers: jest.fn(),
  })),
}));

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(120_000);

describeDb("Part source records (database)", () => {
  let prisma: PrismaClient;
  let inventory: InventoryType;
  let jobs: ServiceType;
  let receipts: ReceiptType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);

  beforeAll(() => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    inventory = new (require("../inventory/inventory.service").InventoryService)();
    jobs = new (require("./service.service").ServiceService)();
    receipts = new (require("../vendor-receipt/vendorReceipt.service").VendorReceiptService)();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("quotes, issues and bills each source as its own part record with its own stock", async () => {
    const { ROLES } = require("../../shared/constants/roles");
    const branch = await prisma.branch.create({ data: { name: `part-source-${run}` } });
    const role = await prisma.role.upsert({ where: { name: ROLES.SERVICE_ADVISOR }, update: {}, create: { name: ROLES.SERVICE_ADVISOR } });
    const user = await prisma.user.create({
      data: { email: `ps.${run}@example.test`, firstName: "Test", lastName: "Advisor", passwordHash: "not-a-login", roleId: role.id, branchId: branch.id },
    });
    const customer = await prisma.customer.create({ data: { firstName: "Test", lastName: "Owner", phoneNumber: `ps${run}`, branchId: branch.id } });
    const vendor = await prisma.customer.create({ data: { firstName: "Ade", lastName: "Spares", companyName: `Ade Spares ${run}`, type: "VENDOR", branchId: branch.id } });
    const vehicle = await prisma.vehicle.create({ data: { vin: `PS${run}`, customModel: "Integration fixture", customerId: customer.id, lastRecordedMileage: 100 } });
    const bay = await prisma.workshopMaster.create({ data: { kind: "BAY", code: `B${run}`, description: "Bay" } });
    const team = await prisma.workshopMaster.create({ data: { kind: "TEAM", code: `T${run}`, description: "Team" } });
    const serviceType = await prisma.workshopMaster.create({ data: { kind: "SERVICE_TYPE", code: `S${run}`, description: "Suspension check" } });
    const model = await prisma.workshopMaster.create({ data: { kind: "MODEL", code: `M${run}`, description: "Model" } });
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { catalogueId: model.id } });
    await prisma.serviceTypeModelSetting.create({ data: { serviceTypeId: serviceType.id, modelId: model.id, serviceCharge: 1000 } });

    // 1. A Mobis shock absorber (category C, 3.33x) with used and local source records.
    const main = await inventory.createPart(
      { partNumber: `54651${run}`, name: "Shock absorber", uom: "EA", unitRate: 20000, priceCategoryCode: "C" },
      user.id,
    );
    expect(main.retailRate).toBe(66600);
    await prisma.inventoryStock.create({ data: { branchId: branch.id, partId: main.id, quantity: 4 } });

    const used = await inventory.createSourceRecord(main.id, { source: "U", dealerRate: 5000 }, user.id);
    expect(used).toMatchObject({ partNumber: `54651${run}`, partCode: `54651${run}-U`, partFlag: "U", sourceOfPartId: main.id, name: "Shock absorber", uom: "EA", priceCategoryCode: "L", retailRate: 7500, warrantyApplicable: false });
    const local = await inventory.createSourceRecord(main.id, { source: "L", dealerRate: 9000, priceCategoryCode: "L" }, user.id);
    await expect(inventory.createSourceRecord(main.id, { source: "U", dealerRate: 1 })).rejects.toThrow("already has a Second-hand / used record");
    await expect(inventory.createSourceRecord(main.id, { source: "O", dealerRate: 1 })).rejects.toThrow("already a Mobis");
    await expect(inventory.createSourceRecord(used.id, { source: "R", dealerRate: 1 })).rejects.toThrow("itself a source record");
    await expect(inventory.updatePart(main.id, { partFlag: "A" })).rejects.toThrow("has source records");
    await expect(inventory.updatePart(used.id, { partFlag: "R" })).rejects.toThrow("is a source record");
    await expect(inventory.updatePart(used.id, { warrantyApplicable: true })).rejects.toThrow("cannot be claimed under warranty");
    await expect(inventory.createAlternatePart({ mainPartId: used.id, partNumber: `54651${run}-ALT`, name: "Alt" })).rejects.toThrow("source record");
    // The database holds the same rules for any other writer.
    const raw = (partNumber: string, data: object) => prisma.sparePart.create({ data: { partNumber, name: "Raw", ...data } });
    await expect(raw(`54651${run}-X1`, { sourceOfPartId: used.id, partFlag: "R" })).rejects.toThrow("cannot have source records of its own");
    await expect(raw(`54651${run}-X2`, { sourceOfPartId: main.id, partFlag: "O" })).rejects.toThrow("different part flag");
    await expect(raw(`54651${run}-X3`, { sourceOfPartId: main.id, partFlag: "R", warrantyApplicable: true })).rejects.toThrow("SparePart_source_record_check");

    // 2. Stock for the source records comes in on a vendor receipt; cost sets the dealer rate, retail follows category L.
    const receipt = await receipts.createReceipt(
      {
        receivingBranchId: branch.id,
        vendorId: vendor.id,
        invoiceNumber: `INV-${run}`,
        invoiceDate: new Date(),
        lines: [
          { partId: used.id, quantity: 3, unitPrice: 6000 },
          { partId: local.id, quantity: 2, unitPrice: 9000 },
        ],
      },
      user.id,
    );
    expect(receipt).toMatchObject({ source: "VENDOR", vendor: `Ade Spares ${run}`, vendorId: vendor.id, totalReceived: 5, totalValue: 36000 });
    expect(receipt.lines.map((l) => [l.part.partNumber, l.sourceLabel, l.unitCost])).toEqual([
      [`54651${run}`, "Local purchase", 9000],
      [`54651${run}`, "Second-hand / used", 6000],
    ]);
    const usedAfter = await prisma.sparePart.findUniqueOrThrow({ where: { id: used.id } });
    expect([usedAfter.unitPrice, usedAfter.retailRate]).toEqual([6000, 9000]);
    const history = await prisma.partRateHistory.findMany({ where: { partId: used.id }, orderBy: { changedAt: "asc" } });
    expect(history.at(-1)).toMatchObject({ oldDealerRate: 5000, newDealerRate: 6000, oldRetailRate: 7500, newRetailRate: 9000 });
    const txns = await prisma.stockTransaction.findMany({ where: { referenceId: receipt.id } });
    expect(txns.map((t) => [t.type, t.quantity]).sort()).toEqual([["RECEIVED", 2], ["RECEIVED", 3]]);
    await expect(
      receipts.createReceipt({ receivingBranchId: branch.id, vendorId: vendor.id, invoiceNumber: `inv-${run}`, invoiceDate: new Date(), lines: [{ partId: used.id, quantity: 1, unitPrice: 1 }] }, user.id),
    ).rejects.toThrow("already received");
    await expect(
      receipts.createReceipt({ receivingBranchId: branch.id, vendorId: customer.id, invoiceNumber: "X", invoiceDate: new Date(), lines: [{ partId: used.id, quantity: 1, unitPrice: 1 }] }, user.id),
    ).rejects.toThrow("Vendor status");

    const sources = await inventory.listPartSources(used.id, branch.id);
    expect(sources.mainPartId).toBe(main.id);
    expect(sources.records.map((r) => [r.partFlag, r.retailRate, r.stock?.quantity])).toEqual([
      ["O", 66600, 4],
      ["L", 13500, 2],
      ["U", 9000, 3],
    ]);
    expect((await inventory.getReplacementOptions(main.id, branch.id)).map((p) => p.id)).toEqual([]);

    // 3. All-Mobis quote, declined; the revision fits one used and one local shock instead.
    const job = await jobs.createJobCard({
      customerId: customer.id,
      vehicleId: vehicle.id,
      branchName: branch.name,
      serviceTypeId: serviceType.id,
      bayId: bay.id,
      teamId: team.id,
      promisedAt: new Date(Date.now() + 172800000).toISOString(),
      description: "Knocking from the rear",
      serviceAdvisorId: user.id,
      mileage: 150,
      complaints: [{ description: "Knocking from the rear" }],
      createdById: user.id,
    });
    const service = { type: "SERVICE" as const, referenceId: serviceType.id, quantity: 1 };
    const part = (referenceId: string, quantity = 1) => ({ type: "PART" as const, referenceId, quantity });
    await expect(jobs.addEstimate(job.id, { description: "Quote", lines: [service, part(main.id), part(main.id)] })).rejects.toThrow("only once per estimate");

    const mobis = await jobs.addEstimate(job.id, { description: "Quote", lines: [service, part(main.id, 2)] });
    // Rates, amounts and quantities are Decimal columns: compare them as numbers.
    const mobisPart = mobis.lines.find((l) => l.type === "PART")!;
    expect(mobisPart).toMatchObject({ referenceId: main.id, partSource: "O" });
    expect([Number(mobisPart.rate), Number(mobisPart.amount)]).toEqual([66600, 133200]);
    // Branch review and the customer's signature are their own workflows (job-estimate tests): mark the
    // revision branch-approved, then record the customer's decision against the content they were shown.
    const decide = async (id: string, decision: { approved: boolean; comments?: string }) => {
      const shown = await prisma.estimate.update({ where: { id }, data: { reviewStatus: "ESTIMATE_APPROVED" }, include: { lines: true } });
      return jobs.addApproval(id, {
        customerId: customer.id,
        ...decision,
        expectedVersion: shown.version,
        expectedHash: estimateContentHash(shown),
        overrideReason: "Paper approval on file",
      }, user.id, { deviceOrIp: "test", allowOverride: true });
    };
    await decide(mobis.id, { approved: false, comments: "Too dear: quote other sources" });

    const revised = await jobs.addEstimate(job.id, { description: "Revised quote", lines: [service, part(used.id), part(local.id)] }, user.id, mobis.id);
    const partLines = revised.lines.filter((l) => l.type === "PART");
    expect(partLines.map((l) => [l.referenceId, l.partSource, Number(l.rate)])).toEqual([
      [used.id, "U", 9000],
      [local.id, "L", 13500],
    ]);
    await decide(revised.id, { approved: true });
    // The parts request to the branch store is a notification workflow of its own: mark it sent.
    await prisma.jobCard.update({ where: { id: job.id }, data: { partsRequestedAt: new Date() } });

    // 4. Issue the used record: its stock drops, the Mobis part's does not; the Mobis part is not approved.
    const issue = (sparePartId: string, quantity = 1) =>
      inventory.createPartIssuance({ branchId: branch.id, sparePartId, jobCardId: job.id, issuedById: user.id, quantity });
    await expect(issue(main.id)).rejects.toThrow("Not in approved scope");
    const issued = await issue(used.id);
    expect(issued).toMatchObject({ sparePartId: used.id, partSource: "U" });
    await expect(issue(used.id)).rejects.toThrow("Quantity / hours exceed approval");
    const stockOf = async (partId: string) =>
      Number((await prisma.inventoryStock.findUniqueOrThrow({ where: { branchId_partId: { branchId: branch.id, partId } } })).quantity);
    expect(await stockOf(used.id)).toBe(2);
    expect(await stockOf(main.id)).toBe(4);

    // 5. The job card line and the bill charge the used record's own retail rate.
    const lines: LineType = new (require("../job-card-line/jobCardLine.service").JobCardLineService)();
    const { lines: cardLines } = await lines.list(job.id);
    expect(cardLines.filter((l) => l.kind === "PART").map((l) => [l.sparePartId, l.partSource, Number(l.rate)])).toEqual([[used.id, "U", 9000]]);
    const billing: BillingType = new (require("../finance/job-billing.service").JobBillingService)();
    const card = await billing["loadJobCard"](job.id);
    const priced = billing["pricedScope"](card);
    expect(priced.lines.filter((l) => l.type === "PART").map((l) => [l.referenceId, "partSource" in l ? l.partSource : null, l.rate, l.amount])).toEqual([
      [used.id, "U", 9000, 9000],
    ]);
  });

  it("keeps the real part number on every source record and looks a bare number up as the main part", async () => {
    const { findPartIdByNumber } = require("../inventory/partNumber");
    const number = `28113${run}`;
    const main = await inventory.createPart({ partNumber: number, name: "Air filter", uom: "EA", unitRate: 3000, priceCategoryCode: "C" });
    const local = await inventory.createSourceRecord(main.id, { source: "L", dealerRate: 1500 });
    const used = await inventory.createSourceRecord(main.id, { source: "U", dealerRate: 500 });

    // Three records, one number, one source each.
    const records = await prisma.sparePart.findMany({ where: { partNumber: number }, orderBy: { partFlag: "asc" } });
    expect(records.map((r) => [r.partNumber, r.partFlag, r.partCode])).toEqual([
      [number, "L", `${number}-L`],
      [number, "O", main.partCode],
      [number, "U", `${number}-U`],
    ]);

    // The database refuses a real duplicate: the same number and source twice, or a second main part.
    await expect(prisma.sparePart.create({ data: { partNumber: number, name: "Dup", partFlag: "L", sourceOfPartId: main.id } })).rejects.toThrow();
    await expect(prisma.sparePart.create({ data: { partNumber: number, name: "Dup", partFlag: "A" } })).rejects.toThrow();
    await expect(inventory.createPart({ partNumber: number, name: "Dup", uom: "EA", unitRate: 1, partFlag: "A" })).rejects.toThrow();

    // A bare (typed or scanned) number is the main part, whatever the case; a source picks its record.
    expect(await findPartIdByNumber(prisma, number)).toBe(main.id);
    expect(await findPartIdByNumber(prisma, ` ${number.toLowerCase()} `)).toBe(main.id);
    expect(await findPartIdByNumber(prisma, number, "L")).toBe(local.id);
    expect(await findPartIdByNumber(prisma, number, "U")).toBe(used.id);
    expect(await findPartIdByNumber(prisma, number, "R")).toBeNull();

    const query = await inventory.partQuery(number);
    if (query.source !== "PART_MASTER") throw new Error("expected the main part");
    expect(query.part.id).toBe(main.id);
    expect(query.sourceRecords.map((r) => [r.partFlag, r.isMain, r.partNumber])).toEqual([
      ["O", true, number],
      ["L", false, number],
      ["U", false, number],
    ]);
    const localQuery = await inventory.partQuery(number, null, "L");
    if (localQuery.source !== "PART_MASTER") throw new Error("expected the local record");
    expect(localQuery.part).toMatchObject({ id: local.id, partFlag: "L" });
    await expect(inventory.partQuery(number, null, "R")).rejects.toThrow(`Part ${number} has no`);

    // A source record cannot take a number of its own; renaming the main part renames its sources.
    await expect(inventory.updatePart(local.id, { partNumber: `${number}-L` })).rejects.toThrow();
    const renamed = `28114${run}`;
    await inventory.updatePart(main.id, { partNumber: renamed });
    const after = await prisma.sparePart.findMany({ where: { id: { in: [main.id, local.id, used.id] } } });
    expect(after.map((r) => r.partNumber)).toEqual([renamed, renamed, renamed]);
  });

  it("the migration gives suffixed source records their main part's number and leaves the rest", async () => {
    const fs = require("fs") as typeof import("fs");
    const path = require("path") as typeof import("path");
    const sql = fs.readFileSync(
      path.join(__dirname, "../../../prisma/migrations/20261215120000_part_source_real_numbers/migration.sql"),
      "utf8",
    );
    const rewrite = sql.match(/UPDATE "SparePart"[\s\S]*?;/)?.[0];
    expect(rewrite).toBeTruthy();

    const number = `54660${run}`;
    const main = await prisma.sparePart.create({ data: { partNumber: number, partCode: `M${number}`, name: "Strut", partFlag: "O" } });
    // Records as the old screen made them: the main number with "-<source>" on the end, and one
    // whose number does not follow that pattern (left alone, and listed by the migration).
    const suffixed = await prisma.sparePart.create({
      data: { partNumber: `${number}-L`, partCode: `${number}-L`, name: "Strut", partFlag: "L", sourceOfPartId: main.id },
    });
    const odd = await prisma.sparePart.create({
      data: { partNumber: `${number}X-U`, partCode: `${number}-U`, name: "Strut", partFlag: "U", sourceOfPartId: main.id },
    });

    await prisma.$executeRawUnsafe(rewrite!);
    await prisma.$executeRawUnsafe(rewrite!); // running it again changes nothing

    const [s, o] = await Promise.all([
      prisma.sparePart.findUniqueOrThrow({ where: { id: suffixed.id } }),
      prisma.sparePart.findUniqueOrThrow({ where: { id: odd.id } }),
    ]);
    expect([s.partNumber, s.partCode]).toEqual([number, `${number}-L`]);
    expect(o.partNumber).toBe(`${number}X-U`);
  });
});
