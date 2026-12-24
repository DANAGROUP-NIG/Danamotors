import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { creditControlViewBranch, type CreditActor } from "./credit-check.service";
import { creditExposure } from "./credit-exposure";

type ListedCreditType = "SIGNED_MOU" | "ONE_TIME_APPROVED";

export async function listCreditCustomers(
  actor: CreditActor,
  { page, limit, creditType }: { page: number; limit: number; creditType?: ListedCreditType },
) {
  const branch = creditControlViewBranch(actor);
  const offset = (page - 1) * limit;
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    companyName: string;
    creditLimit: number;
    creditDays: number;
    fleetCount: number;
    creditType: ListedCreditType;
  }>>(Prisma.sql`
    WITH customers AS (
      SELECT customer.id, COALESCE(NULLIF("companyName", ''), CONCAT_WS(' ', "firstName", "lastName")) AS "companyName",
        COALESCE(g.amount::float8, "creditLimit", 0) AS "creditLimit", COALESCE(g."paymentDays", "creditDays", 30) AS "creditDays",
        CASE WHEN g.id IS NULL THEN 'SIGNED_MOU' ELSE 'ONE_TIME_APPROVED' END AS "creditType"
      FROM "Customer" customer
      LEFT JOIN "OneTimeCreditGrant" g ON g."customerId"=customer.id AND g.status IN ('APPROVED','USED')
      WHERE customer.type='CORPORATE' AND ("creditType"='SIGNED_MOU' OR g.id IS NOT NULL) AND "mergedIntoId" IS NULL
        ${branch ? Prisma.sql`AND "branchId" = ${branch}` : Prisma.empty}
        ${creditType ? Prisma.sql`AND (g.id IS NOT NULL) = ${creditType === "ONE_TIME_APPROVED"}` : Prisma.empty}
      ORDER BY "companyName", customer.id
      LIMIT ${limit + 1} OFFSET ${offset}
    ), fleet AS (
      SELECT vehicle."customerId", COUNT(*)::int AS count
      FROM "Vehicle" vehicle
      JOIN customers ON customers.id = vehicle."customerId"
      WHERE EXISTS (
        SELECT 1 FROM "VehicleOwnership" ownership
        WHERE ownership."vehicleId" = vehicle.id AND ownership."customerId" = vehicle."customerId"
          AND ownership."saleDate" IS NULL AND UPPER(ownership.status) IN ('CURRENT', 'ACTIVE')
      )
      GROUP BY vehicle."customerId"
    )
    SELECT customers.*, COALESCE(fleet.count, 0) AS "fleetCount"
    FROM customers LEFT JOIN fleet ON fleet."customerId" = customers.id
    ORDER BY customers."companyName", customers.id
  `);
  const customers = rows.slice(0, limit);
  const documents = customers.length ? await prisma.customerDocument.findMany({
    where: { customerId: { in: customers.map(row => row.id) }, url: { startsWith: "/credit-control/documents/" } },
    select: { id: true, customerId: true, type: true, url: true, fileName: true, mimeType: true, sizeBytes: true, uploadedById: true, uploadedAt: true },
  }) : [];
  const exposure = await creditExposure(prisma, customers.map(customer => customer.id));
  return {
    page, limit, hasMore: rows.length > limit,
    customers: customers.map((customer, index) => ({
      ...customer,
      documents: documents.filter(file => file.customerId === customer.id),
      serialNumber: offset + index + 1,
      exposure: customer.creditType === "ONE_TIME_APPROVED"
        ? { ...exposure.get(customer.id), available: exposure.get(customer.id)?.outstanding ? 0 : customer.creditLimit }
        : exposure.get(customer.id),
    })),
  };
}
