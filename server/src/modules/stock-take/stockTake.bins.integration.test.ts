/**
 * Picking a bin range for stock taking against a real database: the branch's bin list, a one-bin
 * range that takes multi-bin parts (1D3 takes "1D3/1D2"), a batch's bins left to issue, and the
 * checker list with store staff first.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from "@prisma/client";
import type { StockTakeService as ServiceType } from "./stockTake.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("Stock taking bins and checkers (database)", () => {
  let prisma: PrismaClient;
  let service: ServiceType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);
  let branch: { id: string };
  const users: Record<string, { id: string }> = {};
  const parts: Record<string, { id: string }> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    service = new (require("./stockTake.service").StockTakeService)();
    branch = await prisma.branch.create({ data: { name: `PST Bins ${run}` } });
    const people = [
      { key: "tech", role: "Technician", first: "Ade" },
      { key: "officer", role: "StoreOfficer", first: "Zainab" },
      { key: "manager", role: "GeneralStoreManager", first: "Bola" },
    ];
    for (const p of people) {
      const role = await prisma.role.upsert({ where: { name: p.role }, update: {}, create: { name: p.role } });
      users[p.key] = await prisma.user.create({
        data: { email: `pstbins.${p.key}.${run}@test.local`, passwordHash: "x", firstName: p.first, lastName: run, roleId: role.id, branchId: branch.id },
      });
    }
    const seed = [
      { key: "multi", bin: "1D3/1D2", stock: 4 },
      { key: "single", bin: "1D3", stock: 0 },
      { key: "next", bin: "1D4", stock: 2 },
      { key: "undefined", bin: "UNDEFINED", stock: 1 },
      { key: "none", bin: null, stock: 1 },
    ];
    for (const p of seed) {
      const number = `BIN-${p.key}-${run}`;
      parts[p.key] = await prisma.sparePart.create({ data: { partCode: number, partNumber: number, name: p.key.toUpperCase(), unitPrice: 10 } });
      await prisma.inventoryStock.create({ data: { branchId: branch.id, partId: parts[p.key].id, quantity: p.stock, rackLocation: p.bin } });
    }
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("lists the branch's bins, multi-bin locations split", async () => {
    expect(await service.listBranchBins(branch.id)).toEqual([
      { bin: "1D2", parts: 1, open: 1, quantity: 4 },
      { bin: "1D3", parts: 2, open: 1, quantity: 4 },
      { bin: "1D4", parts: 1, open: 1, quantity: 2 },
    ]);
  });

  it("takes multi-bin parts in a one-bin batch and sheet", async () => {
    const preview = await service.previewParts(branch.id, { basis: "BIN", from: "1D3", to: "1D3" });
    expect(preview.map((p) => p.partId).sort()).toEqual([parts.multi.id, parts.single.id].sort());

    const { stockTake } = await service.createStockTake({ branchId: branch.id, type: "PERPETUAL", selection: { basis: "BIN", from: "1D2", to: "1D4" } }, users.officer.id);
    expect(stockTake.summary).toMatchObject({ lines: 3 });
    expect(await service.listTakeBins(stockTake.id)).toEqual([
      { bin: "1D2", parts: 1, open: 1, quantity: 0 },
      { bin: "1D3", parts: 2, open: 2, quantity: 0 },
      { bin: "1D4", parts: 1, open: 1, quantity: 0 },
    ]);

    const sheet = await service.createSheet(stockTake.id, { basis: "BIN", from: "1D2", to: "1D2", checkerId: users.officer.id }, users.officer.id);
    expect(sheet.lineCount).toBe(1);
    const bins = await service.listTakeBins(stockTake.id);
    expect(bins.map((b) => [b.bin, b.open])).toEqual([
      ["1D2", 0],
      ["1D3", 1],
      ["1D4", 1],
    ]);
    await service.cancelStockTake(stockTake.id, "Test", users.officer.id);
  });

  it("removes uncounted parts from an open count, never every part, and keeps its remarks editable", async () => {
    const { stockTake } = await service.createStockTake(
      { branchId: branch.id, type: "PERPETUAL", selection: { basis: "BIN", from: "1D3", to: "1D4" } },
      users.officer.id,
    );
    const lines = await prisma.stockTakeLine.findMany({ where: { stockTakeId: stockTake.id } });
    const line = (key: string) => lines.find((l) => l.partId === parts[key].id)!.id;
    expect(lines).toHaveLength(3);

    const sheet = await service.createSheet(stockTake.id, { basis: "BIN", from: "1D4", to: "1D4" }, users.officer.id);
    await expect(service.removeLines(stockTake.id, [line("next")])).rejects.toThrow(`open count sheet ${sheet.sheetNumber}`);

    const after = await service.removeLines(stockTake.id, [line("single")]);
    expect(after.summary).toMatchObject({ lines: 2 });
    await service.cancelSheet(stockTake.id, sheet.id, "Test", users.officer.id);
    await expect(service.removeLines(stockTake.id, [line("multi"), line("next")])).rejects.toThrow("Every part would be removed");

    expect((await service.updateRemarks(stockTake.id, "  Recounted aisle 1 ")).remarks).toBe("Recounted aisle 1");
    await service.cancelStockTake(stockTake.id, "Test", users.officer.id);
    await expect(service.removeLines(stockTake.id, [line("multi")])).rejects.toThrow("cancelled");
    await expect(service.updateRemarks(stockTake.id, "Late")).rejects.toThrow("cancelled");
  });

  it("lists store staff first, then the rest of the branch", async () => {
    const checkers = await service.listCheckers(branch.id);
    expect(checkers.map((c) => [c.firstName, c.role, c.storeStaff])).toEqual([
      ["Bola", "GeneralStoreManager", true],
      ["Zainab", "StoreOfficer", true],
      ["Ade", "Technician", false],
    ]);
  });
});
