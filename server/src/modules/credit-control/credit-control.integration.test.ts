import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import prisma from "../../prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { decideCreditRequest, getCreditDocument, listCreditRequests, raiseCreditRequest, requiredCreditDocuments } from "./credit-requests.service";
import { listCreditCustomers } from "./credit-customers.service";
import { decideEstimateCreditCheck } from "./credit-check.service";
import { assertEstimateCreditApproved } from "./estimate-credit";
import { creditExposure } from "./credit-exposure";

jest.mock("../../prisma/client", () => ({
  __esModule: true,
  default: { $transaction: jest.fn(), $queryRaw: jest.fn(), customerDocument: { findMany: jest.fn() }, estimate: { findUnique: jest.fn() } },
}));

const databaseUrl = process.env.TEST_DATABASE_URL;
const local = databaseUrl && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseUrl).hostname);

(local ? describe : describe.skip)("credit control in PostgreSQL", () => {
  let db: PrismaClient;
  beforeAll(() => { db = new PrismaClient({ datasourceUrl: databaseUrl }); });
  afterAll(async () => { if (db) await db.$disconnect(); });

  it("reserves approved estimates and retains the one-time terms until full settlement", async () => {
    const rollback = new Error("rollback credit fixtures");
    await expect(db.$transaction(async tx => {
      const suffix = randomUUID();
      const branch = await tx.branch.create({ data: { name: `Credit branch ${suffix}` } });
      const customer = await tx.customer.create({
        data: { firstName: "Credit test", lastName: "Customer", branchId: branch.id },
      });
      const job = await tx.jobCard.create({
        data: { customerId: customer.id, branchId: branch.id, description: "Credit test", jobNumber: `CR-${suffix}` },
      });
      const estimate = await tx.estimate.create({
        data: { jobCardId: job.id, amount: 100.15, description: "Estimate including VAT" },
      });
      const request = randomUUID();
      await tx.$queryRaw`SELECT set_config('danamotors.credit_terms_actor', 'test-approver', true)`;
      await tx.$executeRaw`
        UPDATE "Customer" SET "creditType" = 'ONE_TIME_APPROVED', "creditLimit" = 120, "creditDays" = 12
        WHERE id = ${customer.id}
      `;
      await tx.$executeRaw`
        INSERT INTO "CreditControlRequest" (id, "customerId", "jobCardId", kind, status, amount, "creditDays", reason, "createdById")
        VALUES (${request}, ${customer.id}, ${job.id}, 'ONE_TIME', 'APPROVED', 120, 12, 'Testing closure', 'test-raiser')
      `;
      await tx.$executeRaw`
        INSERT INTO "CreditCheck" (id, "estimateId", "customerId", status, amount)
        VALUES (${randomUUID()}, ${estimate.id}, ${customer.id}, 'APPROVED', 100.15)
      `;
      expect((await creditExposure(tx, [customer.id])).get(customer.id)).toMatchObject({ outstanding: 100.15, available: 19.85 });
      await tx.jobCard.update({ where: { id: job.id }, data: { status: "BILLED", billedAt: new Date() } });
      const invoice = await tx.invoice.create({
        data: { customerId: customer.id, jobCardId: job.id, invoiceNumber: `INV-${suffix}`,
          subtotal: 100, total: 100.15, outstandingAmount: 100.15, status: "Unpaid" },
      });
      await tx.$executeRaw`SET CONSTRAINTS close_paid_one_time_credit IMMEDIATE`;
      expect((await creditExposure(tx, [customer.id])).get(customer.id)).toMatchObject({ outstanding: 100.15 });
      await tx.invoice.update({ where: { id: invoice.id }, data: { outstandingAmount: 0.01, status: "Partially Paid" } });
      expect((await creditExposure(tx, [customer.id])).get(customer.id)).toMatchObject({
        outstanding: 0.01, overdueBills: 0, overdueAmount: 0,
      });
      await tx.invoice.update({ where: { id: invoice.id }, data: { dueDate: new Date("2020-01-01T00:00:00Z") } });
      expect((await creditExposure(tx, [customer.id])).get(customer.id)).toMatchObject({
        outstanding: 0.01, overdueBills: 1, overdueAmount: 0.01,
      });
      const requestStatus = () => tx.$queryRaw<Array<{ status: string }>>`
        SELECT status::text FROM "CreditControlRequest" WHERE id = ${request}
      `;
      expect(await requestStatus()).toEqual([{ status: "APPROVED" }]);
      for (let replay = 0; replay < 2; replay += 1) {
        await tx.invoice.update({ where: { id: invoice.id }, data: { outstandingAmount: 0, status: "Paid" } });
      }
      expect(await requestStatus()).toEqual([{ status: "CLOSED" }]);
      expect(await tx.$queryRaw`SELECT "creditType"::text FROM "Customer" WHERE id = ${customer.id}`)
        .toEqual([{ creditType: "NONE" }]);
      expect(await tx.$queryRaw`
        SELECT "actorId" FROM "CreditTermChange" WHERE "customerId" = ${customer.id} ORDER BY "createdAt", "actorId"
      `).toEqual([{ actorId: "system" }, { actorId: "test-approver" }]);
      await tx.$executeRaw`SET CONSTRAINTS reopen_reversed_one_time_credit IMMEDIATE`;
      await tx.invoice.update({ where: { id: invoice.id }, data: { outstandingAmount: 0.01, status: "Partially Paid" } });
      expect(await requestStatus()).toEqual([{ status: "APPROVED" }]);
      expect(await tx.$queryRaw`SELECT "creditType"::text, "creditLimit", "creditDays" FROM "Customer" WHERE id = ${customer.id}`)
        .toEqual([{ creditType: "ONE_TIME_APPROVED", creditLimit: 120, creditDays: 12 }]);
      await tx.invoice.update({ where: { id: invoice.id }, data: { outstandingAmount: 0, status: "Paid" } });
      expect(await requestStatus()).toEqual([{ status: "CLOSED" }]);
      expect(await tx.$queryRaw`
        SELECT COUNT(*)::int AS count FROM "CreditRequestDecision" WHERE "requestId" = ${request} AND status = 'CLOSED'
      `).toEqual([{ count: 2 }]);
      throw rollback;
    })).rejects.toBe(rollback);
  });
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
        const advisor = await makeActor(ROLES.SERVICE_ADVISOR);
        const reviewer = await makeActor(ROLES.CREDIT_CONTROL);
        const coo = await makeActor(ROLES.COO);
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
        const { id } = await raiseCreditRequest(input, advisor);
        await expect(raiseCreditRequest(input, advisor)).resolves.toMatchObject({ id });
        expect(await tx.$queryRaw`SELECT "estimateId" FROM "CreditControlRequest" WHERE id = ${id}`)
          .toEqual([{ estimateId: estimate.id }]);
        await decideCreditRequest(id, "UNDER_REVIEW", "Started", reviewer);
        await decideCreditRequest(id, "RECOMMENDED", "Reviewed", reviewer);
        await decideCreditRequest(id, "APPROVED", "Approved", coo);
        const [check] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
          SELECT id, status::text FROM "CreditCheck" WHERE "estimateId" = ${estimate.id}
        `;
        expect(check.status).toBe("PENDING");
        await expect(assertEstimateCreditApproved(tx, customer.id, estimate.id)).rejects.toMatchObject({
          code: "CREDIT_CHECK_APPROVAL_REQUIRED",
        });
        await expect(decideEstimateCreditCheck(check.id, { ...reviewer, branchId: randomUUID() }, true, "Reviewed"))
          .rejects.toMatchObject({ statusCode: 404 });
        await decideEstimateCreditCheck(check.id, reviewer, true, "Reviewed");
        await expect(assertEstimateCreditApproved(tx, customer.id, estimate.id)).resolves.toBeUndefined();
        expect((await creditExposure(tx, [customer.id])).get(customer.id)).toMatchObject({
          outstanding: 90.12, available: 9.88,
        });
        const signedCustomer = await tx.customer.create({ data: {
          firstName: "Signed", lastName: "Customer", companyName: "Signed fleet", branchId: branch.id,
        } });
        const signedInput = {
          customerId: signedCustomer.id, kind: "SIGNED_MOU" as const,
          amount: 250, creditDays: 30, reason: "Signed account",
        };
        await expect(raiseCreditRequest(signedInput, reviewer)).rejects.toMatchObject({ statusCode: 400 });
        const pdf = Buffer.from("%PDF-1.4\nLocal integration fixture");
        const documents = requiredCreditDocuments.map(type => ({ type, pdf: pdf.toString("base64") }));
        const signed = await raiseCreditRequest({ ...signedInput, documents }, reviewer);
        const entry = (await listCreditRequests(coo, 1, 25)).requests.find(row => row.id === signed.id);
        expect(entry?.status).toBe("RAISED");
        expect(entry?.documents.map(document => document.type).sort()).toEqual([...requiredCreditDocuments].sort());
        const documentId = entry!.documents[0].url.split("/").pop()!;
        await expect(getCreditDocument(documentId, coo)).resolves.toEqual(pdf);
        await expect(getCreditDocument(documentId, { ...reviewer, branchId: randomUUID() }))
          .rejects.toMatchObject({ statusCode: 404 });
        await decideCreditRequest(signed.id, "APPROVED", "Signed documents reviewed", coo);
        const list = await listCreditCustomers(reviewer, { page: 1, limit: 25, creditType: "SIGNED_MOU" });
        expect(list.customers).toContainEqual(expect.objectContaining({
          id: signedCustomer.id, creditLimit: 250, creditDays: 30, creditType: "SIGNED_MOU",
        }));
        const adminList = await listCreditCustomers(admin, { page: 1, limit: 25, creditType: "SIGNED_MOU" });
        expect(adminList).toEqual(list);
        const foreign = await listCreditCustomers({ ...admin, branchId: randomUUID() }, { page: 1, limit: 25 });
        expect(foreign.customers).toEqual([]);
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      (prisma.$transaction as jest.Mock).mockReset();
      (prisma.$queryRaw as jest.Mock).mockReset();
      (prisma.estimate.findUnique as jest.Mock).mockReset();
      (prisma.customerDocument.findMany as jest.Mock).mockReset();
    }
  });
});
