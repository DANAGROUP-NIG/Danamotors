/**
 * Mobis MIT import and MRN posting against a real database.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 */
import type { PrismaClient } from "@prisma/client";
import type { MobisPurchaseService as ServiceType } from "./mobisPurchase.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("Mobis purchase receiving (database)", () => {
  let prisma: PrismaClient;
  let service: ServiceType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-8);
  let cpd: { id: string };
  let user: { id: string };
  let existingPart: { id: string; partNumber: string };

  const invoice = (suffix = "") => ({
    destinationBranchId: cpd.id,
    invoiceNumber: `A6EA${run}${suffix}`,
    receivedMode: "AIR" as const,
    sourceFileName: "A6EA0567A.xls",
    lines: [
      { orderNumber: "AV10K6Q01R", lineNumber: "0001", partNumber: existingPart.partNumber, partName: "CRASH PAD ASSY-MAIN", quantity: 2, unitPrice: 165.08, amount: 330.16, caseNumber: "SPD2APE00210" },
      { orderNumber: "AV10K6Q01R", lineNumber: "0002", partNumber: `66311Q${run}`, partName: "PANEL-FENDER,LH", quantity: 1, unitPrice: 94.77, amount: 94.77, caseNumber: "SPD2APE00210" },
      { orderNumber: "AV10K6Q01R", lineNumber: "0003", partNumber: `92101Q${run}`, partName: "LAMP ASSY-HEAD,LH", quantity: 3, unitPrice: 326.59, amount: 979.77, caseNumber: "SPD2APE00211" },
    ],
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    service = new (require("./mobisPurchase.service").MobisPurchaseService)();
    const role = await prisma.role.upsert({ where: { name: "GeneralStoreManager" }, update: {}, create: { name: "GeneralStoreManager" } });
    // The MIT takes Finance's conversion rate (Finance → Mobis pricing); stubbed so parallel tests don't race on it.
    jest.spyOn(require("../finance/mobis-pricing.service"), "getMobisPricing").mockResolvedValue({ conversionRate: 2700, dealerFactor: 0.616, updatedAt: null });
    cpd = await prisma.branch.create({ data: { name: `CPD Mobis ${run}` } });
    user = await prisma.user.create({
      data: { email: `mobis.${run}@test.local`, passwordHash: "x", firstName: "Store", lastName: "Test", roleId: role.id },
    });
    existingPart = await prisma.sparePart.create({
      data: { partCode: `84710Q${run}WK`, partNumber: `84710Q${run}WK`, name: "CRASH PAD ASSY-MAIN", unitPrice: 400000 },
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("refuses parts missing from Part Master unless told to ignore them", async () => {
    await expect(service.importMit(invoice("X"), user.id)).rejects.toThrow(/2 part\(s\) are not in Part Master/);
    expect(await prisma.sparePart.count({ where: { partNumber: { in: [`66311Q${run}`, `92101Q${run}`] } } })).toBe(0);
  });

  it("ignores missing parts when told to, never creates them, and leaves Part Master prices alone", async () => {
    const mit = await service.importMit({ ...invoice("I"), ignoreMissingParts: true }, user.id);
    expect(mit.lines.map((l) => l.filePartNumber)).toEqual([existingPart.partNumber]);
    expect(mit).toMatchObject({ totalQuantity: 2 });
    expect(await prisma.sparePart.count({ where: { partNumber: { in: [`66311Q${run}`, `92101Q${run}`] } } })).toBe(0);
    const part = await prisma.sparePart.findUniqueOrThrow({ where: { id: existingPart.id } });
    expect(Number(part.unitPrice)).toBe(400000);
    await service.cancelMit(mit.id, user.id);
  });

  it("imports the invoice once its parts are in Part Master", async () => {
    for (const [partNumber, name] of [[`66311Q${run}`, "PANEL-FENDER,LH"], [`92101Q${run}`, "LAMP ASSY-HEAD,LH"]]) {
      await prisma.sparePart.create({ data: { partCode: partNumber, partNumber, name, unitPrice: 1 } });
    }
    const mit = await service.importMit(invoice(), user.id);
    expect(mit).toMatchObject({
      vendor: "MOBIS",
      status: "IN_TRANSIT",
      conversionRate: 2700,
      receivedMode: "AIR",
      totalQuantity: 6,
      totalCases: 2,
    });
    expect(mit.totalAmount).toBeCloseTo(1404.7, 2);
    expect(mit.lines.map((l) => l.filePartNumber)).toEqual([existingPart.partNumber, `66311Q${run}`, `92101Q${run}`]);
    const lamp = await prisma.sparePart.findUniqueOrThrow({ where: { partNumber_partFlag: { partNumber: `92101Q${run}`, partFlag: "O" } } });
    expect(Number(lamp.unitPrice)).toBe(1);
  });

  it("does not import the same invoice twice", async () => {
    await expect(service.importMit(invoice(), user.id)).rejects.toThrow(/already imported/);
  });

  it("refuses a Mobis invoice already on a migrated MIT saved under legacy's Mobis name", async () => {
    // Migrated MITs carry "MOBIS PARTS MIDDLE EAST", new ones "MOBIS": one vendor (found on the migrated data, 2026-12-23).
    await prisma.materialInTransit.create({
      data: { mitNumber: `L${run}`, destinationBranchId: cpd.id, vendor: "MOBIS PARTS MIDDLE EAST", invoiceNumber: `C6KA${run}`, status: "RECEIVED" },
    });
    await expect(service.importMit({ ...invoice(), invoiceNumber: `c6ka${run}` }, user.id)).rejects.toThrow(`Mobis invoice c6ka${run} was already imported as MIT L${run}`);
  });

  it("generates one MRN, posts accepted stock to CPD and records damaged and short", async () => {
    const [mitRow] = await service.listMobisMits({ search: `A6EA${run}` });
    const mit = await service.getMobisMit(mitRow.id);
    const [crashPad, fender, lamp] = mit.lines;

    const done = await service.createMrn(mit.id, user.id, {
      lines: [
        { mitLineId: crashPad.id, receivedQuantity: 2 },
        { mitLineId: fender.id, receivedQuantity: 0, damagedQuantity: 1 },
        { mitLineId: lamp.id, receivedQuantity: 2 },
      ],
    });
    expect(done.status).toBe("RECEIVED");
    expect(done.mrns[0]).toMatchObject({ taxForm: "P", conversionRate: 2700, totalReceived: 4, totalDamaged: 1, totalShort: 1 });
    // 2 x 165.08 x 2700 + 2 x 326.59 x 2700
    expect(done.mrns[0].totalValue).toBeCloseTo(891432 + 1763586, 2);

    const stock = await prisma.inventoryStock.findMany({ where: { branchId: cpd.id }, include: { part: true } });
    const qty = Object.fromEntries(stock.map((s) => [s.part.partNumber, s.quantity]));
    expect(qty).toEqual({ [existingPart.partNumber]: 2, [`92101Q${run}`]: 2 });
    const txns = await prisma.stockTransaction.findMany({ where: { referenceId: done.mrns[0].id } });
    expect(txns.map((t) => [t.type, t.quantity]).sort()).toEqual([["RECEIVED", 2], ["RECEIVED", 2]]);

    await expect(service.createMrn(mit.id, user.id)).rejects.toThrow(/Cannot generate an MRN/);
    await expect(service.cancelMit(mit.id, user.id)).rejects.toThrow(/already has MRN/);
  });

  it("posts stock only once when two MRN requests race", async () => {
    const mit = await service.importMit(invoice("R"), user.id);
    const results = await Promise.allSettled([service.createMrn(mit.id, user.id), service.createMrn(mit.id, user.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lamp = await prisma.inventoryStock.findFirstOrThrow({ where: { branchId: cpd.id, part: { partNumber: `92101Q${run}` } } });
    expect(lamp.quantity).toBe(2 + 3);
  });

  it("cancels an MIT before its MRN, which allows re-importing the invoice", async () => {
    const mit = await service.importMit(invoice("C"), user.id);
    const cancelled = await service.cancelMit(mit.id, user.id, "Wrong file");
    expect(cancelled.status).toBe("CANCELLED");
    const again = await service.importMit(invoice("C"), user.id);
    expect(again.status).toBe("IN_TRANSIT");
  });

  it("cancels an MRN: stock back out, MIT back in transit, received again on a new MRN (legacy status C)", async () => {
    const mit = await service.importMit(invoice("M"), user.id);
    const [crashPad, fender, lamp] = mit.lines;
    const stockOf = async (partId: string) =>
      (await prisma.inventoryStock.findUnique({ where: { branchId_partId: { branchId: cpd.id, partId } } }))?.quantity ?? 0;
    const startLamp = await stockOf(lamp.partId);

    // Keyed wrongly: one lamp short, fender damaged.
    const first = await service.createMrn(mit.id, user.id, {
      lines: [
        { mitLineId: crashPad.id, receivedQuantity: 2 },
        { mitLineId: fender.id, receivedQuantity: 0, damagedQuantity: 1 },
        { mitLineId: lamp.id, receivedQuantity: 2 },
      ],
    });
    const wrong = first.mrns[0];
    expect(wrong.discrepancyStatus).toBe("PENDING");

    await expect(service.cancelMrn(wrong.id, user.id, "  ")).rejects.toThrow(/reason/);
    const back = await service.cancelMrn(wrong.id, user.id, "Quantities keyed wrongly");
    expect(back.status).toBe("IN_TRANSIT");
    expect(back.mrns).toHaveLength(0);
    expect(back.lines.every((l) => l.receivedQuantity === 0 && l.damagedQuantity === 0 && l.shortQuantity === 0)).toBe(true);
    expect(back.cancelledMrns).toHaveLength(1);
    expect(back.cancelledMrns[0]).toMatchObject({
      mrnNumber: wrong.mrnNumber,
      cancelReason: "Quantities keyed wrongly",
      cancelledById: user.id,
      mitId: null,
      cancelledMitId: mit.id,
      discrepancyStatus: null,
    });
    expect(await stockOf(lamp.partId)).toBe(startLamp);
    const reversals = await prisma.stockTransaction.findMany({ where: { referenceId: wrong.id } });
    expect(reversals.map((t) => t.quantity).sort()).toEqual([-2, -2, 2, 2]);
    await expect(service.cancelMrn(wrong.id, user.id, "again")).rejects.toThrow(/already cancelled/);

    // Received again, correctly, on a new MRN.
    const second = await service.createMrn(mit.id, user.id);
    expect(second.status).toBe("RECEIVED");
    expect(second.mrns[0].mrnNumber).not.toBe(wrong.mrnNumber);
    expect(second.mrns[0]).toMatchObject({ totalReceived: 6, totalDamaged: 0, totalShort: 0 });
    expect(await stockOf(lamp.partId)).toBe(startLamp + 3);
  });

  it("refuses to cancel an MRN once part of its stock has been used", async () => {
    const mit = await service.importMit(invoice("U"), user.id);
    const done = await service.createMrn(mit.id, user.id);
    const lamp = mit.lines[2];
    // Everything of this part left at CPD goes out, so the MRN's 3 are no longer all there.
    await prisma.inventoryStock.update({ where: { branchId_partId: { branchId: cpd.id, partId: lamp.partId } }, data: { quantity: 1 } });
    await expect(service.cancelMrn(done.mrns[0].id, user.id, "Too late")).rejects.toThrow(/fewer than 3 are left in stock/);
    const still = await service.getMobisMit(mit.id);
    expect(still.status).toBe("RECEIVED");
    expect(still.mrns[0]?.cancelledAt).toBeNull();
  });

  it("receives the other lines of a partly received (legacy) MIT on a further MRN", async () => {
    const mit = await service.importMit(invoice("P"), user.id);
    const [crashPad, fender, lamp] = mit.lines;
    const first = await service.createMrn(mit.id, user.id, {
      lines: [
        { mitLineId: crashPad.id, receivedQuantity: 2 },
        { mitLineId: fender.id, receivedQuantity: 0 },
        { mitLineId: lamp.id, receivedQuantity: 0 },
      ],
    });
    // As the loader brings in a legacy MIT whose fender and lamp never came on its MRN: those lines stay open.
    await prisma.materialInTransitLine.updateMany({ where: { id: { in: [fender.id, lamp.id] } }, data: { shortQuantity: 0 } });
    await prisma.materialInTransit.update({ where: { id: mit.id }, data: { status: "PARTIALLY_RECEIVED" } });
    await expect(service.cancelMit(mit.id, user.id)).rejects.toThrow(/already has MRN/);

    const rest = await service.createMrn(mit.id, user.id, {
      lines: [
        { mitLineId: fender.id, receivedQuantity: 1 },
        { mitLineId: lamp.id, receivedQuantity: 2 },
      ],
    });
    expect(rest.status).toBe("RECEIVED");
    expect(rest.mrns).toHaveLength(2);
    expect(rest.mrns[1]).toMatchObject({ totalReceived: 3, totalDamaged: 0, totalShort: 1 });
    const lines = new Map(rest.lines.map((l) => [l.id, l]));
    expect(lines.get(crashPad.id)).toMatchObject({ receivedQuantity: 2, shortQuantity: 0 });
    expect(lines.get(lamp.id)).toMatchObject({ receivedQuantity: 2, shortQuantity: 1 });
    await expect(service.createMrn(mit.id, user.id)).rejects.toThrow(/RECEIVED status/);

    // Cancelling the later MRN leaves the first one live, so the MIT is partly received again.
    const back = await service.cancelMrn(rest.mrns[1].id, user.id, "Wrong store");
    expect(back.status).toBe("PARTIALLY_RECEIVED");
    expect(back.mrns.map((m) => m.id)).toEqual([first.mrns[0].id]);
    expect(back.lines.find((l) => l.id === lamp.id)).toMatchObject({ receivedQuantity: 0, shortQuantity: 0 });
  });

  it("takes another vendor's invoice on the MIT, as legacy CPD did for China Dong Feng (Finance's rate stays)", async () => {
    const dongFeng = await prisma.customer.create({
      data: { firstName: "China", lastName: "Dong Feng", companyName: `CHINA DONG FENG ${run}`, type: "VENDOR", vendorType: "IMP", branchId: cpd.id },
    });
    const local = await prisma.customer.create({
      data: { firstName: "Local", lastName: "Vendor", companyName: `LOCAL VENDOR ${run}`, type: "VENDOR", vendorType: "LOCAL", branchId: cpd.id },
    });
    const mobis = await prisma.customer.create({
      data: { firstName: "Mobis", lastName: "ME", companyName: `MOBIS PARTS MIDDLE EAST ${run}`, type: "VENDOR", vendorType: "IMP", branchId: cpd.id },
    });

    const vendors = await service.searchMitVendors(run);
    expect(vendors.map((v) => v.id).indexOf(local.id)).toBeGreaterThan(vendors.map((v) => v.id).indexOf(dongFeng.id));
    expect(vendors.find((v) => v.id === mobis.id)?.isMobis).toBe(true);

    // The same invoice number is a different invoice from another vendor.
    const mit = await service.importMit({ ...invoice(), vendorId: dongFeng.id }, user.id);
    expect(mit).toMatchObject({ vendor: `CHINA DONG FENG ${run}`, conversionRate: 2700 });
    await expect(service.importMit({ ...invoice(), vendorId: dongFeng.id }, user.id)).rejects.toThrow(/CHINA DONG FENG .* already imported/);
    // Choosing the Mobis vendor record is the same as Mobis.
    await expect(service.importMit({ ...invoice(), vendorId: mobis.id }, user.id)).rejects.toThrow(/Mobis invoice .* already imported/);
    await expect(service.importMit({ ...invoice("V"), vendorId: user.id }, user.id)).rejects.toThrow(/Vendor status/);
  });
});
