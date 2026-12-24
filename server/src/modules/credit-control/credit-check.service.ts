import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { ForbiddenError } from "../../shared/errors/appError";
import { creditExposure } from "./credit-exposure";

export interface CreditActor {
  userId: string;
  role: string;
  branchId?: string | null;
}


export function creditControlBranch(actor: CreditActor) {
  if (actor.role !== ROLES.CREDIT_CONTROL || !actor.branchId) throw new ForbiddenError("Only a Credit Officer can do this in their branch.");
  return actor.branchId;
}

export function creditControlViewBranch(actor: CreditActor) {
  if (actor.branchId && [ROLES.CCU_MANAGER, ROLES.CCU_OFFICER, ROLES.GENERAL_CCU_MANAGER].some(role => role === actor.role)) return actor.branchId;
  return creditControlBranch(actor);
}

function creditCheckBranchScope(branch: string | null) {
  return branch ? Prisma.sql`AND job."branchId" = ${branch} AND customer."branchId" = ${branch}` : Prisma.empty;
}

export async function listEstimateCreditChecks(actor: CreditActor, page: number, limit: number) {
  const scope = creditCheckBranchScope(creditControlViewBranch(actor));
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    jobCardId: string;
    estimateId: string;
    customerId: string;
    jobNumber: string;
    customerName: string;
    amount: Prisma.Decimal;
    creditLimit: number | null;
    creditDays: number | null;
    status: string;
  }>>(Prisma.sql`
    SELECT credit.id, job.id AS "jobCardId", estimate.id AS "estimateId", credit."customerId",
      job."jobNumber", COALESCE(NULLIF(customer."companyName", ''),
         CONCAT_WS(' ', customer."firstName", customer."lastName")) AS "customerName",
      credit.amount, customer."creditLimit", customer."creditDays", credit.status::text
    FROM "CreditCheck" credit
    JOIN "Estimate" estimate ON estimate.id = credit."estimateId"
    JOIN "JobCard" job ON job.id = estimate."jobCardId"
    JOIN "Customer" customer ON customer.id = credit."customerId"
    WHERE credit.status IN ('PENDING', 'DECLINED') AND customer."creditType" <> 'NONE'
      AND job."customerId" = customer.id AND job."billedAt" IS NULL
      AND UPPER(job.status) NOT IN ('CANCELLED', 'CANCELED', 'BILLED', 'DELIVERED', 'CLOSED')
      AND NOT EXISTS (SELECT 1 FROM "Estimate" successor WHERE successor."supersedesId" = estimate.id)
      ${scope}
    ORDER BY credit."createdAt" ASC, credit.id ASC
    LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}
  `);
  const checks = rows.slice(0, limit);
  const exposure = await creditExposure(prisma, [...new Set(checks.map(check => check.customerId))]);
  return {
    page, limit, hasMore: rows.length > limit,
    checks: checks.map(check => {
      const position = exposure.get(check.customerId);
      const overLimit = position && Prisma.Decimal.max(0, check.amount.minus(position.available)).toNumber();
      return { ...check, amount: check.amount.toNumber(), exposure: position, overLimit, fits: overLimit === 0 };
    }),
  };
}
