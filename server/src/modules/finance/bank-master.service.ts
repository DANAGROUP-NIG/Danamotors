import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";
import { BadRequestError, ConflictError, NotFoundError } from "../../shared/errors/appError";
import { bankCodeLetter, bankNameKey, findBankClash, nextBankCode, normaliseAccountNumber } from "./bank-master.logic";

const accountNumber = z
  .string()
  .trim()
  .max(20)
  .optional()
  .nullable()
  .transform((value) => normaliseAccountNumber(value))
  .refine((value) => value === null || /^\d{10}$/.test(value), "Account number must be the 10-digit NUBAN");

const bankBody = z
  .object({
    name: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .transform((value) => value.replace(/\s+/g, " "))
      .refine((value) => (value.match(/[A-Za-z]/g) ?? []).length >= 2, "Enter the bank's name, e.g. Zenith Bank"),
    accountNumber,
    active: z.boolean().optional(),
    /** Set after the user has seen the look-alike warning and confirmed this is a different account. */
    confirmSimilar: z.boolean().optional(),
  })
  .strict();

export const createBankSchema = z.object({ body: bankBody });
export const updateBankSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: bankBody.partial().strict(),
});
export const listBanksQuerySchema = z.object({
  query: z.object({ includeInactive: z.enum(["true", "false"]).optional() }),
});

type CreateBank = z.infer<typeof createBankSchema>["body"];
type UpdateBank = z.infer<typeof updateBankSchema>["body"];
type Client = Prisma.TransactionClient;

const bankSelect = { id: true, code: true, name: true, accountNumber: true, active: true } as const;

/**
 * Finance → Banks: the receiving banks offered on receipts (legacy Bank Master). Banks are never deleted:
 * receipts keep pointing at them, so a bank no longer used is deactivated instead.
 */
export class BankMasterService {
  /** Receipt screens: active banks only. The Receipt Register filter also needs inactive ones for old receipts. */
  async list(includeInactive = false) {
    return prisma.bank.findMany({
      where: includeInactive ? {} : { active: true },
      select: bankSelect,
      orderBy: [{ active: "desc" }, { name: "asc" }],
    });
  }

  /** The Banks page: every bank with how many live receipts use it and when it was last used. */
  async listWithUsage() {
    const [banks, usage] = await Promise.all([
      prisma.bank.findMany({ select: { ...bankSelect, createdAt: true, updatedAt: true }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
      prisma.receipt.groupBy({
        by: ["bankId"],
        where: { bankId: { not: null }, cancelledAt: null },
        _count: { _all: true },
        _max: { issuedAt: true },
      }),
    ]);
    const byBank = new Map(usage.map((row) => [row.bankId, row]));
    return banks.map((bank) => ({
      ...bank,
      receiptCount: byBank.get(bank.id)?._count._all ?? 0,
      lastUsedAt: byBank.get(bank.id)?._max.issuedAt ?? null,
    }));
  }

  async create(input: CreateBank) {
    return this.withCodeRetry(() =>
      prisma.$transaction(
        async (tx) => {
          await this.guardClash(tx, { name: input.name, accountNumber: input.accountNumber }, input.confirmSimilar);
          const letter = bankCodeLetter(input.name);
          const codes = await tx.bank.findMany({ where: { code: { startsWith: letter } }, select: { code: true } });
          return tx.bank.create({
            data: {
              code: nextBankCode(letter, codes.map((row) => row.code)),
              name: input.name,
              accountNumber: input.accountNumber,
              active: input.active ?? true,
            },
            select: bankSelect,
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  /** The code never changes: it is the bank's reference on receipts, the register and the change log. */
  async update(id: string, input: UpdateBank) {
    return prisma.$transaction(
      async (tx) => {
        const bank = await tx.bank.findUnique({ where: { id }, select: bankSelect });
        if (!bank) throw new NotFoundError("Bank not found");
        const next = {
          name: input.name ?? bank.name,
          accountNumber: input.accountNumber === undefined ? bank.accountNumber : input.accountNumber,
          active: input.active ?? bank.active,
        };
        if (next.name !== bank.name || next.accountNumber !== bank.accountNumber) {
          await this.guardClash(tx, { id, ...next }, input.confirmSimilar);
        }
        if (bank.active && !next.active) {
          const othersActive = await tx.bank.count({ where: { active: true, id: { not: id } } });
          if (othersActive === 0) {
            throw new BadRequestError("Keep at least one active bank: POS, transfer and cheque receipts need one. Add the new bank first.");
          }
        }
        return tx.bank.update({ where: { id }, data: next, select: bankSelect });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async guardClash(tx: Client, candidate: { id?: string; name: string; accountNumber: string | null }, confirmSimilar?: boolean) {
    if (!bankNameKey(candidate.name)) throw new BadRequestError("Enter the bank's name, e.g. Zenith Bank");
    const banks = await tx.bank.findMany({ select: bankSelect });
    const { duplicate, similar } = findBankClash(candidate, banks);
    if (duplicate) {
      const account = duplicate.accountNumber ? ` with account ${duplicate.accountNumber}` : " with no account number";
      throw new ConflictError(
        `${duplicate.name} (${duplicate.code})${account} is already in the list${duplicate.active ? "" : " (inactive: reactivate it instead)"}.`,
      ).withCode("BANK_DUPLICATE", { bank: duplicate });
    }
    if (similar.length && !confirmSimilar) {
      const names = similar.map((bank) => `${bank.name} (${bank.code}${bank.accountNumber ? `, ${bank.accountNumber}` : ""})`).join(", ");
      throw new ConflictError(`This looks like ${names}. Save again only if it is a different account at that bank.`).withCode(
        "BANK_SIMILAR",
        { banks: similar },
      );
    }
  }

  /** Two people adding a bank with the same letter at once: the loser retries with the next code. */
  private async withCodeRetry<T>(work: () => Promise<T>, attempts = 3): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await work();
      } catch (error) {
        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034");
        if (!retryable || attempt >= attempts) throw error;
      }
    }
  }
}
