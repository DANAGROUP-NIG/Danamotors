/**
 * A count done on the handheld, end to end on the web (real database): annual batch freezes stock ->
 * count sheet sent to the station -> docked handheld counts it -> station returns the counts -> the store
 * reviews and posts them -> the count is completed (freeze lifted) -> S/E confirmation adjusts branch stock,
 * bins can be updated and the reports show the shortage and excess.
 *
 * Covers what the handheld really sends: the same part in two bins, damaged units, a part found that was
 * not on the sheet, a part number not in Part Master, a part never reached, and a part counted exactly.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated localhost database.
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_test npx jest handheld.count
 */
import type { PrismaClient } from "@prisma/client";
import type { HandheldService } from "./handheld.service";
import type { AuthedStation, HandheldStationService } from "./handheld.station.service";
import type { StockTakeService } from "../stock-take/stockTake.service";
import type { InventoryService } from "../inventory/inventory.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(90_000);

describeDb("Stock count on the handheld, through to branch stock (database)", () => {
  let prisma: PrismaClient;
  let handheld: HandheldService;
  let stations: HandheldStationService;
  let stockTake: StockTakeService;
  let inventory: InventoryService;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  let branch: { id: string };
  let manager: { id: string };
  let checker: { id: string };
  let station: AuthedStation;
  let device: string;
  let takeId: string;
  let sheetId: string;
  let jobId: string;
  const parts: Record<"filter" | "pad" | "bulb" | "wiper" | "mat", { id: string; partNumber: string }> = {} as never;
  const unknownNumber = `NOTINPM${run}`;

  const stockOf = async (key: keyof typeof parts) =>
    (await prisma.inventoryStock.findUnique({ where: { branchId_partId: { branchId: branch.id, partId: parts[key].id } } }))?.quantity ?? null;

  beforeAll(async () => {
    if (!TEST_DB || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(TEST_DB).hostname))
      throw new Error("Handheld count tests require a disposable localhost database");
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    handheld = new (require("./handheld.service").HandheldService)();
    stations = new (require("./handheld.station.service").HandheldStationService)();
    stockTake = new (require("../stock-take/stockTake.service").StockTakeService)();
    inventory = new (require("../inventory/inventory.service").InventoryService)();

    const role = await prisma.role.upsert({ where: { name: "StoreOfficer" }, update: {}, create: { name: "StoreOfficer" } });
    branch = await prisma.branch.create({ data: { name: `HH Count ${run}` } });
    const user = (label: string) =>
      prisma.user.create({
        data: { email: `${label}.hhc${run}@test.local`, passwordHash: "x", firstName: label, lastName: "Test", roleId: role.id, branchId: branch.id },
      });
    manager = await user("manager");
    checker = await user("checker");

    const part = (key: keyof typeof parts, name: string, unitPrice: number) =>
      prisma.sparePart.create({ data: { partNumber: `${key.toUpperCase()}${run}`, name, unitPrice, retailRate: unitPrice } }).then((p) => (parts[key] = p));
    await part("filter", "FILTER ASSY-OIL", 2500);
    await part("pad", "PAD KIT-FRONT DISC BRAKE", 30000);
    await part("bulb", "BULB-HEAD LAMP", 1500);
    await part("wiper", "BLADE ASSY-WIPER", 4000);
    // In Part Master with no stock at this branch: found on a shelf during the count (legacy NewPart).
    await part("mat", "MAT-FLOOR", 9000);
    await prisma.inventoryStock.createMany({
      data: [
        { branchId: branch.id, partId: parts.filter.id, quantity: 20, rackLocation: "N-1A1" },
        { branchId: branch.id, partId: parts.pad.id, quantity: 10, rackLocation: "N-1B1" },
        { branchId: branch.id, partId: parts.bulb.id, quantity: 5, rackLocation: "N-1C1" },
        { branchId: branch.id, partId: parts.wiper.id, quantity: 8, rackLocation: "N-1D1" },
      ],
    });

    const created = await stations.createStation({ branchId: branch.id, name: `hhc-pc-${run}`.slice(0, 30) }, manager.id);
    station = await stations.authenticate(`Station ${created.key}`);
    device = (await stations.heartbeat(station, { linkVersion: "2026.12.01", docked: { appVersion: "1.4", appStatus: "OK", files: [] } })).device!.id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("opens an annual count of every part at the branch and freezes their stock", async () => {
    const { stockTake: take } = await stockTake.createStockTake({ branchId: branch.id, type: "ANNUAL", selection: {} }, manager.id);
    takeId = take.id;
    expect(take.summary).toMatchObject({ lines: 4, counted: 0, uncounted: 4 });
    await expect(
      inventory.adjustStock({ branchId: branch.id, partId: parts.filter.id, quantity: 1, type: "ADJUSTMENT", recordedById: manager.id }),
    ).rejects.toThrow(/under annual stock taking/);
  });

  it("sends the count sheet to the docked handheld with every part and its bin", async () => {
    const sheet = await stockTake.createSheet(takeId, { checkerId: manager.id }, manager.id);
    sheetId = sheet.id;
    expect(sheet.lineCount).toBe(4);
    const job = await handheld.createDocument({ type: "COUNT_SHEET", sourceId: sheet.id, checkerId: checker.id }, manager.id);
    jobId = job.id;
    expect(job).toMatchObject({ status: "QUEUED", lineCount: 4 });

    const { jobs } = await stations.claim(station, device);
    const payload = jobs.find((j) => j.id === job.id)!;
    expect(payload.sheet!.sheetNumber).toBe(sheet.sheetNumber);
    const lines = payload.sheet!.lines as { partNumber: string; binLocation: string | null }[];
    expect(lines.map((l) => [l.partNumber, l.binLocation]).sort()).toEqual(
      [
        [parts.bulb.partNumber, "N-1C1"],
        [parts.filter.partNumber, "N-1A1"],
        [parts.pad.partNumber, "N-1B1"],
        [parts.wiper.partNumber, "N-1D1"],
      ].sort(),
    );
    await stations.confirm(station, job.id, device);
    expect((await handheld.getDocument(job.id)).status).toBe("SENT");
  });

  it("takes back what the handheld counted and shows it for review before anything is posted", async () => {
    const hb = await stations.heartbeat(station, { docked: { deviceId: device, files: [{ kind: "SHEET", id: sheetId, started: true, finished: true }] } });
    expect(hb.files[0].action).toBe("COLLECT");
    const entries = [
      // Filter found in its own bin and in a second bin, one of them damaged: 15 + 3 good, 1 damaged.
      { partNumber: parts.filter.partNumber, binLocation: "N-1A1", quantity: 15, countedAt: "2026-12-01T08:10:00.000Z" },
      { partNumber: parts.filter.partNumber, binLocation: "n-2a2", quantity: 3, damagedQuantity: 1, countedAt: "2026-12-01T08:20:00.000Z" },
      // Pad: more on the shelf than the system knows.
      { partNumber: parts.pad.partNumber.toLowerCase(), binLocation: "N-1B1", quantity: 14, countedAt: "2026-12-01T08:30:00.000Z" },
      // Wiper: exactly right.
      { partNumber: parts.wiper.partNumber, binLocation: "N-1D1", quantity: 8, countedAt: "2026-12-01T08:40:00.000Z" },
      // Mat: in Part Master, not on the sheet, found on a shelf.
      { partNumber: parts.mat.partNumber, binLocation: "N-1E1", quantity: 2, countedAt: "2026-12-01T08:50:00.000Z" },
      // A label the handheld read that is not in Part Master at all.
      { partNumber: unknownNumber, binLocation: "N-1E1", quantity: 1, countedAt: "2026-12-01T08:55:00.000Z" },
      // Bulb: never reached.
    ];
    expect(await stations.submitResult(station, { deviceId: device, kind: "SHEET", id: sheetId, result: { entries } })).toMatchObject({
      status: "RECEIVED",
      clear: true,
      jobId,
    });

    const received = await handheld.getDocument(jobId);
    expect(received.status).toBe("RECEIVED");
    const review = received.review as {
      entries: { partNumber: string; onSheet: boolean }[];
      notCounted: { partNumber: string }[];
      totals: { entries: number; quantity: number; damaged: number; notCounted: number };
    };
    expect(review.notCounted.map((l) => l.partNumber)).toEqual([parts.bulb.partNumber]);
    expect(review.totals).toMatchObject({ entries: 6, quantity: 43, damaged: 1, notCounted: 1 });
    expect(review.entries.filter((e) => !e.onSheet).map((e) => e.partNumber).sort()).toEqual([parts.mat.partNumber, unknownNumber].sort());

    // Nothing on the count until the store posts it.
    const lines = await prisma.stockTakeLine.findMany({ where: { stockTakeId: takeId, countedQuantity: { not: null } } });
    expect(lines).toHaveLength(0);
  });

  it("posts the counts onto the count: bins merged, damaged kept, new and unknown parts added, the unreached part as none on hand", async () => {
    await expect(handheld.post(jobId, {}, manager.id)).rejects.toThrow(/not counted/);
    await handheld.post(jobId, { uncounted: "ZERO" }, manager.id);
    // UPLOADED is the handheld job's posted state.
    expect((await handheld.getDocument(jobId)).status).toBe("UPLOADED");
    await expect(handheld.post(jobId, { uncounted: "ZERO" }, manager.id)).rejects.toThrow();

    const lines = await prisma.stockTakeLine.findMany({ where: { stockTakeId: takeId } });
    const byNumber = Object.fromEntries(lines.map((l) => [l.partNumber, l]));
    expect(byNumber[parts.filter.partNumber]).toMatchObject({ countedQuantity: 18, damagedQuantity: 1, countedBins: "N-1A1/N-2A2", systemStock: 20 });
    expect(byNumber[parts.pad.partNumber]).toMatchObject({ countedQuantity: 14, damagedQuantity: 0 });
    expect(byNumber[parts.wiper.partNumber]).toMatchObject({ countedQuantity: 8 });
    expect(byNumber[parts.bulb.partNumber]).toMatchObject({ countedQuantity: 0 });
    expect(byNumber[parts.mat.partNumber]).toMatchObject({ countedQuantity: 2, systemStock: 0, addedDuringCount: true, partId: parts.mat.id });
    expect(byNumber[unknownNumber]).toMatchObject({ countedQuantity: 1, partId: null, addedDuringCount: true });

    // The counted-at times are the handheld's, kept per bin.
    const filterCounts = await prisma.stockTakeCount.findMany({ where: { lineId: byNumber[parts.filter.partNumber].id }, orderBy: { countedAt: "asc" } });
    expect(filterCounts.map((c) => [c.binLocation, c.quantity, c.damagedQuantity, c.countedAt.toISOString()])).toEqual([
      ["N-1A1", 15, 0, "2026-12-01T08:10:00.000Z"],
      ["N-2A2", 3, 1, "2026-12-01T08:20:00.000Z"],
    ]);
    expect((await prisma.stockTakeSheet.findUniqueOrThrow({ where: { id: sheetId } })).uploadedAt).not.toBeNull();

    // Branch stock is still untouched: the count only adjusts stock on S/E confirmation.
    expect([await stockOf("filter"), await stockOf("pad"), await stockOf("bulb"), await stockOf("wiper"), await stockOf("mat")]).toEqual([20, 10, 5, 8, null]);
  });

  it("will not complete while a counted part number is not in Part Master; it joins once the part is created", async () => {
    await expect(stockTake.completeStockTake(takeId, {}, manager.id)).rejects.toThrow(/not in Part Master \(NOTINPM/);
    const created = await prisma.sparePart.create({ data: { partNumber: unknownNumber, name: "CLIP-TRIM", unitPrice: 100, retailRate: 100 } });
    const completed = await stockTake.completeStockTake(takeId, {}, manager.id);
    expect(completed.status).toBe("COMPLETED");
    const line = await prisma.stockTakeLine.findFirstOrThrow({ where: { stockTakeId: takeId, partNumber: unknownNumber } });
    expect(line).toMatchObject({ partId: created.id, countedQuantity: 1 });

    // Freeze lifted on completion.
    await inventory.adjustStock({ branchId: branch.id, partId: parts.wiper.id, quantity: 1, type: "ADJUSTMENT", recordedById: manager.id });
    await inventory.adjustStock({ branchId: branch.id, partId: parts.wiper.id, quantity: -1, type: "ADJUSTMENT", recordedById: manager.id });
  });

  it("S/E confirmation sets branch stock to what the handheld counted, posting only the differences", async () => {
    const confirmed = await stockTake.confirmStockTake(takeId, manager.id);
    expect(confirmed.status).toBe("CONFIRMED");

    // Physical = good + damaged: filter 18 + 1 = 19.
    expect(await stockOf("filter")).toBe(19);
    expect(await stockOf("pad")).toBe(14);
    expect(await stockOf("bulb")).toBe(0);
    expect(await stockOf("wiper")).toBe(8);
    expect(await stockOf("mat")).toBe(2);
    const clip = await prisma.sparePart.findFirstOrThrow({ where: { partNumber: unknownNumber } });
    expect((await prisma.inventoryStock.findUniqueOrThrow({ where: { branchId_partId: { branchId: branch.id, partId: clip.id } } })).quantity).toBe(1);

    const adjustments = await prisma.stockTransaction.findMany({ where: { referenceId: takeId, type: "ADJUSTMENT" }, include: { part: true } });
    const posted = Object.fromEntries(adjustments.map((a) => [a.part.partNumber, a.quantity]));
    expect(posted).toEqual({
      [parts.filter.partNumber]: -1,
      [parts.pad.partNumber]: 4,
      [parts.bulb.partNumber]: -5,
      [parts.mat.partNumber]: 2,
      [unknownNumber]: 1,
    });
    // The wiper matched, so nothing was posted for it.
    expect(posted[parts.wiper.partNumber]).toBeUndefined();
    await expect(stockTake.confirmStockTake(takeId, manager.id)).rejects.toThrow("confirmed");
  });

  it("offers the bins the handheld found parts in, and updates the branch bin once", async () => {
    const proposals = await stockTake.binProposals(takeId);
    const filter = proposals.find((p) => p.partId === parts.filter.id)!;
    expect(filter).toMatchObject({ currentBin: "N-1A1", countedBins: "N-1A1/N-2A2" });
    const mat = proposals.find((p) => p.partId === parts.mat.id)!;
    expect(mat.countedBins).toBe("N-1E1");

    const { updated } = await stockTake.updateBins(takeId, [{ lineId: mat.lineId, binLocation: "N-1E1" }], manager.id);
    expect(updated).toBe(1);
    expect((await prisma.inventoryStock.findUniqueOrThrow({ where: { branchId_partId: { branchId: branch.id, partId: parts.mat.id } } })).rackLocation).toBe("N-1E1");
  });

  it("reports the handheld count's shortage and excess (Physical Stock Taking MIS)", async () => {
    const take = await prisma.stockTake.findUniqueOrThrow({ where: { id: takeId } });
    const { physicalStockRows } = require("../stock-take/stockTake.report");
    const rows: { partNumber: string; systemQuantity: number; physicalQuantity: number; shortageQuantity: number; excessQuantity: number }[] =
      await physicalStockRows({ from: "2000-01-01", to: "2000-01-01", branchId: branch.id, search: take.batchNumber, option: "DISCREPANCY" });
    const row = (key: keyof typeof parts) => rows.find((r) => r.partNumber === parts[key].partNumber);
    expect(row("filter")).toMatchObject({ systemQuantity: 20, physicalQuantity: 19, shortageQuantity: 1 });
    expect(row("pad")).toMatchObject({ systemQuantity: 10, physicalQuantity: 14, excessQuantity: 4 });
    expect(row("bulb")).toMatchObject({ systemQuantity: 5, physicalQuantity: 0, shortageQuantity: 5 });
    expect(row("wiper")).toBeUndefined();
  });
});
