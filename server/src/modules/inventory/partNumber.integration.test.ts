/**
 * Near-duplicate part numbers against a real database.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from '@prisma/client';
import type { InventoryService as InventoryServiceType } from './inventory.service';

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb('Similar part numbers (database)', () => {
  let prisma: PrismaClient;
  let inventory: InventoryServiceType;
  let findSimilarParts: typeof import('./partNumber').findSimilarParts;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);
  // A Kia-style number stored with the printed space, as legacy often had it.
  const spaced = `0K${run.slice(0, 3)} ${run.slice(3)}`;
  const plain = spaced.replace(' ', '');
  let spacedId = '';

  const base = { name: 'FILTER-OIL', uom: 'NOS', unitRate: 100, partFlag: 'O' };
  const similarError = (error: unknown) =>
    (error as { code?: string; details?: { similar: { partNumber: string }[] } });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require('../../prisma/client').default;
    inventory = new (require('./inventory.service').InventoryService)();
    findSimilarParts = require('./partNumber').findSimilarParts;
    spacedId = (await inventory.createPart({ ...base, partNumber: spaced })).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('finds the spaced form for the plain one, and not the part itself', async () => {
    expect((await findSimilarParts(prisma, plain)).map((p) => p.partNumber)).toEqual([spaced]);
    expect((await findSimilarParts(prisma, ` ${plain.toLowerCase()} `)).map((p) => p.partNumber)).toEqual([spaced]);
    expect(await findSimilarParts(prisma, spaced)).toEqual([]);
    expect(await findSimilarParts(prisma, plain, spacedId)).toEqual([]);
  });

  it('refuses a second form until the user confirms it is a different part', async () => {
    const error = await inventory.createPart({ ...base, partNumber: plain }).catch((e: unknown) => e);
    expect(similarError(error).code).toBe('SIMILAR_PART_NUMBER');
    expect(similarError(error).details?.similar.map((p) => p.partNumber)).toEqual([spaced]);
    expect(String((error as Error).message)).toContain(spaced);

    const confirmed = await inventory.createPart({ ...base, partNumber: `${plain} `, confirmDifferentPart: true });
    expect(confirmed.partNumber).toBe(plain); // the hidden character was dropped on save
    await prisma.sparePart.delete({ where: { id: confirmed.id } });
  });

  it('checks a renamed part and an alternate the same way; a source record takes the real number', async () => {
    const other = await inventory.createPart({ ...base, partNumber: `ZZ${run}` });
    await expect(inventory.updatePart(other.id, { partNumber: plain })).rejects.toMatchObject({ code: 'SIMILAR_PART_NUMBER' });
    // Editing other fields of a part that already has a similar twin is not blocked.
    await expect(inventory.updatePart(spacedId, { name: 'FILTER-ENGINE OIL', partNumber: spaced })).resolves.toBeTruthy();

    // A source record is the same part bought another way: it keeps the main record's number,
    // so there is no number to type and nothing to check for near-duplicates.
    const local = await inventory.createSourceRecord(other.id, { source: 'L', dealerRate: 50 });
    expect(local).toMatchObject({ partNumber: `ZZ${run}`, partFlag: 'L', sourceOfPartId: other.id });
    expect(local.partCode).toBe(`ZZ${run}-L`);
    // The main record's own similar check does not trip over its own source record.
    expect(await findSimilarParts(prisma, `ZZ${run}`, other.id)).toEqual([]);
    await expect(
      inventory.createAlternatePart({ mainPartId: other.id, partNumber: `${spaced.slice(0, 3)}-${plain.slice(3)}`, name: 'ALT' }),
    ).rejects.toMatchObject({ code: 'SIMILAR_PART_NUMBER' });
  });

  it('Part Query offers the spaced form when the plain number is not in Part Master', async () => {
    const result = await inventory.partQuery(plain);
    expect(result.source).toBe('SIMILAR');
    expect(('similar' in result ? result.similar ?? [] : []).map((p) => p.partNumber)).toEqual([spaced]);
  });
});
