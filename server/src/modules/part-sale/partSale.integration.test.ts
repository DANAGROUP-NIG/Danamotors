/**
 * CPD part sale against a real database: CPO -> pick -> counter sale -> return.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from "@prisma/client";
import type { PartSaleService as ServiceType } from "./partSale.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("CPD part sale (database)", () => {
  let prisma: PrismaClient;
  let service: ServiceType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);
  let cpd: { id: string };
  let user: { id: string };
  let customer: { id: string };
  let mirror: { id: string };
  let oil: { id: string };

  const stockOf = async (partId: string) =>
    prisma.inventoryStock.findUniqueOrThrow({ where: { branchId_partId: { branchId: cpd.id, partId } } });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    service = new (require("./partSale.service").PartSaleService)();
    const role = await prisma.role.upsert({ where: { name: "GeneralStoreManager" }, update: {}, create: { name: "GeneralStoreManager" } });
    cpd = await prisma.branch.create({ data: { name: `CPD Sale ${run}` } });
    user = await prisma.user.create({
      data: { email: `sale.${run}@test.local`, passwordHash: "x", firstName: "Store", lastName: "Test", roleId: role.id, branchId: cpd.id },
    });
    customer = await prisma.customer.create({
      data: { firstName: "CSIL", lastName: "Ibadan", companyName: `CSIL IBADAN ${run}`, code: `C${run}`, branchId: cpd.id },
    });
    // Legacy bill 2026000010 priced this part at 273,313.81.
    mirror = await prisma.sparePart.create({
      data: { partCode: `97235D${run}`, partNumber: `97235D${run}`, name: "MIRROR ASSY", unitPrice: 132036.62, retailRate: 273313.81, taxable: true },
    });
    oil = await prisma.sparePart.create({
      data: { partCode: `OIL${run}`, partNumber: `OIL${run}`, name: "ENGINE OIL 4L", unitPrice: 4700, retailRate: 7050, taxable: false },
    });
    await prisma.inventoryStock.createMany({
      data: [
        { branchId: cpd.id, partId: mirror.id, quantity: 3 },
        { branchId: cpd.id, partId: oil.id, quantity: 10 },
      ],
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("creates a CPO at retail rates and picks what stock allows", async () => {
    const order = await service.createOrder(
      {
        branchId: cpd.id,
        customerId: customer.id,
        customerRefNo: "MAIL ORDER DT 15.04.2026",
        pick: true,
        lines: [
          { partId: mirror.id, quantity: 5 },
          { partId: oil.id, quantity: 4 },
        ],
      },
      user.id,
    );
    // 5 x 273,313.81 + 4 x 7,050 = 1,394,769.05, rounded down to ₦10 as legacy stored a CPO total.
    expect(order).toMatchObject({ status: "OPEN", totalQuantity: 9, totalAmount: 1394760 });
    expect(order.cpoNumber).toMatch(/^\d{10}$/);
    expect(order.validTill).not.toBeNull();
    const [m, o] = order.lines;
    expect([m.pickedQuantity, o.pickedQuantity]).toEqual([3, 4]);
    expect((await stockOf(mirror.id)).reservedQuantity).toBe(3);
    expect((await stockOf(oil.id)).reservedQuantity).toBe(4);
  });

  it("bills picked lines at the legacy CPD price and rounding", async () => {
    const [row] = await service.listOrders({ customerId: customer.id });
    const order = await service.getOrder(row.id);
    const [m, o] = order.lines;

    const sale = await service.createCounterSale(
      {
        branchId: cpd.id,
        customerId: customer.id,
        cashDiscountPercent: 22.5,
        transportMode: "ROAD",
        lines: [
          { orderLineId: m.id, quantity: 1 },
          { orderLineId: o.id, quantity: 4 },
        ],
      },
      user.id,
    );
    // Mirror: 273,313.81 less 22.5%, plus 7.5% VAT = 227,704.57. Oil: 28,200 less 22.5%, no VAT = 21,855.
    expect(sale.invoice).toMatchObject({
      jobCardId: null,
      reportBranchId: cpd.id,
      partsTotal: 301513.81,
      partsDiscountPercent: 22.5,
      vatAmount: 15886.37,
      total: 249550,
      outstandingAmount: 249550,
      status: "Unpaid",
    });
    expect(sale.invoice.invoiceNumber).toMatch(/^CS\d{10}$/);
    expect(sale.invoice.lines.map((l) => [l.quantity, l.vatPercent])).toEqual([[1, 7.5], [4, 0]]);

    expect(await stockOf(mirror.id)).toMatchObject({ quantity: 2, reservedQuantity: 2 });
    expect(await stockOf(oil.id)).toMatchObject({ quantity: 6, reservedQuantity: 0 });
    const after = await service.getOrder(order.id);
    expect(after.status).toBe("PARTLY_BILLED");
    expect(after.lines.map((l) => [l.pickedQuantity, l.billedQuantity])).toEqual([[2, 1], [0, 4]]);

    // The bill goes to Tally as a sales voucher, like a job bill.
    const { TallyService } = require("../finance/tally.service");
    const pending = await new TallyService().listDocuments({ date: new Date().toISOString().slice(0, 10), type: "JOB_BILL", branchId: cpd.id });
    expect(pending.map((d: { documentNumber: string }) => d.documentNumber)).toEqual([sale.invoice.invoiceNumber]);
  });

  it("refuses to bill more than picked plus free stock", async () => {
    const [row] = await service.listOrders({ customerId: customer.id });
    const order = await service.getOrder(row.id);
    await expect(
      service.createCounterSale(
        { branchId: cpd.id, customerId: customer.id, lines: [{ orderLineId: order.lines[0].id, quantity: 4 }] },
        user.id,
      ),
    ).rejects.toThrow(/Only 2 unit/);
  });

  it("takes a return back into stock and sets the credit off against the bill", async () => {
    const [listed] = await service.listCounterSales({ customerId: customer.id });
    const sale = await service.getCounterSale(listed.id);
    const oilLine = sale.invoice.lines.find((l) => l.partId === oil.id)!;

    const after = await service.createReturn(sale.id, { reason: "Wrong grade", lines: [{ invoiceLineId: oilLine.id, quantity: 2 }] }, user.id);
    const [ret] = after.returns;
    // 2 x 7,050 = 14,100 less 22.5% = 10,927.50, no VAT, rounded down to 10,920.
    expect(ret).toMatchObject({ grossAmount: 14100, discountAmount: 3172.5, total: 10920 });
    expect(ret.creditNote).toMatchObject({ remainingAmount: 0 });
    expect(after.invoice.outstandingAmount).toBe(249550 - 10920);
    expect(after.invoice.lines.find((l) => l.id === oilLine.id)!.returnedQuantity).toBe(2);
    expect((await stockOf(oil.id)).quantity).toBe(8);

    await expect(
      service.createReturn(sale.id, { lines: [{ invoiceLineId: oilLine.id, quantity: 3 }] }, user.id),
    ).rejects.toThrow(/Only 2 unit/);
    await expect(service.cancelCounterSale(sale.id, "Wrong customer", user.id)).rejects.toThrow(/sale returns/);
  });

  it("cancels an unpaid bill, restoring stock and reopening the CPO", async () => {
    const [row] = await service.listOrders({ customerId: customer.id });
    const order = await service.getOrder(row.id);
    const sale = await service.createCounterSale(
      { branchId: cpd.id, customerId: customer.id, cashDiscountAmount: 0, lines: [{ orderLineId: order.lines[0].id, quantity: 2 }] },
      user.id,
    );
    expect(await stockOf(mirror.id)).toMatchObject({ quantity: 0, reservedQuantity: 0 });

    const cancelled = await service.cancelCounterSale(sale.id, "Customer cancelled", user.id);
    expect(cancelled.invoice).toMatchObject({ status: "Cancelled", cancelRemark: "Customer cancelled" });
    expect(await stockOf(mirror.id)).toMatchObject({ quantity: 2, reservedQuantity: 0 });
    const reopened = await service.getOrder(order.id);
    expect(reopened.lines[0]).toMatchObject({ billedQuantity: 1, pickedQuantity: 0 });
    expect(reopened.status).toBe("PARTLY_BILLED");
  });

  it("cancels the rest of a CPO and releases its picked stock", async () => {
    const [row] = await service.listOrders({ customerId: customer.id });
    await service.pickOrder(row.id);
    expect((await stockOf(mirror.id)).reservedQuantity).toBe(2);
    const order = await service.cancelOrder(row.id, "Customer bought elsewhere", user.id);
    expect(order.status).toBe("BILLED");
    expect(order.lines[0]).toMatchObject({ pickedQuantity: 0, billedQuantity: 1, cancelledQuantity: 4 });
    expect((await stockOf(mirror.id)).reservedQuantity).toBe(0);
    await expect(service.pickOrder(row.id)).rejects.toThrow(/can no longer change/);
  });

  it("cancels ticked lines across CPOs and closes a CPO left with nothing to bill", async () => {
    const filter = await prisma.sparePart.create({
      data: { partCode: `FLT${run}`, partNumber: `FLT${run}`, name: "FILTER ASSY", unitPrice: 1000, retailRate: 1500, taxable: true },
    });
    await prisma.inventoryStock.create({ data: { branchId: cpd.id, partId: filter.id, quantity: 5 } });
    const picked = await service.createOrder(
      { branchId: cpd.id, customerId: customer.id, pick: true, lines: [{ partId: filter.id, quantity: 3 }, { partId: oil.id, quantity: 1 }] },
      user.id,
    );
    const open = await service.createOrder({ branchId: cpd.id, customerId: customer.id, lines: [{ partId: filter.id, quantity: 2 }] }, user.id);
    const lineOf = (order: { lines: { id: string; partId: string }[] }) => order.lines.find((l) => l.partId === filter.id)!.id;

    const pending = await service.listPendingLines({ branchId: cpd.id, customerId: customer.id, search: picked.cpoNumber });
    expect(pending[0].lines.find((l) => l.id === lineOf(picked))).toMatchObject({ ordered: 3, pending: 3, picked: 3 });

    const result = await service.cancelPendingLines([lineOf(picked), lineOf(open)], "Customer no longer interested", user.id);
    expect(result.units).toBe(5);
    expect(result.orders.find((o) => o.id === open.id)?.status).toBe("CANCELLED");
    const after = await service.getOrder(picked.id);
    expect(after.status).toBe("OPEN");
    expect(after.lines.find((l) => l.partId === filter.id)).toMatchObject({
      pickedQuantity: 0,
      cancelledQuantity: 3,
      cancelRemark: "Customer no longer interested",
    });
    expect((await stockOf(filter.id)).reservedQuantity).toBe(0);
    await expect(service.cancelPendingLines([lineOf(open)], "Again", user.id)).rejects.toThrow(/can no longer change/);

    await service.cancelOrder(picked.id, "test cleanup", user.id);
  });
  it("takes receipts for counter-sale bills at the selling branch, in the Service and parts register", async () => {
    const { ReceiptService } = require("../finance/receipt.service");
    const receipts = new ReceiptService();
    const order = await service.createOrder(
      { branchId: cpd.id, customerId: customer.id, pick: true, lines: [{ partId: oil.id, quantity: 1 }] },
      user.id,
    );
    const sale = await service.createCounterSale(
      { branchId: cpd.id, customerId: customer.id, lines: [{ orderLineId: order.lines[0].id, quantity: 1 }] },
      user.id,
    );
    const receipt = (category: string) => ({
      customerId: customer.id,
      branchId: cpd.id,
      mode: "CASH",
      category,
      amount: sale.invoice.total,
      allocations: [{ invoiceId: sale.invoice.id, amount: sale.invoice.total }],
      issuedById: user.id,
    });
    await expect(receipts.createReceipt(receipt("SALES_ENQUIRY"))).rejects.toThrow(/Service and parts register/);
    await receipts.createReceipt(receipt("SERVICE_PARTS"));
    const paid = await service.getCounterSale(sale.id);
    expect(paid.invoice).toMatchObject({ outstandingAmount: 0, status: "Paid" });
    // Receipted bills can no longer be cancelled.
    await expect(service.cancelCounterSale(sale.id, "late", user.id)).rejects.toThrow(/receipts/);
  });

  it("lists the selling branch's active staff as sales executives and records the one chosen", async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "GeneralStoreManager" } });
    const other = await prisma.branch.create({ data: { name: `Other Sale ${run}` } });
    const staff = (first: string, branchId: string, isActive = true) =>
      prisma.user.create({
        data: { email: `${first.toLowerCase()}.${run}@test.local`, passwordHash: "x", firstName: first, lastName: "Exec", roleId: role.id, branchId, isActive },
      });
    const clerk = await staff("Christopher", cpd.id);
    const left = await staff("Leaver", cpd.id, false);
    const elsewhere = await staff("Elsewhere", other.id);

    const ids = (await service.listSalesExecutives(cpd.id)).map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining([user.id, clerk.id]));
    expect(ids).not.toContain(left.id);
    expect(ids).not.toContain(elsewhere.id);

    const part = await prisma.sparePart.create({
      data: { partCode: `EXE${run}`, partNumber: `EXE${run}`, name: "WIPER BLADE", unitPrice: 2000, retailRate: 3000, taxable: true },
    });
    await prisma.inventoryStock.create({ data: { branchId: cpd.id, partId: part.id, quantity: 2 } });
    const order = await service.createOrder(
      { branchId: cpd.id, customerId: customer.id, pick: true, lines: [{ partId: part.id, quantity: 2 }] },
      user.id,
    );
    const chosen = await service.createCounterSale(
      { branchId: cpd.id, customerId: customer.id, salesExecutiveId: clerk.id, lines: [{ orderLineId: order.lines[0].id, quantity: 1 }] },
      user.id,
    );
    expect(chosen.salesExecutive?.id).toBe(clerk.id);
    // Without a choice, the user who bills is the sales executive.
    const defaulted = await service.createCounterSale(
      { branchId: cpd.id, customerId: customer.id, lines: [{ orderLineId: order.lines[0].id, quantity: 1 }] },
      user.id,
    );
    expect(defaulted.salesExecutive?.id).toBe(user.id);
    await expect(
      service.createCounterSale(
        { branchId: cpd.id, customerId: customer.id, salesExecutiveId: left.id, lines: [{ orderLineId: order.lines[0].id, quantity: 1 }] },
        user.id,
      ),
    ).rejects.toThrow(/active sales executive/);
  });

  it("bills parts without a CPO on tax form X (transfer without VAT), as Lagos billed group units", async () => {
    // Legacy Lagos bill 2025000012: 20 x DIESEL ENGINE OIL 15W40 at 7,050 to Allen 5, form X, no VAT = 141,000.
    const dieselOil = await prisma.sparePart.create({
      data: { partCode: `DEO${run}`, partNumber: `DEO${run}`, name: "DIESEL ENGINE OIL - 15W40", unitPrice: 5000, retailRate: 7050, taxable: true, partType: "O" },
    });
    await prisma.inventoryStock.create({ data: { branchId: cpd.id, partId: dieselOil.id, quantity: 25, reservedQuantity: 2 } });

    // 25 on hand, 2 reserved for someone else: only 23 free.
    await expect(
      service.createCounterSale({ branchId: cpd.id, customerId: customer.id, parts: [{ partId: dieselOil.id, quantity: 24 }] }, user.id),
    ).rejects.toThrow(/Only 23 of/);

    const sale = await service.createCounterSale(
      { branchId: cpd.id, customerId: customer.id, taxForm: "TRANSFER_WITHOUT_VAT", parts: [{ partId: dieselOil.id, quantity: 20 }] },
      user.id,
    );
    expect(sale.taxForm).toBe("TRANSFER_WITHOUT_VAT");
    expect(sale.invoice).toMatchObject({ partsTotal: 141000, vatAmount: 0, total: 141000, outstandingAmount: 141000, notes: "Counter sale" });
    expect(sale.invoice.lines.map((l) => [l.quantity, l.rate, l.vatPercent, l.customerOrderLine])).toEqual([[20, 7050, 0, null]]);
    expect(await stockOf(dieselOil.id)).toMatchObject({ quantity: 5, reservedQuantity: 2 });

    // The same taxable part on a VAT sale (form L, the default) carries 7.5% VAT.
    const vatSale = await service.createCounterSale({ branchId: cpd.id, customerId: customer.id, parts: [{ partId: dieselOil.id, quantity: 1 }] }, user.id);
    expect(vatSale.taxForm).toBe("VAT_SALE");
    expect(vatSale.invoice).toMatchObject({ partsTotal: 7050, vatAmount: 528.75, total: 7570 });

    // Datewise register and annexure: a block per tax form, VAT sales first.
    const { PartsReportService } = require("../parts-report/partsReport.service");
    const reports = new PartsReportService();
    // The Lagos date, as documents are dated (the UTC date is a day behind between midnight and 1am in Lagos).
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
    const filters = { from: today, to: today, branchId: cpd.id };
    const daily = await reports.run("counter-sales-summary", { ...filters, option: "DAY" });
    expect(daily.rows.map((r: { group: string }) => r.group)).toEqual(["Sales (VAT)", "Transfers without VAT (TRNSFR WO/V)"]);
    expect(daily.rows[1]).toMatchObject({ bills: 1, gross: 141000, vat: 0, net: 141000 });
    const annexure = await reports.run("counter-sales-tax-annexure", filters);
    const transfers = annexure.rows.filter((r: { group: string }) => r.group.startsWith("Transfers"));
    expect(transfers.map((r: { billNumber: string }) => r.billNumber)).toEqual([sale.invoice.invoiceNumber]);
    expect(annexure.rows[annexure.rows.length - 1].group).toBe("Transfers without VAT (TRNSFR WO/V)");

    // Cancelling a bill with no CPO puts the stock back and touches no order.
    const cancelled = await service.cancelCounterSale(sale.id, "Raised in error", user.id);
    expect(cancelled.invoice.status).toBe("Cancelled");
    expect(await stockOf(dieselOil.id)).toMatchObject({ quantity: 24, reservedQuantity: 2 });
  });

  it("charges legacy trade discount and handling on the bill, its return and the reports", async () => {
    // Handling default: the branch's Part Category Master handling % (Lagos: 9% on category C).
    const category = await prisma.partCategory.create({ data: { code: `H${run}`.slice(0, 10), description: "GENERAL PARTS" } });
    await prisma.partCategoryBranchSetting.create({ data: { categoryCode: category.code, branchId: cpd.id, handlingPercent: 9, discountPercent: 50 } });
    expect((await service.handlingRates(cpd.id))[category.code]).toBe(9);

    // Legacy Lagos bill 2024000016: 1 x 674,397.51, trade discount 8%, cash discount 22.2%, handling 9% = 565,610.
    const brake = await prisma.sparePart.create({
      data: { partCode: `954${run}`, partNumber: `954${run}`, name: "BRAKE ACTUATOR ASSY", unitPrice: 400000, retailRate: 674397.51, taxable: true, priceCategoryCode: category.code },
    });
    await prisma.inventoryStock.create({ data: { branchId: cpd.id, partId: brake.id, quantity: 1 } });
    const sale = await service.createCounterSale(
      {
        branchId: cpd.id,
        customerId: customer.id,
        cashDiscountPercent: 22.2,
        parts: [{ partId: brake.id, quantity: 1, tradeDiscountPercent: 8, handlingPercent: 9 }],
      },
      user.id,
    );
    expect(sale.invoice).toMatchObject({
      partsTotal: 674397.51,
      tradeDiscountAmount: 53951.8,
      partsDiscountAmount: 137738.95,
      handlingAmount: 43443.61,
      vatAmount: 39461.28,
      total: 565610,
    });
    expect(sale.invoice.lines[0]).toMatchObject({ tradeDiscountPercent: 8, handlingPercent: 9, amount: 674397.51 });

    // Registers carry the same amounts (no longer zero placeholders).
    const { PartsReportService } = require("../parts-report/partsReport.service");
    const reports = new PartsReportService();
    // The Lagos date, as documents are dated (the UTC date is a day behind between midnight and 1am in Lagos).
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
    const bills = await reports.run("counter-sales", { from: today, to: today, branchId: cpd.id, option: "BILLS" });
    expect(bills.rows.find((r: { billNumber: string }) => r.billNumber === sale.invoice.invoiceNumber)).toMatchObject({
      tradeDiscount: 53951.8,
      discount: 137738.95,
      handling: 43443.61,
      vat: 39461.28,
      net: 565610,
    });

    // The return reverses the line with the same percentages: the full credit.
    const returned = await service.createReturn(sale.id, { lines: [{ invoiceLineId: sale.invoice.lines[0].id, quantity: 1 }] }, user.id);
    expect(returned.returns[0]).toMatchObject({ tradeDiscountAmount: 53951.8, handlingAmount: 43443.61, total: 565610 });
  });
});
