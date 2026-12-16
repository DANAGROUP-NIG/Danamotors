/**
 * Year-end snapshot against a real PostgreSQL database (migration 20261209150000_year_end_snapshot): only a
 * closed date can be snapshotted, the stock and party sections, and the trigger that freezes a snapshot.
 * Uses its own branch closed up to yesterday, so other suites are not affected.
 * Skipped unless TEST_DATABASE_URL is set.
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_test npx jest year-end-snapshot
 */
export {};

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(120_000);

describeDb('Year-end snapshot (database)', () => {
  let prisma: typeof import('../../prisma/client').default;
  let books: typeof import('./books-closed.service');
  let snapshots: typeof import('./year-end-snapshot.service');
  const run = `${Date.now()}`.slice(-7);
  const actor = { userId: '' };
  let branchId: string;
  let partNumber: string;
  const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(Date.now() - 86_400_000));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require('../../prisma/client').default;
    books = require('./books-closed.service');
    snapshots = require('./year-end-snapshot.service');
    actor.userId = (await prisma.user.findFirstOrThrow({ select: { id: true } })).id;
    branchId = (await prisma.branch.create({ data: { name: `Year End ${run}` } })).id;
    partNumber = `YE-${run}`;
    const part = await prisma.sparePart.create({ data: { partCode: partNumber, partNumber, name: 'OIL FILTER', unitPrice: 100, retailRate: 207 } });
    // Stock with no movement behind it (as migrated stock): valued at dealer rate on both bases.
    await prisma.inventoryStock.create({ data: { branchId, partId: part.id, quantity: 4 } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('refuses a date that is not closed yet', async () => {
    await expect(snapshots.takeSnapshot(actor, yesterday, branchId)).rejects.toThrow(/Close the books up to/);
  });

  it('saves closing stock (dealer rate and FIFO) and party outstanding as on the closed date', async () => {
    await books.setBranchBooksClosed(actor, branchId, { closedUpTo: yesterday });
    const taken = await snapshots.takeSnapshot(actor, yesterday, branchId);
    expect(taken).toMatchObject({ closedUpTo: yesterday, branchId, branchName: `Year End ${run}` });
    expect(taken.sections.map((s) => [s.key, s.rowCount])).toEqual([
      ['stock-dealer', 1],
      ['stock-fifo', 1],
      ['party-outstanding', 0],
    ]);

    const full = await snapshots.getSnapshot(taken.id);
    const [dealer, fifo, party] = full.sections;
    expect(dealer.rows).toEqual([expect.objectContaining({ partNumber, quantity: 4, rate: 100, value: 400 })]);
    expect(dealer.totals).toMatchObject({ value: 400 });
    expect(fifo.totals).toMatchObject({ value: 400 });
    expect(party.columns.map((c) => c.key)).toEqual(['code', 'name', 'debits', 'credits', 'net']);
    expect((await snapshots.listSnapshots()).some((s) => s.id === taken.id)).toBe(true);
  });

  it('can never be changed or deleted', async () => {
    const [latest] = (await snapshots.listSnapshots()).filter((s) => s.branchId === branchId);
    await expect(prisma.yearEndSnapshot.update({ where: { id: latest.id }, data: { takenByName: 'Someone else' } })).rejects.toThrow(/YEAR_END_SNAPSHOT_FROZEN/);
    await expect(prisma.yearEndSnapshot.delete({ where: { id: latest.id } })).rejects.toThrow(/YEAR_END_SNAPSHOT_FROZEN/);
  });
});
