import { ageing } from "./ageing";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import prisma from "../../prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { decideCreditRequest, getCreditDocument, listCreditRequests, raiseCreditRequest, submitDraft } from "./credit-requests.service";
import { listCreditCustomers } from "./credit-customers.service";
import { creditDocuments } from "./document-storage";
import { assertJobCredit, creditDeliveryAuthorization, recordEstimateCreditCheck } from "./estimate-credit";
import { creditExposure } from "./credit-exposure";

jest.mock("../../prisma/client", () => ({
  __esModule: true,
  default: { $transaction: jest.fn(), $queryRaw: jest.fn(), customerDocument: { findMany: jest.fn(), findUnique: jest.fn() }, estimate: { findUnique: jest.fn() } },
}));

const databaseUrl = process.env.TEST_DATABASE_URL;
const local = databaseUrl && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseUrl).hostname);

(local ? describe : describe.skip)("credit control in PostgreSQL", () => {
  let db: PrismaClient;
  beforeAll(() => { db = new PrismaClient({ datasourceUrl: databaseUrl }); });
  afterAll(async () => { if (db) await db.$disconnect(); });

  it("reviews one-time and signed credit through the services with branch-scoped results", async () => {
    const rollback = new Error("rollback request fixtures");
    try {
      await expect(db.$transaction(async tx => {
        (prisma.$transaction as jest.Mock).mockImplementation(
          (callback: (client: Prisma.TransactionClient) => Promise<unknown>) => callback(tx),
        );
        (prisma.$queryRaw as jest.Mock).mockImplementation(tx.$queryRaw.bind(tx));
        (prisma.estimate.findUnique as jest.Mock).mockImplementation(tx.estimate.findUnique.bind(tx.estimate));
        (prisma.customerDocument.findMany as jest.Mock).mockImplementation(tx.customerDocument.findMany.bind(tx.customerDocument));
        (prisma.customerDocument.findUnique as jest.Mock).mockImplementation(tx.customerDocument.findUnique.bind(tx.customerDocument));
        const suffix = randomUUID();
        const branch = await tx.branch.create({ data: { name: `Credit review ${suffix}` } });
        const makeActor = async (role: string) => {
          const assignedRole = await tx.role.upsert({ where: { name: role }, update: {}, create: { name: role } });
          const user = await tx.user.create({ data: {
            email: `${role.toLowerCase()}-${suffix}@example.test`,
            firstName: "Credit", lastName: "Test", passwordHash: "test-only",
            branchId: branch.id, roleId: assignedRole.id,
          } });
          return { userId: user.id, role, branchId: branch.id };
        };
        const advisor = await makeActor(ROLES.CCU_OFFICER);
        const reviewer = await makeActor(ROLES.CREDIT_CONTROL);
        const vp = await makeActor(ROLES.VP);
        const admin = await makeActor(ROLES.ADMIN);
        const customer = await tx.customer.create({ data: {
          firstName: "Credit", lastName: "Customer", branchId: branch.id,
        } });
        const job = await tx.jobCard.create({ data: {
          customerId: customer.id, branchId: branch.id, description: "Credit test", jobNumber: suffix,
        } });
        const estimate = await tx.estimate.create({
          data: { jobCardId: job.id, amount: 90.12, description: "Estimate including VAT" },
        });
        const input = {
          customerId: customer.id, jobCardId: job.id, estimateId: estimate.id, kind: "ONE_TIME" as const,
          amount: 100, creditDays: 12, reason: "One-time request",
        };
        await expect(raiseCreditRequest(input, advisor)).rejects.toThrow("corporate");
        await expect(raiseCreditRequest({ ...input, kind: "SIGNED_MOU" }, reviewer)).rejects.toThrow("corporate");
        await expect(recordEstimateCreditCheck(tx, customer.id, estimate.id, undefined, 90, true)).rejects.toThrow("corporate");
        await tx.customer.update({ where: { id: customer.id }, data: { type: "CORPORATE" } });
        const { id } = await raiseCreditRequest(input, advisor);
        await expect(raiseCreditRequest(input, advisor)).rejects.toMatchObject({ statusCode: 409 });
        expect(await tx.$queryRaw`SELECT "estimateId" FROM "CreditControlRequest" WHERE id = ${id}`)
          .toEqual([{ estimateId: estimate.id }]);
        await decideCreditRequest(id, "UNDER_REVIEW", "Started", reviewer);
        await decideCreditRequest(id, "RECOMMENDED", "Reviewed", reviewer);
        await decideCreditRequest(id, "APPROVED", "Approved", vp);
        const other = await tx.jobCard.create({ data: { customerId: customer.id, branchId: branch.id, description: "Cash", jobNumber: randomUUID() } });
        await expect(assertJobCredit(tx, other.id)).resolves.toBe(false);
        expect((await tx.customer.findUniqueOrThrow({ where: { id: customer.id } })).creditType).toBe("NONE");
        await expect(raiseCreditRequest({ ...input, amount: 150 }, advisor)).rejects.toMatchObject({ statusCode: 409 });
        await recordEstimateCreditCheck(tx, customer.id, estimate.id, undefined, 120, true, true);
        await expect(assertJobCredit(tx, job.id)).rejects.toThrow("cash portion");
        await recordEstimateCreditCheck(tx, customer.id, estimate.id, undefined, 90, true);
        const authorization = await creditDeliveryAuthorization(tx, customer.id, job.id);
        expect(authorization?.grantId).toBe(id);
        const invoice = await tx.invoice.create({ data: {
          customerId: customer.id, jobCardId: job.id, invoiceNumber: suffix, billType: "CREDIT",
          subtotal: 90, total: 90, outstandingAmount: 90, status: "Unpaid",
        } });
        await tx.oneTimeCreditGrant.update({ where: { id }, data: { status: "USED", invoiceId: invoice.id } });
        await tx.jobCard.update({ where: { id: job.id }, data: { billedAt: new Date() } });
        await expect(assertJobCredit(tx, other.id)).rejects.toThrow("Clear");
        await expect(assertJobCredit(tx, job.id)).resolves.toBe(false);
        await tx.$executeRaw`SET CONSTRAINTS reconcile_grant_payment IMMEDIATE`;
        await tx.invoice.update({ where: { id: invoice.id }, data: { outstandingAmount: 0 } });
        expect((await tx.oneTimeCreditGrant.findUniqueOrThrow({ where: { id } })).status).toBe("CLOSED");
        await expect(assertJobCredit(tx, other.id)).resolves.toBe(false);
        await raiseCreditRequest({ ...input, jobCardId: other.id, estimateId: undefined }, advisor);
        const signedCustomer = await tx.customer.create({ data: {
          type: "CORPORATE", firstName: "Signed", lastName: "Customer", companyName: "Signed fleet", branchId: branch.id,
        } });
        const signedInput = {
          customerId: signedCustomer.id, kind: "SIGNED_MOU" as const,
          amount: 250, creditDays: 30, reason: "Signed account",
        };
        const signed = await raiseCreditRequest({ ...signedInput, draft: true }, reviewer);
        const pdf = Buffer.from("%PDF-1.4");
        await creditDocuments.save(tx, signedCustomer.id, reviewer.userId, {
          type: "MOU", contentBase64: pdf.toString("base64"), fileName: "terms.pdf", mimeType: "application/pdf",
        });
        await submitDraft(signed.id, reviewer);
        const entry = (await listCreditRequests(vp, 1, 25)).requests.find(row => row.id === signed.id);
        expect(entry?.documents[0]).not.toHaveProperty("contentBase64");
        const documentId = entry!.documents[0].url.split("/").pop()!;
        await expect(getCreditDocument(documentId, vp)).resolves.toMatchObject({ bytes: pdf });
        await expect(getCreditDocument(documentId, { ...reviewer, branchId: randomUUID() }))
          .rejects.toMatchObject({ statusCode: 404 });
        await decideCreditRequest(signed.id, "APPROVED", "Signed documents reviewed", vp);
        const list = await listCreditCustomers(reviewer, { page: 1, limit: 25, creditType: "SIGNED_MOU" });
        expect(list.customers).toContainEqual(expect.objectContaining({
          id: signedCustomer.id, creditLimit: 250, creditDays: 30, creditType: "SIGNED_MOU",
        }));
        expect(list.customers[0].documents[0]).not.toHaveProperty("contentBase64");
        await expect(listCreditCustomers(admin, { page: 1, limit: 25 })).rejects.toMatchObject({ statusCode: 403 });
        const regularJob = await tx.jobCard.create({ data: { customerId: signedCustomer.id, branchId: branch.id, jobNumber: randomUUID(), description: "Fleet" } });
        const regular = await tx.estimate.create({ data: { jobCardId: regularJob.id, amount: 90, description: "Fleet" } });
        await recordEstimateCreditCheck(tx, signedCustomer.id, regular.id, undefined, 90, true);
        expect((await creditExposure(tx, [signedCustomer.id])).get(signedCustomer.id)).toMatchObject({ outstanding: 0, available: 160 });
        const bill = await tx.invoice.create({ data: { customerId: signedCustomer.id, invoiceNumber: randomUUID(), billType: "CREDIT",
          subtotal: 20, total: 20, outstandingAmount: 20, status: "Unpaid", dueDate: new Date(Date.now() + 86400000) } });
        await expect(assertJobCredit(tx, regularJob.id)).resolves.toBe(true);
        await tx.invoice.update({ where: { id: bill.id }, data: { dueDate: new Date("2020-01-01") } });
        await expect(assertJobCredit(tx, regularJob.id)).rejects.toThrow("Clear");
        const issuedDate = new Date("2025-01-01T10:00:00Z");
        await tx.invoice.update({ where: { id: bill.id }, data: { issuedDate } });
        const receipt = await tx.receipt.create({ data: { customerId: signedCustomer.id, receiptNumber: randomUUID(), amount: 5,
          issuedAt: new Date("2025-01-10T12:00:00Z"), branchId: branch.id } });
        const note = await tx.partyNote.create({ data: { number: randomUUID(), customerId: signedCustomer.id, branchId: branch.id,
          direction: "CREDIT", date: new Date("2025-02-12T10:00:00Z"), amount: 3, remainingAmount: 0, narration: "Credit adjustment" } });
        await tx.receiptAllocation.createMany({ data: [
          { invoiceId: bill.id, receiptId: receipt.id, amount: 5, adjustedAt: receipt.issuedAt },
          { invoiceId: bill.id, creditNoteId: note.id, amount: 3, adjustedAt: note.date },
        ] });
        expect((await ageing(reviewer, "2024-12-31")).rows).toHaveLength(0);
        expect((await ageing(reviewer, "2025-01-31")).totals).toEqual([15,15,0,0,0,0,0,0,0]);
        expect((await ageing(reviewer, "2025-02-28")).totals).toEqual([12,0,12,0,0,0,0,0,0]);
        throw rollback;
      }, { timeout: 30000 })).rejects.toBe(rollback);
    } finally {
      (prisma.$transaction as jest.Mock).mockReset();
      (prisma.$queryRaw as jest.Mock).mockReset();
      (prisma.estimate.findUnique as jest.Mock).mockReset();
      (prisma.customerDocument.findMany as jest.Mock).mockReset();
    }
  });
});
