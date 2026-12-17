/**
 * Fractional stock quantities, as legacy keeps them (litres, kilograms, metres), against a real database.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from '@prisma/client';

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb('Decimal stock quantities (database)', () => {
  let prisma: PrismaClient;
  let errorHandler: typeof import('../../middleware/errorHandler').errorHandler;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);
  const litre = `LT${run}`;
  const piece = `PC${run}`;
  let branchId = '';
  let oilId = '';
  let filterId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require('../../prisma/client').default;
    errorHandler = require('../../middleware/errorHandler').errorHandler;
    await prisma.workshopMaster.create({ data: { kind: 'UOM', code: litre, description: 'Litre', attributes: { decimalAllowed: true } } });
    await prisma.workshopMaster.create({ data: { kind: 'UOM', code: piece, description: 'Piece', attributes: { decimalAllowed: false } } });
    branchId = (await prisma.branch.create({ data: { name: `Decimal branch ${run}` } })).id;
    oilId = (await prisma.sparePart.create({ data: { partNumber: `OIL${run}`, name: 'ENGINE OIL', uom: litre, unitPrice: 100, partFlag: 'O' } })).id;
    filterId = (await prisma.sparePart.create({ data: { partNumber: `FLT${run}`, name: 'FILTER-OIL', uom: piece, unitPrice: 100, partFlag: 'O' } })).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('keeps a fractional movement and balance of a part whose unit allows decimals', async () => {
    const tx = await prisma.stockTransaction.create({ data: { branchId, partId: oilId, type: 'ADJUSTMENT', quantity: 4.5 } });
    expect(tx.quantity).toBe(4.5);
    const stock = await prisma.inventoryStock.create({ data: { branchId, partId: oilId, quantity: 4.5 } });
    expect(stock.quantity).toBe(4.5);
  });

  it('rounds every write to two decimals, so increments do not drift', async () => {
    const stock = await prisma.inventoryStock.findFirstOrThrow({ where: { branchId, partId: oilId } });
    let quantity = stock.quantity;
    for (let i = 0; i < 3; i++) {
      quantity = (await prisma.inventoryStock.update({ where: { id: stock.id }, data: { quantity: { increment: 0.1 } } })).quantity;
    }
    expect(quantity).toBe(4.8);
    const odd = await prisma.inventoryStock.update({ where: { id: stock.id }, data: { quantity: 1.23456 } });
    expect(odd.quantity).toBe(1.23);
  });

  it('refuses a fractional movement of a part counted in whole units, with a readable 400', async () => {
    await expect(prisma.stockTransaction.create({ data: { branchId, partId: filterId, type: 'ADJUSTMENT', quantity: 1.5 } }))
      .rejects.toThrow(/WHOLE_UNITS/);
    const whole = await prisma.stockTransaction.create({ data: { branchId, partId: filterId, type: 'ADJUSTMENT', quantity: -2 } });
    expect(whole.quantity).toBe(-2);

    const error = await prisma.stockTransaction
      .create({ data: { branchId, partId: filterId, type: 'ISSUED', quantity: -0.25 } })
      .catch((e: unknown) => e);
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    errorHandler(error as Error, {} as never, res as never, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      code: 'WHOLE_UNITS',
      message: `Part FLT${run} is counted in whole units (${piece}). Enter a whole quantity, not 0.25.`,
    });
  });

  it('lets the legacy migration load fractional stock of any part, as legacy holds it', async () => {
    const tx = await prisma.$transaction(async (t) => {
      await t.$executeRawUnsafe(`SET LOCAL app.legacy_load = 'on'`);
      return t.stockTransaction.create({ data: { branchId, partId: filterId, type: 'STOCKED', quantity: 0.5 } });
    });
    expect(tx.quantity).toBe(0.5);
  });
});
