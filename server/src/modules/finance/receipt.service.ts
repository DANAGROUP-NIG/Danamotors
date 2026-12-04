import { reportEnd, reportStart } from './party-report';
import { invoiceStatus, lagosDay } from './credit-terms';
import { createHash } from 'crypto';
import { createReceiptSchema } from './finance.validation';
import { money, sumMoney } from './money';
import { Prisma } from '@prisma/client';
import prisma from '../../prisma/client';
import { JOB_CARD_TRANSACTION } from '../../shared/job-card-transaction';
import { AppError, BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/appError';
import { nextDocumentNumber } from './document-number';
import { recalculateReceiptAllocations } from './receipt-allocation';
import { lockParty, withPartyTransaction } from './party-account.service';
import { advanceReceiptDateLimit, lockAdvanceJob, prepareJobAdvance } from './job-advance';
import { followJobOwners } from '../service/job-stage.writer';

type ReceiptAllocationInput = { invoiceId: string; amount: number };
type ReceiptMode = 'POS' | 'BANK_TRANSFER' | 'CHEQUE' | 'CASH';
type ReceiptCategory = 'SERVICE_PARTS' | 'SALES_ENQUIRY';


async function lockInvoices(transaction: Prisma.TransactionClient, invoiceIds: string[]) {
  const ids = [...new Set(invoiceIds)].sort();
  if (ids.length === 0) return [];
  await transaction.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM "Invoice" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`,
  );
  return transaction.invoice.findMany({ where: { id: { in: ids } }, include: { jobCard: { select: { branchId: true } }, customer: { select: { branchId: true } }, counterSale: { select: { id: true } } } });
}

async function updateInvoiceBalance(
  transaction: Prisma.TransactionClient,
  invoiceId: string,
  outstandingAmount: number,
  total: number,
  dueDate?: Date | null,
) {
  const balance = money(Math.max(outstandingAmount, 0));
  await transaction.invoice.update({
    where: { id: invoiceId },
    data: {
      outstandingAmount: balance,
      status: invoiceStatus(balance, total, dueDate),
    },
  });
}

export type ReceiptRegisterMode = 'ALL' | 'CASH' | 'BANK' | 'CHEQUE' | 'POS' | 'BANK_TRANSFER';

/**
 * Legacy Cash/Bank Flow date-wise and month-wise: receipts and amount per Lagos calendar day or month,
 * in date order, with the amount by mode. Money in only: payments and expenses are in Tally.
 */
export function summariseReceipts(receipts: { issuedAt: Date; amount: number; mode: string }[], by: 'DAY' | 'MONTH') {
  const periods = new Map<string, { period: string; count: number; amount: number; byMode: Record<string, number> }>();
  for (const receipt of receipts) {
    const day = receipt.issuedAt.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
    const period = by === 'DAY' ? day : day.slice(0, 7);
    const row = periods.get(period) ?? { period, count: 0, amount: 0, byMode: {} };
    row.count += 1;
    row.amount = money(row.amount + receipt.amount);
    row.byMode[receipt.mode] = money((row.byMode[receipt.mode] ?? 0) + receipt.amount);
    periods.set(period, row);
  }
  return [...periods.values()].sort((a, b) => (a.period < b.period ? -1 : 1));
}

export class ReceiptService {
  async listBanks() {
    return prisma.bank.findMany({ where: { active: true }, orderBy: { name: 'asc' } });
  }

  async createReceipt(input: {
    advanceJobCardId?: string;
    customerId: string;
    branchId?: string;
    idempotencyKey?: string;
    chequeNumber?: string;
    chequeDate?: string;
    issuedById: string;
    mode: ReceiptMode;
    category: ReceiptCategory;
    bankId?: string;
    amount: number;
    reference?: string;
    narration?: string;
    issuedAt?: string;
    allocations: ReceiptAllocationInput[];
  }) {
    const { issuedById, ...body } = input;
    const validated = createReceiptSchema.parse({ body }).body;
    if (validated.advanceJobCardId && validated.issuedAt && lagosDay(new Date(validated.issuedAt)) > lagosDay(new Date())) throw new BadRequestError('A job advance cannot be dated in the future');
    input = { ...validated, issuedById };
    const requestHash = createHash('sha256').update(JSON.stringify({ ...validated, issuedById, allocations: [...validated.allocations].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)) })).digest('hex');

    for (let attempt = 0; ; attempt += 1) {
      try {
      const saved = await prisma.$transaction(async (transaction) => {
        if (input.idempotencyKey) {
          // Serialize retries before checking or changing any invoice balance.
          await transaction.$queryRaw(Prisma.sql`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`);
          const existing = await transaction.receipt.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { allocations: { where: { reversedAt: null }, include: { invoice: true, debitNote: true } }, bank: true, customer: true } });
          if (existing) {
            if (existing.requestHash !== requestHash) throw new ConflictError('This receipt request was already used with different details');
            return existing;
          }
        }
        const customer = await lockParty(transaction, input.customerId);
        if (!customer || customer.mergedIntoId) throw new NotFoundError('Customer not found');
        const branchId = input.branchId ?? customer.branchId;
        if (!branchId || !(await transaction.branch.findFirst({ where: { id: branchId, isActive: true } }))) throw new BadRequestError('Select an active receiving branch');
        if (input.bankId) {
          const bank = await transaction.bank.findFirst({ where: { id: input.bankId, active: true } });
          if (!bank) throw new BadRequestError('Select an active receiving bank');
        }
        const advanceSnapshot = input.advanceJobCardId
          ? await prepareJobAdvance(transaction, input.advanceJobCardId, customer.id, branchId, input.amount)
          : undefined;
        const invoiceIds = input.allocations.map((item) => item.invoiceId);
        const invoices = await lockInvoices(transaction, invoiceIds);
        if (invoices.length !== new Set(invoiceIds).size) throw new NotFoundError('One or more invoices were not found');
        const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
        let allocatedAmount = 0;
        for (const allocation of input.allocations) {
          const invoice = invoiceById.get(allocation.invoiceId!)!;
          // reportBranchId is the bill's own branch (e.g. CPD for a counter sale), set when it was created.
          if ((invoice.reportBranchId ?? invoice.jobCard?.branchId ?? invoice.customer.branchId) !== branchId) throw new BadRequestError('Allocated bills must belong to the receiving branch');
          if (invoice.customerId !== customer.id) throw new BadRequestError('All allocated invoices must belong to the selected customer');
          if (['CANCELLED', 'CANCELED', 'VOID'].includes(invoice.status.toUpperCase())) {
            throw new BadRequestError(`Invoice ${invoice.invoiceNumber} is cancelled`);
          }
          if (allocation.amount > invoice.outstandingAmount + 0.000001) {
            throw new ConflictError(`Allocation exceeds the outstanding amount for invoice ${invoice.invoiceNumber}`);
          }
          allocatedAmount = sumMoney([allocatedAmount, allocation.amount]);
        }
        // Job bills and CPD counter-sale (parts) bills are both legacy "Service and Parts" receipts.
        const servicePartsBill = (id: string) => { const invoice = invoiceById.get(id)!; return Boolean(invoice.jobCardId || invoice.counterSale); };
        if (input.allocations.some((allocation) => servicePartsBill(allocation.invoiceId!)) && input.category !== 'SERVICE_PARTS') {
          throw new BadRequestError('Receipts allocated to job bills or counter-sale bills belong to the Service and parts register');
        }
        if (allocatedAmount > input.amount + 0.000001) {
          throw new BadRequestError('Receipt allocations cannot exceed the receipt amount');
        }

        const receiptNumber = await nextDocumentNumber(transaction, 'RECEIPT', input.issuedAt ? new Date(input.issuedAt) : new Date());
        const receipt = await transaction.receipt.create({
          data: {
            receiptNumber,
            advanceJobCardId: input.advanceJobCardId,
            advanceSnapshot,
            branchId,
            idempotencyKey: input.idempotencyKey,
            requestHash,
            chequeNumber: input.chequeNumber,
            chequeDate: input.chequeDate ? new Date(`${input.chequeDate}T00:00:00.000Z`) : undefined,
            customerId: customer.id,
            issuedById: input.issuedById,
            mode: input.mode,
            category: input.category,
            bankId: input.bankId,
            amount: money(input.amount),
            reference: input.reference || (input.mode === 'POS' ? 'POS' : input.mode === 'BANK_TRANSFER' ? '0' : undefined),
            advanceAmount: money(input.amount - allocatedAmount),
            notes: input.narration,
            issuedAt: input.issuedAt ? new Date(input.issuedAt) : undefined,
            allocations: { createMany: { data: input.allocations.map(allocation => ({ ...allocation, adjustedAt: input.issuedAt ? new Date(input.issuedAt) : new Date() })) } },
          },
          include: { allocations: { where: { reversedAt: null }, include: { invoice: true, debitNote: true } }, bank: true, customer: true },
        });

        for (const allocation of input.allocations) {
          const invoice = invoiceById.get(allocation.invoiceId!)!;
          await updateInvoiceBalance(transaction, invoice.id, invoice.outstandingAmount - allocation.amount, invoice.total, invoice.dueDate);
        }
        await transaction.auditLog.create({ data: { userId: input.issuedById, action: 'RECEIPT_CREATED', details: JSON.stringify({ receiptId: receipt.id, customerId: customer.id, amount: receipt.amount, advanceAmount: receipt.advanceAmount, allocations: input.allocations }) } });
        // Return invoice balances after their updates, not the pre-payment snapshot.
        return { ...receipt, allocations: receipt.allocations.map((allocation) => {
          const original = invoiceById.get(allocation.invoiceId!)!;
          const balance = money(original.outstandingAmount - allocation.amount);
          return { ...allocation, invoice: { ...allocation.invoice, outstandingAmount: balance, status: invoiceStatus(balance, original.total, original.dueDate) } };
        }) };
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        ...(input.advanceJobCardId ? JOB_CARD_TRANSACTION : { maxWait: 5000, timeout: 15000 }),
      });
      // An advance paid in full, or a job bill paid, hands the job back to the service advisor.
      await followJobOwners([saved.advanceJobCardId, ...saved.allocations.map((allocation) => allocation.invoice?.jobCardId)], input.issuedById ?? null);
      return saved;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034' && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt + Math.floor(Math.random() * 100)));
          continue;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2028', 'P2024', 'P2034'].includes(error.code)) {
          throw new AppError('The database is busy. Retry this receipt with the same details; its request key prevents duplicate payment.', 503);
        }
        throw error;
      }
    }
  }

  async getReceipt(id: string) {
    const receipt = await prisma.receipt.findUnique({
      where: { id },
      include: {
        branch: { select: { name: true } },
        customer: true,
        bank: true,
        issuedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
        allocations: { where: { reversedAt: null }, include: { invoice: { include: { jobCard: true } }, debitNote: true } },
        editLogs: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!receipt) throw new NotFoundError('Receipt not found');
    return receipt;
  }

  async listReceipts(params: {
    branchId?: string;
    customerId?: string;
    from?: string;
    to?: string;
    category?: 'ALL' | 'SERVICE_PARTS' | 'SALES_ENQUIRY';
    mode?: ReceiptRegisterMode;
    bankId?: string;
    summary?: 'NONE' | 'DAY' | 'MONTH';
  }) {
    const where: Prisma.ReceiptWhereInput = { status: { not: 'CANCELLED' } };
    if (params.customerId) where.customerId = params.customerId;
    if (params.branchId) where.branchId = params.branchId;
    // Lagos calendar days, as the day/month summary and the other finance reports use.
    if (params.from || params.to) {
      where.issuedAt = {};
      if (params.from) where.issuedAt.gte = reportStart(params.from);
      if (params.to) where.issuedAt.lt = reportEnd(params.to);
    }
    if (params.category === 'SERVICE_PARTS') {
      where.category = 'SERVICE_PARTS';
    } else if (params.category === 'SALES_ENQUIRY') {
      where.category = 'SALES_ENQUIRY';
    }
    // Legacy Cash/Bank Flow: Cash, Bank (every mode but cash), or one mode.
    if (params.mode === 'CASH') where.mode = 'CASH';
    else if (params.mode === 'BANK') where.mode = { not: 'CASH' };
    else if (params.mode && params.mode !== 'ALL') where.mode = params.mode;
    if (params.bankId) where.bankId = params.bankId;

    const receipts = await prisma.receipt.findMany({
      where,
      include: {
        customer: { select: { id: true, firstName: true, lastName: true, companyName: true, branchId: true } },
        bank: true,
        allocations: { where: { reversedAt: null }, include: { invoice: { select: { id: true, invoiceNumber: true, jobCardId: true } }, debitNote: { select: { number: true } } } },
        issuedBy: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: [{ issuedAt: 'desc' }, { receiptNumber: 'desc' }],
    });
    const totalsByMode = receipts.reduce<Record<string, number>>((totals, receipt) => {
      totals[receipt.mode] = money((totals[receipt.mode] ?? 0) + receipt.amount);
      return totals;
    }, {});
    return {
      receipts,
      totalsByMode,
      grandTotal: money(receipts.reduce((sum, receipt) => sum + receipt.amount, 0)),
      summary: params.summary === 'DAY' || params.summary === 'MONTH' ? summariseReceipts(receipts, params.summary) : null,
    };
  }

  async updateReceipt(id: string, input: { amount?: number; narration?: string; editedById: string }) {
    return withPartyTransaction(async (transaction) => {
      const owner = await transaction.receipt.findUnique({ where: { id }, select: { customerId: true } });
      if (!owner) throw new NotFoundError('Receipt not found');
      await lockParty(transaction, owner.customerId);
      await transaction.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM "Receipt" WHERE id = ${id} FOR UPDATE`);
      const receipt = await transaction.receipt.findUnique({
        where: { id },
        include: { allocations: { where: { reversedAt: null }, orderBy: { createdAt: 'asc' } } },
      });
      if (!receipt) throw new NotFoundError('Receipt not found');
      if (receipt.status !== 'ACTIVE') throw new BadRequestError('Only active receipts can be edited');
      if (receipt.advanceJobCardId) throw new ConflictError('Job advance receipts cannot be edited; reverse and reissue the receipt to preserve its payment history');
      if (receipt.tallyPostedAt || await transaction.tallyPostingLog.findFirst({ where: { documentType: 'RECEIPT', documentId: id, status: { in: ['EXPORTED', 'POSTED'] } } })) {
        throw new BadRequestError('A receipt exported or posted to Tally cannot be edited');
      }
      const changedAt = new Date();
      const oldAmount = receipt.amount;
      const oldNarration = receipt.notes;
      const newAmount = money(input.amount ?? oldAmount);
      const newNarration = input.narration ?? oldNarration;
      if (newAmount <= 0) throw new BadRequestError('Receipt amount must be positive');
      await transaction.auditLog.create({ data: { userId: input.editedById, action: 'RECEIPT_UPDATED', createdAt: changedAt, details: JSON.stringify({ receiptId: id, oldAmount, newAmount, oldNarration, newNarration }) } });
      await transaction.tallyPostingLog.updateMany({
        where: { documentType: 'RECEIPT', documentId: id, status: 'EXPORTED' },
        data: { status: 'INVALIDATED' },
      });
      if (newAmount === oldAmount) {
        await transaction.receiptEditLog.create({ data: { receiptId: id, editedById: input.editedById, oldAmount, newAmount, oldNarration, newNarration, createdAt: changedAt } });
        return transaction.receipt.update({ where: { id }, data: { notes: newNarration }, include: { allocations: { where: { reversedAt: null }, include: { invoice: true, debitNote: true } }, bank: true, customer: true } });
      }
      if (receipt.allocations.some(allocation => allocation.batchId)) throw new ConflictError('Reverse later adjustment batches before changing this receipt amount');
      const invoiceIds = receipt.allocations.map((allocation) => allocation.invoiceId!);
      const invoices = await lockInvoices(transaction, invoiceIds);
      const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));

      for (const allocation of receipt.allocations) {
        const invoice = invoiceById.get(allocation.invoiceId!);
        if (!invoice) throw new ConflictError('An allocated invoice no longer exists');
        await updateInvoiceBalance(transaction, invoice.id, invoice.outstandingAmount + allocation.amount, invoice.total, invoice.dueDate);
      }
      await transaction.receiptAllocation.updateMany({ where: { receiptId: id, reversedAt: null }, data: { reversedAt: changedAt } });

      const allocationPlan = recalculateReceiptAllocations(newAmount, receipt.allocations.map((allocation) => {
        const invoice = invoiceById.get(allocation.invoiceId!)!;
        return { invoiceId: allocation.invoiceId!, amount: allocation.amount, outstandingAmount: invoice.outstandingAmount };
      }));
      for (const allocation of allocationPlan.allocations) {
        const invoice = invoiceById.get(allocation.invoiceId!)!;
        const previousAmount = receipt.allocations.find((item) => item.invoiceId === allocation.invoiceId)!.amount;
        const available = money(invoice.outstandingAmount + previousAmount);
        await transaction.receiptAllocation.create({ data: { receiptId: id, invoiceId: invoice.id, amount: allocation.amount, adjustedAt: changedAt } });
        await updateInvoiceBalance(transaction, invoice.id, available - allocation.amount, invoice.total, invoice.dueDate);
      }

      await transaction.receiptEditLog.create({
        data: { receiptId: id, editedById: input.editedById, oldAmount, newAmount, oldNarration, newNarration, createdAt: changedAt },
      });
      return transaction.receipt.update({
        where: { id },
        data: { amount: newAmount, advanceAmount: allocationPlan.advanceAmount, notes: newNarration },
        include: { allocations: { where: { reversedAt: null }, include: { invoice: true, debitNote: true } }, bank: true, customer: true },
      });
    });
  }

  async cancelReceipt(id: string, remark: string, actorId?: string) {
    if (!remark.trim()) throw new BadRequestError('A cancellation remark is required');
    const affectedJobs: Array<string | null> = [];
    const cancelled = await withPartyTransaction(async (transaction) => {
      let owner = await transaction.receipt.findUnique({ where: { id }, select: { customerId: true, advanceJobCardId: true } });
      if (!owner) throw new NotFoundError('Receipt not found');
      await lockParty(transaction, owner.customerId);
      owner = await transaction.receipt.findUnique({ where: { id }, select: { customerId: true, advanceJobCardId: true } });
      if (!owner) throw new NotFoundError('Receipt not found');
      if (owner.advanceJobCardId) {
        await lockAdvanceJob(transaction, owner.advanceJobCardId);
        const job = await transaction.jobCard.findUniqueOrThrow({ where: { id: owner.advanceJobCardId } });
        if (['IN_PROGRESS', 'In Progress', 'WAITING_PARTS', 'On Hold', 'QC', 'Quality Check', 'READY', 'Ready'].includes(job.status)) {
          const replacement = await transaction.receipt.findFirst({ where: { id: { not: id }, advanceJobCardId: job.id, status: 'ACTIVE', mode: { not: 'CHEQUE' }, advanceAmount: { gte: 0.01 }, issuedAt: { lte: advanceReceiptDateLimit() } }, select: { id: true } });
          if (!replacement) throw new ConflictError('The last advance cannot be cancelled while work is underway; record a replacement payment first');
        }
      }
      await transaction.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM "Receipt" WHERE id = ${id} FOR UPDATE`);
      const receipt = await transaction.receipt.findUnique({ where: { id }, include: { allocations: { where: { reversedAt: null } } } });
      if (!receipt) throw new NotFoundError('Receipt not found');
      if (receipt.status !== 'ACTIVE') throw new BadRequestError('Only active receipts can be cancelled');
      if (receipt.tallyPostedAt || await transaction.tallyPostingLog.findFirst({ where: { documentType: 'RECEIPT', documentId: id, status: { in: ['EXPORTED', 'POSTED'] } } })) {
        throw new BadRequestError('A receipt exported or posted to Tally cannot be cancelled');
      }
      if (receipt.allocations.some(allocation => allocation.batchId)) throw new ConflictError('Reverse later adjustment batches before cancelling this receipt');
      const changedAt = new Date();
      await transaction.tallyPostingLog.updateMany({
        where: { documentType: 'RECEIPT', documentId: id, status: 'EXPORTED' },
        data: { status: 'INVALIDATED' },
      });
      const invoices = await lockInvoices(transaction, receipt.allocations.map((allocation) => allocation.invoiceId!));
      if (receipt.advanceJobCardId && invoices.length && (invoices.some(invoice => invoice.tallyPostedAt) || await transaction.tallyPostingLog.findFirst({ where: { documentType: 'JOB_BILL', documentId: { in: invoices.map(invoice => invoice.id) }, status: { in: ['EXPORTED', 'POSTED'] } } }))) {
        throw new ConflictError('An advance applied to an exported or posted bill requires an accounting reversal before cancellation');
      }
      const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
      for (const allocation of receipt.allocations) {
        const invoice = invoiceById.get(allocation.invoiceId!);
        if (!invoice) throw new ConflictError('An allocated invoice no longer exists');
        await updateInvoiceBalance(transaction, invoice.id, invoice.outstandingAmount + allocation.amount, invoice.total, invoice.dueDate);
      }
      affectedJobs.push(receipt.advanceJobCardId, ...invoices.map((invoice) => invoice.jobCardId));
      await transaction.auditLog.create({ data: { userId: actorId, action: 'RECEIPT_CANCELLED', createdAt: changedAt, details: JSON.stringify({ receiptId: id, remark, amount: receipt.amount }) } });
      await transaction.receiptAllocation.updateMany({ where: { receiptId: id, reversedAt: null }, data: { reversedAt: changedAt } });
      return transaction.receipt.update({ where: { id }, data: { status: 'CANCELLED', cancelRemark: remark, cancelledAt: changedAt, advanceAmount: 0 } });
    });
    // A bill with money owed again goes back to the billing officer.
    await followJobOwners(affectedJobs, actorId ?? null);
    return cancelled;
  }
}
