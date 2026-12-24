import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { consumeGrant } from "./estimate-credit";

const url = process.env.TEST_DATABASE_URL;
const local = url && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);

(local ? it : it.skip)("allows only one concurrent transaction to draw the grant", async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const id = randomUUID();
  try {
    const invoice = await db.$transaction(async tx => {
      const branch = await tx.branch.create({ data: { name: "Credit concurrency " + id } });
      const customer = await tx.customer.create({ data: { type: "CORPORATE", firstName: "Concurrency", lastName: "Test", branchId: branch.id } });
      const job = await tx.jobCard.create({ data: { customerId: customer.id, branchId: branch.id, description: "Credit", jobNumber: id } });
      await tx.creditControlRequest.create({ data: { id, customerId: customer.id, jobCardId: job.id, kind: "ONE_TIME", amount: 100, creditDays: 12, reason: "Test", createdById: id } });
      await tx.creditControlRequest.update({ where: { id }, data: { status: "APPROVED" } });
      return tx.invoice.create({ data: { customerId: customer.id, jobCardId: job.id, invoiceNumber: id, billType: "CREDIT", subtotal: 100, total: 100, outstandingAmount: 100, status: "Unpaid" } });
    });
    const draw = () => db.$transaction(tx => consumeGrant(tx, id, invoice.id, new Date()));
    const attempts = await Promise.allSettled([draw(), draw()]);
    expect(attempts.filter(a => a.status === "fulfilled")).toHaveLength(1);
    expect(attempts.find(a => a.status === "rejected")?.reason.message).toContain("unavailable");
  } finally {
    await db.$disconnect();
  }
});
