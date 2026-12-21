/**
 * Part Query and stock location against a real database.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from '@prisma/client';
import type { InventoryService as InventoryServiceType } from './inventory.service';
import type { BranchService as BranchServiceType } from '../branch/branch.service';

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb('Part Query (database)', () => {
  let prisma: PrismaClient;
  let inventory: InventoryServiceType;
  let branchService: BranchServiceType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require('../../prisma/client').default;
    inventory = new (require('./inventory.service').InventoryService)();
    branchService = new (require('../branch/branch.service').BranchService)();

    const kp = await branchService.createBranch({ name: `Kia Plaza ${run}`, code: `A${run}`.slice(0, 10) });
    const qs = await branchService.createBranch({ name: `QSB ${run}`, code: `Q${run}`.slice(0, 10), parentBranchId: kp.id });
    const vi = await branchService.createBranch({ name: `VI ${run}`, code: `V${run}`.slice(0, 10) });
    Object.assign(ids, { kp: kp.id, qs: qs.id, vi: vi.id });

    const main = await inventory.createPart({
      partNumber: `PQ${run}`,
      name: 'FILTER ASSY-ENGINE OIL',
      uom: 'NOS',
      unitRate: 9056.34,
      retailRate: 18746.62,
      taxable: true,
      partFlag: 'O',
    });
    const alt = await inventory.createAlternatePart({ mainPartId: main.id, partNumber: `PQ${run}A`, name: 'FILTER' });
    Object.assign(ids, { main: main.id, alt: alt.id });

    await prisma.inventoryStock.createMany({
      data: [
        { branchId: kp.id, partId: main.id, quantity: 5, reservedQuantity: 1 },
        { branchId: vi.id, partId: main.id, quantity: 52 },
      ],
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('lists every Part Master part and alternate, stocked at a branch or not', async () => {
    // The alternate has no stock anywhere; Part Master is one catalogue shared by every branch.
    const list = await inventory.listPartsWithFilters({ search: `PQ${run}` });
    expect(list.items.map((p) => p.id).sort()).toEqual([ids.main, ids.alt].sort());
    const alternates = await inventory.listAlternates(ids.main);
    expect(alternates.map((p) => p.id)).toEqual([ids.alt]);
  });

  it('enforces a one-level branch hierarchy', async () => {
    await expect(
      branchService.createBranch({ name: `Nested ${run}`, parentBranchId: ids.qs }),
    ).rejects.toThrow(/itself a sub-location/);
    await expect(branchService.updateBranch(ids.kp, { parentBranchId: ids.vi })).rejects.toThrow(
      /has its own sub-locations/,
    );
    await expect(branchService.updateBranch(ids.vi, { parentBranchId: ids.vi })).rejects.toThrow(/itself/);
    await expect(branchService.createBranch({ name: `Dup ${run}`, code: `A${run}`.slice(0, 10) })).rejects.toThrow(
      /already used/,
    );
  });

  it('sets rack location and bin card per branch without touching quantity', async () => {
    const stock = await inventory.updateStockLocation(ids.kp, ids.main, { rackLocation: 'N-QSB', binCard: 'AUTO' });
    expect(stock).toMatchObject({ quantity: 5, rackLocation: 'N-QSB', binCard: 'AUTO', availableQuantity: 4 });
    const created = await inventory.updateStockLocation(ids.kp, ids.alt, { rackLocation: 'M2-BOX' });
    expect(created).toMatchObject({ quantity: 0, rackLocation: 'M2-BOX' });
  });

  /** Part Query for a Part Master part. */
  async function query(partNumber: string, homeBranchId: string) {
    const result = await inventory.partQuery(partNumber, homeBranchId);
    if (result.source !== 'PART_MASTER') throw new Error(`${partNumber} came from the catalogue`);
    return result;
  }

  it('returns the three legacy grids', async () => {
    const result = await query(`pq${run}`, ids.qs);
    expect(result.part).toMatchObject({ dealerRate: 9056.34, retailRate: 18746.62, taxable: true, partFlag: 'O' });
    expect(result.locations.map((l) => [l.branchId, l.currentStock])).toEqual([
      [ids.kp, 5],
      [ids.qs, 0],
    ]);
    expect(result.locations[0]).toMatchObject({ location: 'N-QSB', binCard: 'AUTO', qtyBlocked: 1 });
    expect(result.alternates).toHaveLength(1);
    expect(result.alternates[0]).toMatchObject({ partId: ids.alt, branchId: ids.kp, location: 'M2-BOX', retailRate: 18746.62 });
    const vi = result.otherBranches.find((b) => b.branchId === ids.vi);
    expect(vi).toMatchObject({ currentStock: 52 });
    expect(result.otherBranches.some((b) => b.branchId === ids.kp || b.branchId === ids.qs)).toBe(false);
  });

  it('derives the retail rate from the legacy part category', async () => {
    const part = await inventory.createPart({
      partNumber: `RR${run}`,
      name: 'FILTER ASSY-ENGINE OIL',
      uom: 'NOS',
      unitRate: 9056.34,
      priceCategoryCode: 'A',
    });
    // Legacy: 9056.34 x 2.07 = 18746.62
    expect(part).toMatchObject({ priceCategoryCode: 'A', retailRate: 18746.62 });

    const dealerChanged = await inventory.updatePart(part.id, { unitRate: 10000 });
    expect(dealerChanged.retailRate).toBe(20700);
    const explicit = await inventory.updatePart(part.id, { unitRate: 11000, retailRate: 25000 });
    expect(explicit.retailRate).toBe(25000);
    const recategorised = await inventory.updatePart(part.id, { priceCategoryCode: 'C' });
    expect(recategorised.retailRate).toBe(36630);
    await expect(inventory.updatePart(part.id, { priceCategoryCode: 'ZZ' })).rejects.toThrow(/Unknown part category/);
  });

  it('generates part codes that are unique and unrelated to the part number', async () => {
    const [main, alt] = await Promise.all([
      prisma.sparePart.findUniqueOrThrow({ where: { id: ids.main } }),
      prisma.sparePart.findUniqueOrThrow({ where: { id: ids.alt } }),
    ]);
    for (const part of [main, alt]) {
      expect(part.partCode).toMatch(/^[0-9a-f-]{36}$/);
      expect(part.partCode).not.toBe(part.partNumber);
    }
    expect(main.partCode).not.toBe(alt.partCode);
  });

  it('finds a part by part number in any case and reports unknown parts', async () => {
    const byNumber = await query(`pq${run}`.toLowerCase(), ids.kp);
    expect(byNumber.part.id).toBe(ids.main);
    await expect(inventory.partQuery(`NOPE${run}`, ids.kp)).rejects.toThrow(/not found/);
  });

  describe('Mobis catalogue (legacy Part Enquiry)', () => {
    const catNo = `CT${run}`;

    afterAll(async () => {
      await prisma?.partCatalogueItem.deleteMany({ where: { partNumber: { startsWith: `CT${run}` } } });
    });

    it('adds new price list parts and re-rates known ones', async () => {
      const first = await inventory.importPriceList([
        { partNumber: catNo.toLowerCase(), name: 'TRANSFER ASSY', priceCategoryCode: 'E', dealerRate: 2731733.64 },
        { partNumber: `${catNo}B`, name: 'HOSE', dealerRate: 100, retailRate: 333 },
      ]);
      expect(first).toEqual({ added: 2, updated: 0 });
      const second = await inventory.importPriceList([
        { partNumber: catNo, name: 'TRANSFER ASSY-NEW', priceCategoryCode: 'E', dealerRate: 1000 },
      ]);
      expect(second).toEqual({ added: 0, updated: 1 });
      const row = await prisma.partCatalogueItem.findUniqueOrThrow({ where: { partNumber: catNo } });
      expect(row).toMatchObject({ name: 'TRANSFER ASSY-NEW', dealerRate: 1000, retailRate: 2500, partFlag: 'O', uom: 'UNIT' });
      await expect(
        inventory.importPriceList([{ partNumber: `${catNo}C`, name: 'X', priceCategoryCode: 'ZZ', dealerRate: 1 }]),
      ).rejects.toThrow(/unknown part category ZZ/);
      expect(await prisma.partCatalogueItem.count({ where: { partNumber: `${catNo}C` } })).toBe(0);
    });

    it('answers Part Query from the catalogue when the part is not in Part Master', async () => {
      const result = await inventory.partQuery(catNo.toLowerCase(), ids.kp);
      expect(result.source).toBe('CATALOGUE');
      if (result.source !== 'CATALOGUE') return;
      expect(result.catalogue).toMatchObject({ partNumber: catNo, name: 'TRANSFER ASSY-NEW', dealerRate: 1000 });
    });

    it('creates the part from the catalogue once', async () => {
      const part = await inventory.createPartFromCatalogue(catNo.toLowerCase());
      expect(part).toMatchObject({
        partNumber: catNo,
        name: 'TRANSFER ASSY-NEW',
        unitRate: 1000,
        retailRate: 2500,
        priceCategoryCode: 'E',
        partFlag: 'O',
        partType: 'S',
        taxable: true,
        taxCategory: 'A',
      });
      const result = await query(catNo, ids.kp);
      expect(result.part.id).toBe(part.id);
      await expect(inventory.createPartFromCatalogue(catNo)).rejects.toThrow(/already in Part Master/);
      await expect(inventory.createPartFromCatalogue(`${catNo}X`)).rejects.toThrow(/not in the Mobis catalogue/);
    });
  });
});
