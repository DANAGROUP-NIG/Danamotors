import type { Prisma } from "@prisma/client";
import { ConflictError } from "../../shared/errors/appError";
import { blocksNewJobForCredit } from "./credit-policy";

export async function assertNewServiceAllowed(
  tx: Prisma.TransactionClient,
  customerId: string,
) {
  const customers = await tx.$queryRaw<Array<{ creditType: string }>>`
    SELECT "creditType"::text FROM "Customer" WHERE id = ${customerId} FOR NO KEY UPDATE
  `;
  if (customers.some(customer => blocksNewJobForCredit(customer.creditType))) {
    throw new ConflictError(
      "Settle the customer's one-time credit bill before creating a new booking or job card.",
    ).withCode("ONE_TIME_CREDIT_OPEN");
  }
}
