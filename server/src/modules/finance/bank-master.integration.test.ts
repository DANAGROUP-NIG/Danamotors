// Supply only a migrated disposable database.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { BankMasterService } from "./bank-master.service";

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;

integration("Bank Master in PostgreSQL", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("generates codes, blocks duplicates, confirms look-alikes and keeps one bank active", async () => {
    const rollback = new Error("ROLLBACK_BANK_FIXTURES");
    const original = prisma.$transaction.bind(prisma);
    await expect(
      original(async (tx) => {
        const spy = jest
          .spyOn(prisma, "$transaction")
          .mockImplementation(((callback: (client: Prisma.TransactionClient) => Promise<unknown>) => callback(tx)) as typeof prisma.$transaction);
        // list() and listWithUsage() read outside a transaction: send them to the rolled-back one.
        const reads = [
          jest.spyOn(prisma.bank, "findMany").mockImplementation(tx.bank.findMany.bind(tx.bank) as typeof prisma.bank.findMany),
          jest.spyOn(prisma.receipt, "groupBy").mockImplementation(tx.receipt.groupBy.bind(tx.receipt) as never),
        ];
        try {
          await tx.bank.updateMany({ data: { active: false } });
          const service = new BankMasterService();
          const zCodes = (await tx.bank.findMany({ where: { code: { startsWith: "Q" } } })).length;
          const first = await service.create({ name: "Quorum Test Bank PLC", accountNumber: "1234567890" });
          expect(first.code).toBe(`Q${String(zCodes + 1).padStart(4, "0")}`);
          await expect(service.create({ name: "QUORUM TEST", accountNumber: "1234567890" })).rejects.toMatchObject({ code: "BANK_DUPLICATE" });
          await expect(service.create({ name: "Quorum Test Bank", accountNumber: "0987654321" })).rejects.toMatchObject({ code: "BANK_SIMILAR" });
          const second = await service.create({ name: "Quorum Test Bank", accountNumber: "0987654321", confirmSimilar: true });
          expect(second.code).toBe(`Q${String(zCodes + 2).padStart(4, "0")}`);
          await service.update(second.id, { active: false });
          await expect(service.update(first.id, { active: false })).rejects.toThrow("Keep at least one active bank");
          expect((await service.list()).map((bank) => bank.id)).toEqual([first.id]);
          expect((await service.list(true)).map((bank) => bank.id)).toEqual(expect.arrayContaining([first.id, second.id]));
          const usage = await service.listWithUsage();
          expect(usage.find((bank) => bank.id === first.id)).toMatchObject({ receiptCount: 0, lastUsedAt: null });
        } finally {
          spy.mockRestore();
          reads.forEach((read) => read.mockRestore());
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });
});
