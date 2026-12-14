/**
 * Cases and packing list of a counter sale (legacy CPD Case Creation / Packing List Cum Gate Pass for Counter Sale,
 * CaseHeader CC / PC) against a real database. Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from "@prisma/client";
import type { PartSaleService as ServiceType } from "./partSale.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("Counter sale cases and packing list (database)", () => {
  let prisma: PrismaClient;
  let service: ServiceType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);
  let cpd: { id: string };
  let user: { id: string };
  let customer: { id: string };
  let mirror: { id: string };
  let oil: { id: string };

  const stockOf = async (partId: string) =>
    (await prisma.inventoryStock.findUniqueOrThrow({ where: { branchId_partId: { branchId: cpd.id, partId } } })).quantity;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    service = new (require("./partSale.service").PartSaleService)();
    const role = await prisma.role.upsert({ where: { name: "GeneralStoreManager" }, update: {}, create: { name: "GeneralStoreManager" } });
    cpd = await prisma.branch.create({ data: { name: `CPD Pack ${run}` } });
    user = await prisma.user.create({
      data: { email: `pack.${run}@test.local`, passwordHash: "x", firstName: "Store", lastName: "Packer", roleId: role.id, branchId: cpd.id },
    });
    customer = await prisma.customer.create({
      data: { firstName: "CSIL", lastName: "Ibadan", companyName: `CSIL IBADAN ${run}`, code: `P${run}`, branchId: cpd.id },
    });
    mirror = await prisma.sparePart.create({
      data: { partCode: `PKM${run}`, partNumber: `PKM${run}`, name: "MIRROR ASSY", unitPrice: 1000, retailRate: 2000, taxable: true },
    });
    oil = await prisma.sparePart.create({
      data: { partCode: `PKO${run}`, partNumber: `PKO${run}`, name: "ENGINE OIL 4L", unitPrice: 4700, retailRate: 7050, taxable: false },
    });
    await prisma.inventoryStock.createMany({
      data: [
        { branchId: cpd.id, partId: mirror.id, quantity: 20 },
        { branchId: cpd.id, partId: oil.id, quantity: 20 },
      ],
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const bill = (lines: { partId: string; quantity: number }[]) =>
    service.createCounterSale({ branchId: cpd.id, customerId: customer.id, parts: lines }, user.id);

  it("packs what is left on the bill after returns into the cases asked for, with its own gate pass", async () => {
    const sale = await bill([
      { partId: mirror.id, quantity: 3 },
      { partId: oil.id, quantity: 2 },
    ]);
    const m = sale.invoice.lines.find((l) => l.partId === mirror.id)!;
    const o = sale.invoice.lines.find((l) => l.partId === oil.id)!;
    await service.createReturn(sale.id, { lines: [{ invoiceLineId: o.id, quantity: 1 }] }, user.id);
    const stockBefore = [await stockOf(mirror.id), await stockOf(oil.id)];

    // The cases must hold every unit still on the bill: 3 mirrors and 1 oil (2 billed, 1 returned).
    await expect(
      service.packCounterSale(sale.id, { cases: [{ lines: [{ invoiceLineId: m.id, quantity: 3 }, { invoiceLineId: o.id, quantity: 2 }] }] }, user.id),
    ).rejects.toThrow(new RegExp(`part PKO${run} dispatches 1 but the cases hold 2`, "i"));

    const packed = await service.packCounterSale(
      sale.id,
      {
        transportMode: "COURIER",
        courierName: "UPS",
        waybillNumber: "W5237529202",
        packerName: "YAHAYA JAMIU",
        cases: [
          { weight: 3, lines: [{ invoiceLineId: m.id, quantity: 2 }, { invoiceLineId: o.id, quantity: 1 }] },
          { weight: 1.5, lines: [{ invoiceLineId: m.id, quantity: 1 }] },
        ],
      },
      user.id,
    );
    const packing = packed.packingList!;
    expect(packing).toMatchObject({ status: "DISPATCHED", dispatchMode: "COURIER", courierName: "UPS", waybillNumber: "W5237529202", consignmentWeight: 4.5, stnId: null });
    expect(packing.packingNumber).toMatch(/^\d{10}$/);
    expect(packing.gatePassNumber).toMatch(/^\d{10}$/);
    expect(packing.gatePassNumber).not.toBe(packed.gatePassNumber);
    expect(packed.numberOfCases).toBe(2);
    expect(packed.cases.map((c) => [c.totalQuantity, c.weight, c.packerName, c.status, c.packingListId])).toEqual([
      [3, 3, "YAHAYA JAMIU", "DISPATCHED", packing.id],
      [1, 1.5, "YAHAYA JAMIU", "DISPATCHED", packing.id],
    ]);
    expect(packed.cases[0].lines.map((l) => [l.invoiceLineId, l.stnLineId, l.quantity]).sort()).toEqual(
      [[m.id, null, 2], [o.id, null, 1]].sort(),
    );
    // Stock left with the bill: packing does not move it.
    expect([await stockOf(mirror.id), await stockOf(oil.id)]).toEqual(stockBefore);

    await expect(service.packCounterSale(sale.id, {}, user.id)).rejects.toThrow(/already packed/);

    // The STN screens' case and packing-list reads take a counter sale too.
    const { StockTransferService } = require("../stock-transfer/stockTransfer.service");
    const transfer = new StockTransferService();
    const print = await transfer.getPackingList(packing.id);
    expect(print).toMatchObject({ stn: null, counterSale: { id: sale.id, branchId: cpd.id } });
    expect(print.cases.flatMap((c: { lines: { invoiceLine: { part: { partNumber: string } } }[] }) => c.lines.map((l) => l.invoiceLine.part.partNumber)).sort()).toEqual(
      [`PKM${run}`, `PKM${run}`, `PKO${run}`].sort(),
    );
    const firstCase = await transfer.getCase(packed.cases[0].id);
    expect(firstCase).toMatchObject({ stn: null, counterSale: { id: sale.id }, packingList: { id: packing.id } });
  });

  it("packs everything into one case when no cases are given, with decimal litres", async () => {
    await prisma.workshopMaster.create({ data: { kind: "UOM", code: `L${run}`, description: "Litre", attributes: { decimalAllowed: true } } });
    const gearOil = await prisma.sparePart.create({
      data: { partCode: `PKG${run}`, partNumber: `PKG${run}`, name: "GEAR OIL", uom: `L${run}`, unitPrice: 3000, retailRate: 4000, taxable: false },
    });
    await prisma.inventoryStock.create({ data: { branchId: cpd.id, partId: gearOil.id, quantity: 10 } });
    const sale = await bill([
      { partId: gearOil.id, quantity: 0.67 },
      { partId: mirror.id, quantity: 1 },
    ]);

    const packed = await service.packCounterSale(sale.id, {}, user.id);
    expect(packed.cases).toHaveLength(1);
    expect(packed.cases[0].totalQuantity).toBe(1.67);
    expect(packed.cases[0].lines.map((l) => l.quantity).sort()).toEqual([0.67, 1]);
    expect(packed.packingList?.consignmentWeight).toBeNull();
  });

  it("cancels the cases and packing list with the bill", async () => {
    const sale = await bill([{ partId: mirror.id, quantity: 2 }]);
    await service.packCounterSale(sale.id, { packerName: "AJEKIGBE WALE" }, user.id);

    const cancelled = await service.cancelCounterSale(sale.id, "Customer cancelled", user.id);
    expect(cancelled.packingList?.status).toBe("CANCELLED");
    expect(cancelled.cases.map((c) => c.status)).toEqual(["CANCELLED"]);
    await expect(service.packCounterSale(sale.id, {}, user.id)).rejects.toThrow(/cancelled bill cannot be packed/);
  });

  it("refuses a case or packing list that names no document, or both", async () => {
    await expect(
      prisma.$executeRaw`INSERT INTO "TransferCase" ("id", "caseNumber", "branchId", "updatedAt") VALUES (gen_random_uuid(), ${`X${run}`}, ${cpd.id}, now())`,
    ).rejects.toThrow(/TransferCase_one_document/);
    await expect(
      prisma.$executeRaw`INSERT INTO "PackingList" ("id", "packingNumber", "branchId", "updatedAt") VALUES (gen_random_uuid(), ${`X${run}`}, ${cpd.id}, now())`,
    ).rejects.toThrow(/PackingList_one_document/);
  });
});
