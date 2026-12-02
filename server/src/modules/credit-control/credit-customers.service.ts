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
      SELECT id, COALESCE(NULLIF("companyName", ''), CONCAT_WS(' ', "firstName", "lastName")) AS "companyName",
        COALESCE("creditLimit", 0) AS "creditLimit", COALESCE("creditDays", 30) AS "creditDays",
        "creditType"::text
      FROM "Customer"
      WHERE "creditType" <> 'NONE' AND "mergedIntoId" IS NULL
        ${branch ? Prisma.sql`AND "branchId" = ${branch}` : Prisma.empty}
        ${creditType ? Prisma.sql`AND "creditType" = ${creditType}::"CreditType"` : Prisma.empty}
      ORDER BY "companyName", id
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
  const exposure = await creditExposure(prisma, customers.map(customer => customer.id));
  return {
    page, limit, hasMore: rows.length > limit,
    customers: customers.map((customer, index) => ({
      ...customer,
      serialNumber: offset + index + 1,
      exposure: exposure.get(customer.id),
    })),
  };
}
