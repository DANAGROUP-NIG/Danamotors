import { JOB_CARD_TRANSACTION } from "../../shared/job-card-transaction";
import { consumeGrant, creditDeliveryAuthorization } from "../credit-control/estimate-credit";
import { creditDueDate, defaultCreditDays } from "./credit-terms";
import { syncStage } from "../service/job-stage.writer";
import {
  applyApprovedScopeDiscounts,
  latestEstimateQuery,
  reviewApprovedScope,
} from "../service/estimate-approval";
import {
  serviceChargeDescription,
  serviceChargeReference,
} from "../service/job-service-charge";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import {
  AppError,
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../../shared/errors/appError";
import { ROLES } from "../../shared/constants/roles";
import { calculateBillWithPartsVat, partsVatSettings, partsVatSnapshotSchema } from "./parts-vat";
import { invoiceSpareHeads } from "./invoice-bill-heads";
import { categoryOf } from "../reports/report.logic";
import { taxRegisterValues } from "../reports/tax-register-layout";
import { getBranchSettings } from "../company-settings/company-settings.service";
import { nextDocumentNumber } from "./document-number";
import { lineAmount, money, sumMoney } from "./money";
import { applyJobAdvances } from "./job-advance";
import { lockParty } from "./party-account.service";
import { assertJobBillingReady, BILLABLE_STATUSES } from "./job-billing.logic";
import { QC_PASSED_WHERE, QC_STATE_SELECT, qcStateFrom } from "../service/job-qc-state";
import {
  STORAGE_DESCRIPTION,
  formatNaira,
  storageCounter,
  storageStart,
  type StorageCounter,
  type StorageDecision,
} from "../service/job-billing-step.logic";
import { JobCardLineService } from "../job-card-line/jobCardLine.service";

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Terms clause 3 for the jobs on one bill: the storage counter up to `until`, from the latest of the
 * jobs' first ready notifications. Null when a job was never notified.
 */
export async function billStorage(db: Db, jobIds: string[], branchId: string, until: Date): Promise<StorageCounter | null> {
  const firsts = await Promise.all(
    jobIds.map((jobCardId) =>
      db.customerContact.findFirst({ where: { jobCardId }, orderBy: [{ contactedAt: "asc" }, { id: "asc" }], select: { contactedAt: true } }),
    ),
  );
  const start = storageStart(firsts.map((first) => first?.contactedAt ?? null));
  if (!start) return null;
  const settings = await getBranchSettings(branchId, db);
  return storageCounter(start, { freeHours: settings.storageFreeHours, dailyRate: settings.storageDailyRate }, until);
}

const JOB_BILL_INCLUDE = {
  estimates: latestEstimateQuery,
  estimationCharge: { select: { id: true, status: true, amount: true } },
  inspections: QC_STATE_SELECT.inspections,
  customer: true,
  serviceType: true,
  service: { select: { name: true } },
  appointment: { select: { customerId: true, customer: { select: { governmentVehicle: true } } } },
  vehicle: true,
  branch: true,
  partIssuances: {
    include: {
      sparePart: true,
      returns: true,
      requisitionLine: { select: { id: true } },
      jobCardLine: { select: { id: true, chargeType: true } },
    },
  },
  lines: {
    where: {
      quantity: { gt: 0 },
      requisitionLine: { requisition: { status: "ISSUED" } },
    },
    include: { sparePart: true },
  },
  labourLines: {
    include: {
      chargeLine: {
        select: {
          id: true,
          chargeType: true,
          quantity: true,
          rate: true,
          amount: true,
        },
      },
    },
  },
  invoices: {
    where: {
      status: {
        notIn: [
          "Cancelled",
          "CANCELLED",
          "Canceled",
          "CANCELED",
          "VOID",
          "Void",
        ],
      },
    },
  },
} satisfies Prisma.JobCardInclude;

function isActiveBillStatus(status: string) {
  return !["CANCELLED", "CANCELED", "VOID"].includes(status.toUpperCase());
}

export const ESTIMATION_CHARGE_DESCRIPTION = "Estimation charge (terms clause 4)";

/** The review shape for a bill that is only the estimation charge: nothing approved, nothing to exceed. */
function estimationChargeReview(estimateId: string | null, lines: { type: string; referenceId?: string | null; description: string; quantity: number; amount: number }[]) {
  return {
    estimateId,
    status: "Declined",
    canBill: true,
    issues: [] as string[],
    rows: lines.map((line) => ({ type: line.type, referenceId: line.referenceId ?? null, partSource: null, description: line.description, approvedQuantity: 0, actualQuantity: line.quantity, approvedAmount: 0, actualAmount: line.amount, difference: line.amount, included: false, reason: null })),
    approvedSubtotal: 0,
    actualSubtotal: sumMoney(lines.map((line) => line.amount)),
  };
}

export class JobBillingService {
  private async loadJobCard(
    jobCardId: string,
    transaction: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    const jobCard = await transaction.jobCard.findUnique({
      where: { id: jobCardId },
      include: JOB_BILL_INCLUDE,
    });
    if (!jobCard) throw new NotFoundError("Job card not found");
    return jobCard;
  }

  private async billScope(
    input: { jobCardId: string; consolidateVehicle?: boolean },
    transaction: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    const jobCard = await this.loadJobCard(input.jobCardId, transaction);
    this.assertBillable(jobCard);
    if (input.consolidateVehicle && !jobCard.vehicleId)
      throw new BadRequestError("Choose a job card with a vehicle");
    const jobCards = input.consolidateVehicle
      ? await transaction.jobCard.findMany({
          where: {
            vehicleId: jobCard.vehicleId,
            billedAt: null,
            status: {
              notIn: [
                "BILLED",
                "Billed",
                "DELIVERED",
                "Closed",
                "CANCELLED",
                "Cancelled",
              ],
            },
          },
          orderBy: { id: "asc" },
          include: JOB_BILL_INCLUDE,
        })
      : [jobCard];
    if (!jobCards.length || !jobCards.some((card) => card.id === jobCard.id))
      throw new ConflictError("The selected job is no longer open");
    for (const card of jobCards) {
      if (
        card.branchId !== jobCard.branchId ||
        card.customerId !== jobCard.customerId
      )
        throw new BadRequestError(
          "Consolidated job cards must have the same branch and bill-to customer",
        );
      this.assertBillable(card);
    }
    const scopes = jobCards.map((card) => ({
      card,
      ...this.pricedScope(card),
    }));
    const lines = scopes.flatMap((scope) =>
      scope.lines.map((line) => ({
        ...line,
        description: input.consolidateVehicle
          ? `${scope.card.jobNumber}: ${line.description}`
          : line.description,
      })),
    );
    const review = {
      ...scopes[0].review,
      canBill: scopes.every((scope) => scope.review.canBill),
      status:
        scopes.find((scope) => !scope.review.canBill)?.review.status ??
        scopes[0].review.status,
      approvedSubtotal: sumMoney(
        scopes.map((scope) => scope.review.approvedSubtotal),
      ),
      actualSubtotal: sumMoney(
        scopes.map((scope) => scope.review.actualSubtotal),
      ),
      issues: scopes.flatMap((scope) =>
        scope.review.issues.map((issue) => `${scope.card.jobNumber}: ${issue}`),
      ),
      rows: scopes.flatMap((scope) => scope.review.rows),
    };
    return { jobCard, jobCards, lines, review };
  }

  private assertBillable(
    jobCard: Awaited<ReturnType<JobBillingService["loadJobCard"]>>,
  ) {
    if (jobCard.jobType === "PDI")
      throw new BadRequestError("PDI jobs are billed from the PDI menu");
    assertJobBillingReady({ ...jobCard, qcState: qcStateFrom(jobCard) });
    if (
      jobCard.billedAt ||
      jobCard.invoices.some((invoice) => isActiveBillStatus(invoice.status))
    ) {
      throw new ConflictError("This job card already has an active bill");
    }
  }

  private getBillLines(
    jobCard: Awaited<ReturnType<JobBillingService["loadJobCard"]>>,
  ) {
    const lines = this.collectBillLines(jobCard);
    if (!lines.some((line) => line.customerPaid))
      throw new BadRequestError(
        "Record customer-paid parts, labour or a service charge before creating a job bill",
      );
    return lines;
  }

  /** Every chargeable line on the job, customer-paid or not. Throws only for broken records (no retail rate). */
  private collectBillLines(
    jobCard: Awaited<ReturnType<JobBillingService["loadJobCard"]>>,
  ) {
    // The customer pays a line unless the service type is company-paid or the line's
    // charge type (job card lines: warranty, campaign, goodwill, internal) says otherwise.
    // The customer declined all work: the bill is the estimation charge alone (terms clause 4).
    if (jobCard.estimationCharge?.status === "ADDED") {
      const amount = money(Number(jobCard.estimationCharge.amount));
      return [
        {
          type: "SERVICE" as const,
          referenceId: jobCard.estimationCharge.id,
          description: ESTIMATION_CHARGE_DESCRIPTION,
          quantity: 1,
          rate: amount,
          amount,
          customerPaid: true,
        },
      ];
    }
    // A company-paid service type (free service) makes the service itself free. Work and parts the customer
    // approved on top of it carry their own payer on the charge line (from the approved estimate) and are
    // billed by it. Only lines with no charge line (older jobs) follow the service type.
    const companyPaid = jobCard.serviceType?.chargedTo === "COMPANY";
    const customerPays = (chargeLine: { chargeType: string } | null) =>
      chargeLine ? chargeLine.chargeType === "CUSTOMER" : !companyPaid;
    const partLines = jobCard.partIssuances.flatMap((issuance) => {
      if (issuance.requisitionLine) return [];
      const quantity =
        issuance.quantity -
        issuance.returns.reduce(
          (sum, partReturn) =>
            sum +
            (partReturn.status.toUpperCase() === "REJECTED"
              ? 0
              : partReturn.quantity),
          0,
        );
      if (quantity <= 0) return [];
      if (issuance.sparePart.retailRate == null) {
        throw new BadRequestError(
          `Retail rate is not set for ${issuance.sparePart.partNumber}`,
        );
      }
      // Each source is its own part record, priced by its own retail rate.
      const rate = issuance.sparePart.retailRate;
      return [
        {
          type: "PART" as const,
          jobCardLineId: issuance.jobCardLine?.id,
          taxCategory: categoryOf(issuance.sparePart),
          partNumber: issuance.sparePart.partNumber,
          taxable: issuance.sparePart.taxable,
          partId: issuance.sparePartId,
          referenceId: issuance.sparePartId,
          partSource: issuance.partSource ?? issuance.sparePart.partFlag,
          description: issuance.sparePart.name,
          quantity,
          rate,
          amount: lineAmount(quantity, rate),
          customerPaid: customerPays(issuance.jobCardLine),
        },
      ];
    });
    const labourLines = jobCard.labourLines.map((line) => {
      if (line.labourSlipId && !line.chargeLine)
        throw new BadRequestError("Labour slip charge is missing");
      return {
        type: "LABOUR" as const,
        jobCardLabourId: line.id,
        referenceId: line.labourItemId,
        description: line.description,
        jobCardLineId: line.labourSlipId ? line.chargeLine?.id : undefined,
        quantity: line.labourSlipId ? line.chargeLine!.quantity : line.hours,
        rate: line.labourSlipId ? line.chargeLine!.rate : line.rate,
        amount: money(line.amount),
        customerPaid: customerPays(line.chargeLine),
      };
    });
    const serviceLines =
      jobCard.serviceCharge == null
        ? []
        : [
            {
              type: "SERVICE" as const,
              referenceId: serviceChargeReference(jobCard),
              description: jobCard.service?.name
                ? `${jobCard.service.name}, service charge`
                : serviceChargeDescription(jobCard),
              quantity: 1,
              rate: money(Number(jobCard.serviceCharge)),
              amount: money(Number(jobCard.serviceCharge)),
              customerPaid: !companyPaid,
            },
          ];
    const requisitionLines = (jobCard.lines ?? []).map((line) => {
      if (!line.sparePart || !line.sparePartId)
        throw new BadRequestError("Requisition charge is missing its part");
      return {
        type: "PART" as const,
        jobCardLineId: line.id,
        partId: line.sparePartId,
        referenceId: line.sparePartId,
        taxCategory: categoryOf(line.sparePart),
        partNumber: line.sparePart.partNumber,
        taxable: line.taxable,
        partSource: line.partSource,
        description: line.description,
        quantity: line.quantity,
        rate: line.rate,
        amount: money(line.amount),
        customerPaid: customerPays(line),
      };
    });
    const lines = [
      ...partLines,
      ...requisitionLines,
      ...labourLines,
      ...serviceLines,
    ];
    if (lines.some((line) => line.amount < 0 || !Number.isFinite(line.amount)))
      throw new BadRequestError("Invalid job-card line amount");
    return lines;
  }

  private pricedScope(
    jobCard: Awaited<ReturnType<JobBillingService["loadJobCard"]>>,
    rawLines = this.getBillLines(jobCard).filter((line) => line.customerPaid),
  ) {
    // An estimation charge is billed on the declined estimate; there is no approved scope to compare.
    const review = jobCard.estimationCharge?.status === "ADDED"
      ? estimationChargeReview(jobCard.estimates?.[0]?.id ?? null, rawLines)
      : reviewApprovedScope(
          jobCard.estimates?.[0],
          rawLines,
          jobCard.customerId ?? jobCard.appointment?.customerId,
        );
    const priced = jobCard.estimationCharge?.status === "ADDED"
      ? rawLines : applyApprovedScopeDiscounts(jobCard.estimates?.[0], rawLines);
    const lines = priced.map((line) => {
      const row = review.rows.find(
        (row) => row.type === line.type && row.referenceId === line.referenceId,
      );
      return row?.included
        ? {
            ...line,
            rate: 0,
            amount: 0,
            description: `${line.description} (included in service charge)`,
          }
        : line;
    });
    return { lines, review };
  }

  /**
   * What the customer is charged on this job so far, priced as the bill would price it (lines included
   * in the service charge at zero), before VAT and discounts. Empty when the customer pays nothing.
   * Billing (phase 8) uses it for estimated against actual and for "nothing to pay"; it never checks readiness.
   */
  async actualCustomerLines(jobCardId: string, db: Db = prisma) {
    const jobCard = await this.loadJobCard(jobCardId, db);
    const raw = this.collectBillLines(jobCard).filter((line) => line.customerPaid);
    if (!raw.length) return [];
    return this.pricedScope(jobCard, raw).lines.map((line) => ({
      type: line.type,
      amount: line.amount,
      /** PART lines: the spare part. */
      referenceId: line.referenceId ?? null,
    }));
  }

  async listBillableJobCards(branchId?: string) {
    return prisma.jobCard.findMany({
      where: {
        OR: [
          { status: { in: BILLABLE_STATUSES } },
          {
            status: { in: ["DELIVERED", "Closed"] },
            creditApprovedById: { not: null },
          },
        ],
        billedAt: null,
        jobType: "SERVICE",
        AND: [
          {
            OR: [
              QC_PASSED_WHERE,
              { inspections: { none: { supersededAt: null } }, estimationCharge: { status: "ADDED" } },
            ],
          },
        ],
        ...(branchId ? { branchId } : {}),
        invoices: {
          none: {
            status: {
              notIn: [
                "Cancelled",
                "CANCELLED",
                "Canceled",
                "CANCELED",
                "VOID",
                "Void",
              ],
            },
          },
        },
      },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            companyName: true,
          },
        },
        vehicle: {
          select: {
            id: true,
            make: true,
            model: true,
            registrationNumber: true,
          },
        },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  private async calculateTotals(
    jobCard: Awaited<ReturnType<JobBillingService["loadJobCard"]>>,
    lines: ReturnType<JobBillingService["pricedScope"]>["lines"],
    discounts: { partsDiscountPercent: number; labourDiscountPercent: number },
    transaction: Prisma.TransactionClient = prisma,
    jobCards = [jobCard],
  ) {
    const [settings, taxSettings] = await Promise.all([
      getBranchSettings(jobCard.branchId, transaction),
      partsVatSettings(transaction),
    ]);
    const approvedPolicies = jobCards.map((card) => {
      const snapshot = card.estimates?.[0]?.partsVatSnapshot;
      if (!snapshot) return null;
      const { vatAmount: _vat, roundOff: _roundOff, ...policy } = partsVatSnapshotSchema.parse(snapshot);
      return policy;
    });
    const approvedPolicy = approvedPolicies[0];
    if (approvedPolicies.some((policy) => JSON.stringify(policy) !== JSON.stringify(approvedPolicy))) {
      throw new BadRequestError("These job cards use different approved tax settings. Bill them separately or approve updated estimates.");
    }
    const bill = calculateBillWithPartsVat(
      {
        partsTotal: sumMoney(
          lines
            .filter((line) => line.type === "PART")
            .map((line) => line.amount),
        ),
        labourTotal: sumMoney(
          lines
            .filter((line) => line.type === "LABOUR")
            .map((line) => line.amount),
        ),
        serviceTotal: sumMoney(
          lines
            .filter((line) => line.type === "SERVICE")
            .map((line) => line.amount),
        ),
        ...discounts,
        vatRate: approvedPolicy?.labourVatPercent ?? settings.labourVatPercent,
        roundOffValue: approvedPolicy?.roundOffValue ?? settings.roundOffValue,
      },
      lines.flatMap((line) =>
        line.type === "PART"
          ? [
              {
                amount: line.amount,
                partNumber: line.partNumber,
                category: line.taxCategory,
                taxable: line.taxable,
                customerPaid: line.customerPaid,
              },
            ]
          : [],
      ),
      approvedPolicy?.enabled ?? taxSettings.enabled,
      approvedPolicy?.rates ?? taxSettings.rates,
      approvedPolicy
        ? approvedPolicy.exemption !== null
        : jobCard.customer?.governmentVehicle ?? jobCard.appointment?.customer?.governmentVehicle ?? false,
    );
    return {
      ...bill,
      partsVatSnapshot: approvedPolicy
        ? { ...approvedPolicy, vatAmount: bill.totals.vatAmount, roundOff: bill.totals.roundOff }
        : undefined,
    };
  }

  async previewJobBill(input: {
    jobCardId: string;
    consolidateVehicle?: boolean;
    partsDiscountPercent: number;
    labourDiscountPercent: number;
  }) {
    const { jobCard, jobCards, lines, review } = await this.billScope(input);
    const { totals, breakdown } = await this.calculateTotals(jobCard, lines, {
      partsDiscountPercent: input.partsDiscountPercent,
      labourDiscountPercent: input.labourDiscountPercent,
    }, prisma, jobCards);
    // Terms clause 3: shown for the advisor to accept or remove; the totals above leave it out.
    const storage = await billStorage(prisma, jobCards.map((card) => card.id), jobCard.branchId, new Date());
    return {
      storage: storage && storage.days > 0 ? storage : null,
      jobCard,
      jobCards: jobCards.map((card) => ({
        id: card.id,
        jobNumber: card.jobNumber,
      })),
      review,
      lines,
      vatBreakdown: breakdown,
      totals: {
        ...totals,
        subtotal: sumMoney([
          totals.partsTotal,
          totals.labourTotal,
          totals.serviceTotal,
        ]),
      },
    };
  }

  async createJobBill(input: {
    jobCardId: string;
    consolidateVehicle?: boolean;
    partsDiscountPercent: number;
    labourDiscountPercent: number;
    serviceAdvisorId: string;
    notes?: string;
    actorId?: string;
    /** Repeating a request returns the bill it already created. */
    requestId?: string;
    /** Required when a storage charge is due (terms clause 3): accept it, or remove it with a reason. */
    storageCharge?: StorageDecision;
  }) {
    const replay = await this.billForRequest(input.requestId, prisma, input.jobCardId);
    if (replay) return replay;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await prisma.$transaction(
          async (transaction) => {
            // Use the same customer -> job -> receipt lock order as advance receipt creation.
            const owner = await transaction.jobCard.findUnique({
              where: { id: input.jobCardId },
              select: {
                customerId: true,
                appointment: { select: { customerId: true } },
              },
            });
            const ownerId = owner?.customerId ?? owner?.appointment?.customerId;
            if (!ownerId)
              throw new BadRequestError(
                "The job card does not have a customer",
              );
            await lockParty(transaction, ownerId);
            if (input.consolidateVehicle) {
              await transaction.$queryRaw`SELECT v.id FROM "Vehicle" v JOIN "JobCard" j ON j."vehicleId" = v.id WHERE j.id = ${input.jobCardId} FOR UPDATE OF v`;
              await transaction.$queryRaw`SELECT id FROM "JobCard" WHERE "vehicleId" = (SELECT "vehicleId" FROM "JobCard" WHERE id = ${input.jobCardId}) ORDER BY id FOR UPDATE`;
            }
            await transaction.$queryRaw<Array<{ id: string }>>(
              Prisma.sql`SELECT id FROM "JobCard" WHERE id = ${input.jobCardId} FOR UPDATE`,
            );
            const sameRequest = await this.billForRequest(input.requestId, transaction, input.jobCardId);
            if (sameRequest) return sameRequest;
            // Every issued part and labour line has its charge line (who pays) before the bill reads them;
            // without one a part would be billed to the customer whatever the warranty check decided.
            const lineService = new JobCardLineService();
            const vehicleId = input.consolidateVehicle
              ? (await transaction.jobCard.findUnique({ where: { id: input.jobCardId }, select: { vehicleId: true } }))?.vehicleId
              : null;
            const toSync = vehicleId
              ? (await transaction.jobCard.findMany({ where: { vehicleId, billedAt: null }, select: { id: true } })).map((row) => row.id)
              : [];
            for (const id of new Set([input.jobCardId, ...toSync])) await lineService.syncLines(transaction, id);
            const { jobCard, jobCards, lines: scopeLines, review } = await this.billScope(
              input,
              transaction,
            );
            const customerId =
              jobCard.customerId ?? jobCard.appointment?.customerId;
            if (!customerId)
              throw new BadRequestError(
                "The job card does not have a customer",
              );
            if (customerId !== ownerId)
              throw new ConflictError(
                "The billing customer changed; refresh the job and retry",
              );

            const advisor = await transaction.user.findUnique({
              where: { id: input.serviceAdvisorId },
              include: { role: true },
            });
            if (!advisor || (advisor.role.name !== ROLES.SERVICE_ADVISOR && advisor.role.name !== ROLES.SERVICE_MANAGER)) {
              throw new BadRequestError("Select an active service advisor");
            }
            if (!advisor.isActive)
              throw new BadRequestError(
                "The selected service advisor is inactive",
              );
            if (advisor.branchId !== jobCard.branchId)
              throw new BadRequestError(
                "The service advisor must belong to the job card branch",
              );

            if (!review.canBill)
              throw new BadRequestError(review.issues.join(" "));
            // Terms clause 3: a due storage charge is never added or dropped silently.
            const storage = await billStorage(transaction, jobCards.map((card) => card.id), jobCard.branchId, new Date());
            const storageDue = storage && storage.days > 0 ? storage : null;
            if (storageDue && !input.storageCharge)
              throw new BadRequestError(
                `Accept the storage charge of ${formatNaira(storageDue.proposedAmount)} (${storageDue.days} ${storageDue.days === 1 ? "day" : "days"}), or remove it with a reason.`,
              ).withCode("FIELD_VALIDATION", { field: "storageCharge" });
            const storageLine =
              storageDue && input.storageCharge?.decision === "ACCEPT"
                ? {
                    type: "SERVICE" as const,
                    referenceId: undefined,
                    description: STORAGE_DESCRIPTION(storageDue.days, storageDue.dailyRate),
                    quantity: storageDue.days,
                    rate: money(Number(storageDue.dailyRate)),
                    amount: money(Number(storageDue.proposedAmount)),
                    customerPaid: true,
                  }
                : null;
            const lines = storageLine ? [...scopeLines, storageLine] : scopeLines;
            const { totals, breakdown, partsVatSnapshot } = await this.calculateTotals(
              jobCard,
              lines,
              {
                partsDiscountPercent: input.partsDiscountPercent,
                labourDiscountPercent: input.labourDiscountPercent,
              },
              transaction,
              jobCards,
            );
            const authorizations = await Promise.all(jobCards.map((card) =>
              creditDeliveryAuthorization(transaction, card.customerId ?? card.appointment?.customerId ?? null, card.id),
            ));
            if (authorizations.some((authorization) => authorization && !authorization.limit)) {
              throw new BadRequestError("Save the credit amount on the latest estimate before billing.");
            }
            const creditAuthorizations = authorizations.filter((authorization) => authorization !== null);
            if (creditAuthorizations.length && (
              creditAuthorizations.length !== jobCards.length ||
              creditAuthorizations.reduce(
                (sum, authorization) => sum.plus(authorization.limit ?? 0), new Prisma.Decimal(0),
              ).lt(totals.total)
            )) {
              throw new BadRequestError("The final bill exceeds the estimate. Revise the estimate before billing.");
            }
            const invoiceNumber = await nextDocumentNumber(
              transaction,
              "JOB_BILL",
            );
            const issuedDate = new Date();
            const customerTerms = await transaction.customer.findUniqueOrThrow({
              where: { id: customerId },
              select: { creditDays: true },
            });
            const dueDate = creditDueDate(
              issuedDate,
              creditAuthorizations[0]?.days ?? customerTerms.creditDays ??
                (await defaultCreditDays(transaction)),
            );
            const invoice = await transaction.invoice.create({
              data: {
                customerId,
                jobCardId: jobCard.id,
                invoiceNumber,
                billType: input.consolidateVehicle
                  ? "WARRANTY"
                  : (creditAuthorizations.length > 0)
                    ? "CREDIT"
                    : "CASH",
                ...(input.consolidateVehicle
                  ? {
                      jobCards: {
                        connect: jobCards.map((card) => ({ id: card.id })),
                      },
                    }
                  : {}),
                partsVatSnapshot,
                vatBreakdown: { create: breakdown },
                taxRegisterSnapshot: {
                  version: 1,
                  source: "BILLING",
                  values: taxRegisterValues({
                    ...totals,
                    vatBreakdown: breakdown,
                  }).values,
                },
                issuedDate,
                dueDate,
                subtotal: sumMoney([
                  totals.partsTotal,
                  totals.labourTotal,
                  totals.serviceTotal,
                ]),
                tax: totals.vatAmount,
                total: totals.total,
                outstandingAmount: totals.total,
                partsTotal: totals.partsTotal,
                ...invoiceSpareHeads(lines.filter((line) => line.type === "PART"), totals),
                labourTotal: totals.labourTotal,
                serviceTotal: totals.serviceTotal,
                partsDiscountPercent: input.partsDiscountPercent,
                labourDiscountPercent: input.labourDiscountPercent,
                partsDiscountAmount: totals.partsDiscountAmount,
                labourDiscountAmount: totals.labourDiscountAmount,
                vatRate: totals.vatRate,
                vatAmount: totals.vatAmount,
                roundOff: totals.roundOff,
                serviceAdvisorId: advisor.id,
                notes: input.notes,
                requestId: input.requestId,
                status: totals.total === 0 ? "Paid" : "Unpaid",
                // Batch line snapshots to avoid one insert round trip per line.
                lines: {
                  createMany: {
                    data: lines.map((line) => {
                      const { referenceId: _referenceId, ...snapshot } = line;
                      const {
                        taxCategory: _taxCategory,
                        taxable: _taxable,
                        partNumber: _partNumber,
                        ...stored
                      } = snapshot as typeof snapshot & {
                        taxCategory?: string;
                        taxable?: boolean;
                        partNumber?: string;
                      };
                      return stored;
                    }),
                  },
                },
              },
              include: {
                lines: true,
                customer: true,
                jobCard: true,
                serviceAdvisor: true,
              },
            });
            for (const authorization of creditAuthorizations) {
              if (!authorization.grantId) continue;
              if (input.consolidateVehicle || jobCards.length !== 1) throw new BadRequestError("Bill a one-time grant separately.");
              await consumeGrant(transaction, authorization.grantId, invoice.id, issuedDate);
            }
            for (const billedCard of jobCards) {
              await transaction.jobCard.update({
                where: { id: billedCard.id },
                data: {
                  billedAt: new Date(),
                  status: ["DELIVERED", "Closed"].includes(billedCard.status)
                    ? "DELIVERED"
                    : "BILLED",
                  statusHistory: {
                    create: {
                      fromStatus: billedCard.status,
                      toStatus: ["DELIVERED", "Closed"].includes(
                        billedCard.status,
                      )
                        ? "DELIVERED"
                        : "BILLED",
                      actorId: input.actorId ?? input.serviceAdvisorId,
                      remarks: `Job bill ${invoiceNumber} created against approved estimate ${review.estimateId}`,
                    },
                  },
                },
              });
            }
            const settled = await applyJobAdvances(
              transaction,
              jobCards.map((card) => card.id),
              invoice,
              jobCard.branchId,
            );
            // With the advance applied, a bill left with a balance stays with the billing officer; a bill the
            // advance paid in full goes back to the service advisor for delivery.
            for (const card of jobCards) await syncStage(transaction, card.id, input.actorId ?? input.serviceAdvisorId);
            if (storageDue)
              await transaction.auditLog.create({
                data: {
                  userId: input.actorId ?? input.serviceAdvisorId,
                  action: storageLine ? "JOB_STORAGE_CHARGE_ADDED" : "JOB_STORAGE_CHARGE_REMOVED",
                  details: JSON.stringify({
                    invoiceId: invoice.id,
                    jobCardIds: jobCards.map((card) => card.id),
                    days: storageDue.days,
                    dailyRate: storageDue.dailyRate,
                    amount: storageDue.proposedAmount,
                    freeUntil: storageDue.freeUntil.toISOString(),
                    reason: input.storageCharge?.decision === "REMOVE" ? input.storageCharge.reason : null,
                  }),
                },
              });
            await transaction.auditLog.create({
              data: {
                userId: input.actorId ?? input.serviceAdvisorId,
                action: "JOB_ADVANCES_APPLIED",
                details: JSON.stringify({
                  invoiceId: invoice.id,
                  jobCardIds: jobCards.map((card) => card.id),
                  appliedAmount: sumMoney([
                    invoice.total,
                    -settled.outstandingAmount,
                  ]),
                }),
              },
            });
            return settled;
          },
          { ...JOB_CARD_TRANSACTION, isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        // P2034 guarantees an aborted transaction. Re-read and revalidate on retry;
        // never replay timeouts/connection errors with an uncertain outcome.
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2034" &&
          attempt < 2
        ) {
          await new Promise((resolve) =>
            setTimeout(
              resolve,
              100 * 2 ** attempt + Math.floor(Math.random() * 100),
            ),
          );
          continue;
        }
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2028", "P2024"].includes(error.code)
        ) {
          throw new AppError(
            "Billing could not finish while the database was busy. Refresh the job card to check whether a bill exists before trying again.",
            503,
          );
        }
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2002", "P2034"].includes(error.code)
        ) {
          throw new ConflictError(
            error.code === "P2034"
              ? "The job card changed during billing. Refresh the preview and retry."
              : "This job card has already been billed. Refresh the billable job list.",
          );
        }
        throw error;
      }
    }
  }

  /** The bill a client request already created, in the shape createJobBill returns. */
  async billForRequest(requestId: string | undefined, db: Db = prisma, jobCardId?: string) {
    if (!requestId) return null;
    const bill = await db.invoice.findUnique({
      where: { requestId },
      include: { lines: true, customer: true, jobCard: true, serviceAdvisor: true },
    });
    if (bill && jobCardId && bill.jobCardId !== jobCardId)
      throw new ConflictError("This request was already used for another job. Reload the page and try again.");
    return bill;
  }

  // options.pdi: called from the PDI bill service. PDI and service bills are cancelled from their own menus.
  async cancelJobBill(id: string, cancelledById: string, remark: string, options: { pdi?: boolean } = {}) {
    return prisma.$transaction(
      async (transaction) => {
        await transaction.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id FROM "Invoice" WHERE id = ${id} FOR UPDATE`,
        );
        const invoice = await transaction.invoice.findUnique({
          where: { id },
          include: { jobCards: { select: { id: true } } },
        });
        if (!invoice) throw new NotFoundError("Invoice not found");
        if (!invoice.jobCardId) throw new BadRequestError("Only job bills can be cancelled through this action");
        const billedJob = await transaction.jobCard.findUnique({
          where: { id: invoice.jobCardId },
          select: { jobType: true, vehicleId: true },
        });
        const pdiBill = billedJob?.jobType === "PDI";
        if (pdiBill !== Boolean(options.pdi))
          throw new BadRequestError(pdiBill ? "Cancel PDI bills from the PDI menu" : "This is not a PDI bill");
        if (!remark.trim()) throw new BadRequestError("A cancellation remark is required");
        if (!isActiveBillStatus(invoice.status))
          throw new BadRequestError("This bill is already cancelled");
        if (
          invoice.tallyPostedAt ||
          (await transaction.tallyPostingLog.findFirst({
            where: {
              documentType: "JOB_BILL",
              documentId: id,
              status: { in: ["EXPORTED", "POSTED"] },
            },
          }))
        ) {
          throw new BadRequestError(
            "A bill exported or posted to Tally cannot be cancelled",
          );
        }
        await transaction.tallyPostingLog.updateMany({
          where: {
            documentType: "JOB_BILL",
            documentId: id,
            status: "EXPORTED",
          },
          data: { status: "INVALIDATED" },
        });
        const [paymentCount, legacyReceiptCount, allocationCount] =
          await Promise.all([
            transaction.payment.count({
              where: { invoiceId: id, receiptId: null },
            }),
            transaction.receipt.count({
              where: { invoiceId: id, status: "ACTIVE" },
            }),
            transaction.receiptAllocation.count({
              where: { invoiceId: id, reversedAt: null },
            }),
          ]);
        if (paymentCount + legacyReceiptCount + allocationCount > 0) {
          throw new ConflictError(
            "A bill with allocated receipts or payments cannot be cancelled",
          );
        }

        const cancelled = await transaction.invoice.update({
          where: { id },
          data: {
            status: "Cancelled",
            cancelledAt: new Date(),
            cancelledById,
            cancelRemark: remark,
          },
        });
        // TODO(confirm): a cancelled bill retires its grant. Rebilling requires fresh VP approval.
        const grant = await transaction.oneTimeCreditGrant.findUnique({ where: { invoiceId: id } });
        if (grant && grant.status === "USED") {
          await transaction.oneTimeCreditGrant.update({ where: { id: grant.id }, data: { status: "CANCELLED", closedAt: new Date() } });
          await transaction.creditControlRequest.update({ where: { id: grant.id }, data: { status: "CLOSED" } });
          await transaction.estimate.updateMany({ where: { grantId: grant.id, jobCardId: grant.jobCardId },
            data: { payWithCredit: false, grantId: null, creditPortion: 0, cashPortion: 0 } });
        }
        for (const linkedCard of invoice.jobCards?.length
          ? invoice.jobCards
          : [{ id: invoice.jobCardId }]) {
          await transaction.$queryRaw(
            Prisma.sql`SELECT id FROM "JobCard" WHERE id = ${linkedCard.id} FOR UPDATE`,
          );
          const card = await transaction.jobCard.findUnique({
            where: { id: linkedCard.id },
          });
          if (
            card?.deliveredAt ||
            (card && ["DELIVERED", "Closed"].includes(card.status))
          )
            throw new ConflictError("A delivered job bill cannot be cancelled");
          await transaction.jobCardStatusHistory.create({
            data: {
              jobCardId: linkedCard.id,
              fromStatus: "BILLED",
              toStatus: "READY",
              actorId: cancelledById,
              remarks: remark,
            },
          });
          await transaction.jobCard.updateMany({
            where: { id: linkedCard.id, billedAt: { not: null } },
            data: { billedAt: null, status: "READY" },
          });
          // A cancelled bill returns the job to the billing step.
          await syncStage(transaction, linkedCard.id, cancelledById);
        }
        // A cancelled PDI bill undoes "PDI done" unless another active PDI bill exists for the vehicle.
        if (pdiBill && billedJob?.vehicleId) {
          const otherPdiBill = await transaction.invoice.findFirst({
            where: { id: { not: id }, jobCard: { vehicleId: billedJob.vehicleId, jobType: "PDI" }, status: { notIn: ["Cancelled", "CANCELLED", "Canceled", "CANCELED", "VOID", "Void"] } },
            orderBy: { issuedDate: "desc" }, select: { issuedDate: true },
          });
          await transaction.vehicle.update({ where: { id: billedJob.vehicleId }, data: { pdiDone: !!otherPdiBill, pdiDate: otherPdiBill?.issuedDate ?? null } });
        }
        return cancelled;
      },
      { ...JOB_CARD_TRANSACTION, isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
