import { JOB_CARD_TRANSACTION } from "../../shared/job-card-transaction";
import { Prisma, type PartStockAnswer } from "@prisma/client";
import type { z } from "zod";
import prisma from "../../prisma/client";
import { PERMISSIONS, ROLES } from "../../shared/constants/roles";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/appError";
import { drainJobcardNotifications } from "../notification/jobcard-notification-router";
import { categoryOf } from "../reports/report.logic";
import { DIAGNOSIS_REVIEWERS } from "./job-diagnosis.logic";
import {
  expectedDateProblem,
  lagosDay,
  lagosNoon,
  partsCheckProblems,
  partsCheckSummary,
  queryAnswerSummary,
  rateDifference,
  suggestedAnswer,
  type answerQueryBody,
  type applyOptionBody,
  type askQueryBody,
  type PartAnswerInput,
  type withdrawQueryBody,
} from "./job-parts-check.logic";
import { STAGE_ROLES, STORE_ROLES, type StageAction, type StageActor } from "./job-stage.logic";
import { followPartsQuery } from "./job-stage.writer";
import { ServiceService } from "./service.service";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;
const lock = (tx: Tx, jobId: string) => tx.$queryRaw(Prisma.sql`SELECT id FROM "JobCard" WHERE id = ${jobId} FOR UPDATE`);

export interface PartsActor extends StageActor {
  permissions: readonly string[];
}

const has = (actor: PartsActor, permission: string) => actor.role === ROLES.SUPER_ADMIN || actor.permissions.includes(permission);
const fullName = (user: { firstName: string; lastName: string } | null | undefined) => (user ? `${user.firstName} ${user.lastName}`.trim() : null);
const isStore = (actor: PartsActor) => STORE_ROLES.includes(actor.role) && has(actor, PERMISSIONS.PARTISSUANCE_CREATE);
const isAdvisorEditor = (actor: PartsActor) =>
  STAGE_ROLES.ESTIMATE.includes(actor.role) && has(actor, PERMISSIONS.JOBCARD_UPDATE) && has(actor, PERMISSIONS.ESTIMATE_CREATE);

const PART_KINDS = ["PART", "OIL"] as const;
const checkItems = (jobId: string) => ({ finding: { jobCardId: jobId, raisedDuringRepair: false }, kind: { in: [...PART_KINDS] } });

// -------------------------------------------------------------------------------------------------
// Facts and side effects for the stage engine

/** The facts the stage rules need at Diagnosis and the parts check. */
export async function loadPartsCheckFacts(db: Db, jobId: string) {
  const [items, check] = await Promise.all([
    db.jobFindingItem.findMany({ where: checkItems(jobId), select: { description: true, stockAnswer: true } }),
    db.jobPartsCheck.findUnique({ where: { jobCardId: jobId }, select: { answeredAt: true } }),
  ]);
  return { partsNeeded: items.length > 0, answered: !!check?.answeredAt, problems: partsCheckProblems(items) };
}

/** Whether a parts query to the store is open for the job (the store holds the estimate until it answers). */
export async function partsQueryOpen(db: Db, jobId: string) {
  return (await db.jobPartsQuery.count({ where: { jobCardId: jobId, status: "OPEN" } })) > 0;
}

/**
 * The side effects of a parts check stage action, under the job lock after its gates passed and before the
 * stage writer moves the owner (the owner follows the parts check record).
 */
export async function applyPartsCheckAction(tx: Tx, jobId: string, action: StageAction, actor: StageActor, note: string | undefined) {
  const now = new Date();
  switch (action) {
    case "SEND_TO_STORE":
      await tx.jobPartsCheck.upsert({
        where: { jobCardId: jobId },
        create: { jobCardId: jobId, sentAt: now, sentById: actor.id },
        update: { sentAt: now, sentById: actor.id, answeredAt: null, answeredById: null, storeNote: null, confirmedAt: null },
      });
      return;
    case "STORE_TO_SUPERVISOR":
      await tx.jobPartsCheck.update({ where: { jobCardId: jobId }, data: { answeredAt: now, answeredById: actor.id, storeNote: note ?? null } });
      return;
    case "RETURN_TO_STORE":
      await tx.jobPartsCheck.update({
        where: { jobCardId: jobId },
        data: { answeredAt: null, answeredById: null, returnedAt: now, returnedById: actor.id, returnedNote: note ?? null },
      });
      return;
    case "RETURN_TO_TECHNICIAN":
      // A new diagnosis is checked again when it comes back.
      await tx.jobPartsCheck.updateMany({ where: { jobCardId: jobId }, data: { answeredAt: null, answeredById: null } });
      return;
    case "SEND_TO_WARRANTY":
    case "SEND_TO_ADVISOR":
      await tx.jobPartsCheck.updateMany({ where: { jobCardId: jobId, answeredAt: { not: null } }, data: { confirmedAt: now } });
      return;
    default:
      return;
  }
}

/** The stage-event note for the store's handoff: a summary of what it found, then its own note. */
export async function partsCheckEventNote(tx: Tx, jobId: string, action: StageAction, note: string | undefined) {
  if (action !== "STORE_TO_SUPERVISOR") return note;
  const items = await tx.jobFindingItem.findMany({ where: checkItems(jobId), select: { stockAnswer: true, changeReason: true } });
  const summary = partsCheckSummary(items);
  return note ? `${summary} ${note}` : summary;
}

// -------------------------------------------------------------------------------------------------
// Stock and related parts

interface StockFigures {
  onHand: number;
  reserved: number;
  available: number;
  rack: string | null;
}

async function stockAt(db: Db, branchId: string, partIds: string[]): Promise<Map<string, StockFigures>> {
  if (!partIds.length) return new Map();
  const rows = await db.inventoryStock.findMany({
    where: { branchId, partId: { in: [...new Set(partIds)] } },
    select: { partId: true, quantity: true, reservedQuantity: true, rackLocation: true },
  });
  return new Map(
    rows.map((row) => [
      row.partId,
      { onHand: row.quantity, reserved: row.reservedQuantity, available: Math.max(0, row.quantity - row.reservedQuantity), rack: row.rackLocation ?? null },
    ]),
  );
}
const NO_STOCK: StockFigures = { onHand: 0, reserved: 0, available: 0, rack: null };

const partSelect = {
  id: true,
  partNumber: true,
  name: true,
  uom: true,
  partFlag: true,
  retailRate: true,
  partStatus: true,
  mainPartId: true,
  sourceOfPartId: true,
  taxCategory: true,
  reportTaxCategoryCode: true,
} satisfies Prisma.SparePartSelect;
type PartRow = Prisma.SparePartGetPayload<{ select: typeof partSelect }>;

const rateText = (rate: number | null) => (rate == null ? null : new Prisma.Decimal(rate).toFixed(2));

/**
 * Parts that can stand in for a part: its alternates (supersession, both ways) and its other sources
 * (local, used or repaired records of the same part). Active parts only.
 */
async function relatedParts(db: Db, part: Pick<PartRow, "id" | "mainPartId" | "sourceOfPartId">) {
  const or: Prisma.SparePartWhereInput[] = [{ mainPartId: part.id }, { sourceOfPartId: part.id }];
  if (part.mainPartId) or.push({ id: part.mainPartId }, { mainPartId: part.mainPartId });
  if (part.sourceOfPartId) or.push({ id: part.sourceOfPartId }, { sourceOfPartId: part.sourceOfPartId });
  const rows = await db.sparePart.findMany({ where: { OR: or, id: { not: part.id }, partStatus: "ACTIVE" }, select: partSelect, take: 20, orderBy: [{ partNumber: "asc" }] });
  return rows.map((row) => {
    const source =
      row.sourceOfPartId === part.id || row.id === part.sourceOfPartId || (!!part.sourceOfPartId && row.sourceOfPartId === part.sourceOfPartId);
    return { row, relation: source ? ("SOURCE" as const) : ("ALTERNATE" as const) };
  });
}

function partOption(row: PartRow, stock: StockFigures, relation: "ALTERNATE" | "SOURCE" | "SEARCH") {
  return {
    id: row.id,
    partNumber: row.partNumber,
    name: row.name,
    uom: row.uom,
    partFlag: row.partFlag,
    relation,
    retailRate: rateText(row.retailRate),
    available: stock.available,
    rack: stock.rack,
  };
}

// -------------------------------------------------------------------------------------------------

export class JobPartsCheckService {
  private readonly estimates = new ServiceService();

  private async job(db: Db, jobId: string) {
    const job = await db.jobCard.findUnique({
      where: { id: jobId },
      select: { id: true, jobNumber: true, branchId: true, stage: true, stageOwnerRole: true, partsCheck: { include: { sentBy: true, answeredBy: true, returnedBy: true } } },
    });
    if (!job) throw new NotFoundError("Job card not found");
    return job;
  }

  /** The parts check for one job: every part the technician asked for, the stock and the store's answers. */
  async view(jobId: string, actor: PartsActor) {
    const job = await this.job(prisma, jobId);
    const items = await prisma.jobFindingItem.findMany({
      where: checkItems(jobId),
      orderBy: [{ finding: { createdAt: "asc" } }, { sortOrder: "asc" }],
      include: {
        finding: { select: { id: true, causeAndDefect: true, complaint: { select: { description: true } } } },
        storeCheckedBy: { select: { firstName: true, lastName: true } },
      },
    });
    const partIds = [...new Set(items.flatMap((item) => [item.referenceId, ...(item.requestedPartId ? [item.requestedPartId] : [])]))];
    const parts = new Map((await prisma.sparePart.findMany({ where: { id: { in: partIds } }, select: partSelect })).map((row) => [row.id, row]));
    const related = new Map<string, Awaited<ReturnType<typeof relatedParts>>>();
    for (const id of new Set(items.map((item) => item.referenceId))) {
      const part = parts.get(id);
      related.set(id, part ? await relatedParts(prisma, part) : []);
    }
    const stock = await stockAt(prisma, job.branchId, [...partIds, ...[...related.values()].flat().map(({ row }) => row.id)]);
    const check = job.partsCheck;
    const atCheck = job.stage === "PARTS_CHECK";
    return {
      jobCardId: job.id,
      jobNumber: job.jobNumber,
      stage: job.stage,
      subStep: atCheck ? (check?.answeredAt ? ("PARTS_REVIEW" as const) : ("STORE_CHECK" as const)) : null,
      check: check && {
        sentAt: check.sentAt,
        sentBy: fullName(check.sentBy),
        answeredAt: check.answeredAt,
        answeredBy: fullName(check.answeredBy),
        storeNote: check.storeNote,
        returnedAt: check.returnedAt,
        returnedBy: fullName(check.returnedBy),
        returnedNote: check.returnedNote,
        confirmedAt: check.confirmedAt,
      },
      access: {
        canAnswer: atCheck && !!check && !check.answeredAt && isStore(actor),
        canReview: atCheck && !!check?.answeredAt && DIAGNOSIS_REVIEWERS.includes(actor.role),
      },
      problems: partsCheckProblems(items),
      summary: items.some((item) => item.stockAnswer) ? partsCheckSummary(items) : null,
      today: lagosDay(new Date()),
      items: items.map((item) => {
        const part = parts.get(item.referenceId);
        const figures = stock.get(item.referenceId) ?? NO_STOCK;
        const quantity = item.quantity.toNumber();
        const requested = item.requestedPartId || item.requestedQuantity ? parts.get(item.requestedPartId ?? item.referenceId) : null;
        return {
          id: item.id,
          findingId: item.findingId,
          request: item.finding.complaint?.description ?? null,
          finding: item.finding.causeAndDefect || null,
          kind: item.kind,
          sparePartId: item.referenceId,
          partNumber: part?.partNumber ?? null,
          partFlag: part?.partFlag ?? null,
          description: item.description,
          quantity: item.quantity.toFixed(2),
          uom: part?.uom ?? null,
          retailRate: rateText(part?.retailRate ?? null),
          stock: figures,
          suggested: suggestedAnswer(figures.available, quantity),
          answer: item.stockAnswer
            ? {
                stockAnswer: item.stockAnswer,
                available: item.stockAvailable?.toFixed(2) ?? null,
                expectedOn: item.expectedAt ? lagosDay(item.expectedAt) : null,
                note: item.storeNote,
                by: fullName(item.storeCheckedBy),
                at: item.storeCheckedAt,
              }
            : null,
          change:
            item.requestedPartId || item.requestedQuantity
              ? {
                  reason: item.changeReason,
                  partNumber: requested?.partNumber ?? null,
                  partFlag: requested?.partFlag ?? null,
                  description: item.requestedDescription ?? item.description,
                  quantity: (item.requestedQuantity ?? item.quantity).toFixed(2),
                }
              : null,
          related: (related.get(item.referenceId) ?? []).map(({ row, relation }) => partOption(row, stock.get(row.id) ?? NO_STOCK, relation)),
        };
      }),
    };
  }

  /** Any active part, for the store's "Change part" search, with its stock at the job's branch. */
  async searchParts(jobId: string, q: string) {
    const job = await this.job(prisma, jobId);
    const term = q.trim();
    const rows = await prisma.sparePart.findMany({
      where: {
        partStatus: "ACTIVE",
        ...(term ? { OR: [{ name: { contains: term, mode: "insensitive" } }, { partNumber: { contains: term, mode: "insensitive" } }] } : {}),
      },
      orderBy: [{ name: "asc" }, { partNumber: "asc" }],
      take: 20,
      select: partSelect,
    });
    const stock = await stockAt(prisma, job.branchId, rows.map((row) => row.id));
    return { options: rows.map((row) => partOption(row, stock.get(row.id) ?? NO_STOCK, "SEARCH")) };
  }

  /** The store answers one part: stock, order date, not available, and optionally a different part or quantity. */
  async answerItem(jobId: string, itemId: string, input: PartAnswerInput, actor: PartsActor) {
    await prisma.$transaction(async (tx) => {
      await lock(tx, jobId);
      const job = await this.job(tx, jobId);
      if (!isStore(actor)) throw new ForbiddenError("Only store staff answer the parts check.");
      if (job.stage !== "PARTS_CHECK" || !job.partsCheck)
        throw new ConflictError("This job is not at the parts check any more. Reload the job.").withCode("PARTS_CHECK_CLOSED");
      if (job.partsCheck.answeredAt)
        throw new ConflictError("The store has already sent its answers to the workshop supervisor. The supervisor can return the check to the store.").withCode("PARTS_CHECK_CLOSED");
      const item = await tx.jobFindingItem.findFirst({ where: { id: itemId, ...checkItems(jobId) } });
      if (!item) throw new NotFoundError("This part is no longer on the job. Reload the job.");
      const dateProblem = expectedDateProblem(input.expectedOn, lagosDay(new Date()));
      if (dateProblem) throw new BadRequestError(dateProblem).withCode("FIELD_VALIDATION", { field: "expectedOn" });

      const change: Prisma.JobFindingItemUncheckedUpdateInput = {};
      let partId = item.referenceId;
      if (input.restoreRequested) {
        if (!item.requestedPartId && !item.requestedQuantity) throw new BadRequestError("This part was not changed. Nothing to go back to.");
        partId = item.requestedPartId ?? item.referenceId;
        Object.assign(change, {
          referenceId: partId,
          description: item.requestedDescription ?? item.description,
          quantity: item.requestedQuantity ?? item.quantity,
          requestedPartId: null,
          requestedDescription: null,
          requestedQuantity: null,
          changeReason: null,
        });
      } else if (input.replacement && input.replacement.sparePartId !== item.referenceId) {
        const part = await tx.sparePart.findFirst({ where: { id: input.replacement.sparePartId, partStatus: "ACTIVE" }, select: partSelect });
        if (!part) throw new BadRequestError("Choose an active part from the list.").withCode("FIELD_VALIDATION", { field: "replacement" });
        const duplicate = await tx.jobFindingItem.findFirst({ where: { findingId: item.findingId, referenceId: part.id, id: { not: item.id } }, select: { id: true } });
        if (duplicate) throw new BadRequestError(`${part.name} is already on this finding. Answer that line instead.`).withCode("FIELD_VALIDATION", { field: "replacement" });
        partId = part.id;
        const backToRequested = part.id === item.requestedPartId;
        Object.assign(change, {
          referenceId: part.id,
          description: part.name,
          kind: categoryOf(part) === "OIL" ? "OIL" : "PART",
          requestedPartId: backToRequested ? null : (item.requestedPartId ?? item.referenceId),
          requestedDescription: backToRequested ? null : (item.requestedDescription ?? item.description),
          changeReason: backToRequested ? null : input.replacement.reason,
        });
      }
      if (input.quantity !== undefined && !new Prisma.Decimal(input.quantity).equals(item.quantity) && !input.restoreRequested) {
        change.quantity = new Prisma.Decimal(input.quantity);
        if (!item.requestedQuantity) change.requestedQuantity = item.quantity;
      }
      const figures = (await stockAt(tx, job.branchId, [partId])).get(partId) ?? NO_STOCK;
      const now = new Date();
      await tx.jobFindingItem.update({
        where: { id: item.id },
        data: {
          ...change,
          stockAnswer: input.answer as PartStockAnswer,
          stockAvailable: new Prisma.Decimal(figures.available),
          expectedAt: input.answer === "ORDER_REQUIRED" && input.expectedOn ? lagosNoon(input.expectedOn) : null,
          storeNote: input.note?.trim() || null,
          storeCheckedById: actor.id,
          storeCheckedAt: now,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "JOB_PARTS_CHECK_ANSWERED",
          details: JSON.stringify({
            jobCardId: jobId,
            branchId: job.branchId,
            findingItemId: item.id,
            answer: input.answer,
            fromPartId: item.referenceId,
            toPartId: partId,
            reason: input.replacement?.reason ?? (input.restoreRequested ? "RESTORED" : null),
            quantity: change.quantity ? String(change.quantity) : undefined,
          }),
        },
      });
    }, JOB_CARD_TRANSACTION);
    return this.view(jobId, actor);
  }

  // -----------------------------------------------------------------------------------------------
  // Price queries at the estimate

  /** The parts queries on the job's current estimate: the open one and those answered, with live prices. */
  async queries(jobId: string, actor: PartsActor) {
    const job = await this.job(prisma, jobId);
    const estimate = await prisma.estimate.findFirst({
      where: { jobCardId: jobId },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { id: true, approvals: { select: { id: true } } },
    });
    const queries = estimate
      ? await prisma.jobPartsQuery.findMany({
          where: { jobCardId: jobId, estimateId: estimate.id, status: { in: ["OPEN", "ANSWERED"] } },
          orderBy: { askedAt: "desc" },
          take: 5,
          include: {
            askedBy: { select: { firstName: true, lastName: true } },
            answeredBy: { select: { firstName: true, lastName: true } },
            lines: { orderBy: { sortOrder: "asc" }, include: { options: { orderBy: { sortOrder: "asc" } } } },
          },
        })
      : [];
    const partIds = queries.flatMap((query) => query.lines.flatMap((line) => [line.sparePartId, ...line.options.map((option) => option.sparePartId)]));
    const [parts, stock] = await Promise.all([
      prisma.sparePart.findMany({ where: { id: { in: [...new Set(partIds)] } }, select: partSelect }),
      stockAt(prisma, job.branchId, partIds),
    ]);
    const partOf = new Map(parts.map((row) => [row.id, row]));
    const undecided = !!estimate && !estimate.approvals.length;
    const open = queries.some((query) => query.status === "OPEN");
    const atEstimate = job.stage === "ESTIMATE";
    return {
      jobCardId: job.id,
      estimateId: estimate?.id ?? null,
      access: {
        canAsk: atEstimate && undecided && !open && isAdvisorEditor(actor),
        canAnswer: atEstimate && open && isStore(actor),
        canApply: atEstimate && undecided && isAdvisorEditor(actor),
      },
      queries: queries.map((query) => ({
        id: query.id,
        status: query.status,
        note: query.note,
        askedBy: fullName(query.askedBy),
        askedAt: query.askedAt,
        answeredBy: fullName(query.answeredBy),
        answeredAt: query.answeredAt,
        answerNote: query.answerNote,
        lines: query.lines.map((line) => {
          const current = partOf.get(line.sparePartId);
          return {
            id: line.id,
            sparePartId: line.sparePartId,
            partNumber: current?.partNumber ?? null,
            partFlag: current?.partFlag ?? null,
            description: line.description,
            quantity: line.quantity.toFixed(2),
            rate: line.rate.toFixed(2),
            available: (stock.get(line.sparePartId) ?? NO_STOCK).available,
            noOption: line.noOption,
            storeNote: line.storeNote,
            appliedPartId: line.appliedPartId,
            appliedAt: line.appliedAt,
            options: line.options.flatMap((option) => {
              const row = partOf.get(option.sparePartId);
              if (!row) return [];
              const rate = rateText(row.retailRate);
              return [
                {
                  ...partOption(row, stock.get(row.id) ?? NO_STOCK, "SEARCH"),
                  note: option.note,
                  // Per unit: positive is cheaper for the customer.
                  savingPerUnit: rate ? rateDifference(line.rate, rate) : null,
                },
              ];
            }),
          };
        }),
      })),
    };
  }

  /** Suggestions for one queried line: alternates and other sources of its part, with stock and price. */
  async querySuggestions(jobId: string, lineId: string) {
    const job = await this.job(prisma, jobId);
    const line = await prisma.jobPartsQueryLine.findFirst({ where: { id: lineId, query: { jobCardId: jobId } } });
    if (!line) throw new NotFoundError("This line is no longer on the query. Reload the job.");
    const part = await prisma.sparePart.findUnique({ where: { id: line.sparePartId }, select: partSelect });
    const related = part ? await relatedParts(prisma, part) : [];
    const stock = await stockAt(prisma, job.branchId, related.map(({ row }) => row.id));
    return {
      options: related
        .map(({ row, relation }) => ({ ...partOption(row, stock.get(row.id) ?? NO_STOCK, relation), savingPerUnit: row.retailRate == null ? null : rateDifference(line.rate, row.retailRate) }))
        // Cheapest first: the customer asked for a lower price.
        .sort((a, b) => Number(b.savingPerUnit ?? "-1e12") - Number(a.savingPerUnit ?? "-1e12")),
    };
  }

  /** The advisor asks the store for other parts for lines on the estimate the customer has not answered yet. */
  async ask(jobId: string, body: z.infer<typeof askQueryBody>, actor: PartsActor) {
    await prisma.$transaction(async (tx) => {
      await lock(tx, jobId);
      if (await tx.jobPartsQuery.findUnique({ where: { requestId: body.requestId }, select: { id: true } })) return;
      const job = await this.job(tx, jobId);
      if (!isAdvisorEditor(actor)) throw new ForbiddenError("Only the service advisor can ask the store about parts on the estimate.");
      if (job.stage !== "ESTIMATE") throw new ConflictError("The job is not at the estimate step any more. Reload the job.");
      const estimate = await tx.estimate.findFirst({
        where: { jobCardId: jobId },
        orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        include: { approvals: { select: { id: true } }, lines: true },
      });
      if (!estimate || estimate.id !== body.estimateId) throw new ConflictError("This estimate has a newer revision. Reload the estimate.");
      if (estimate.approvals.length)
        throw new ConflictError("The customer has already answered this estimate. Ask the store before the customer answers.");
      if (await partsQueryOpen(tx, jobId)) throw new ConflictError("A parts query is already with the store. Wait for the answer or withdraw it first.");
      const lines = estimate.lines.filter((line) => body.lineIds.includes(line.id));
      if (lines.length !== new Set(body.lineIds).size || lines.some((line) => line.type !== "PART" || !line.referenceId))
        throw new BadRequestError("Choose part lines on this estimate.").withCode("FIELD_VALIDATION", { field: "lineIds" });
      await tx.jobPartsQuery.create({
        data: {
          jobCardId: jobId,
          estimateId: estimate.id,
          note: body.note.trim(),
          askedById: actor.id,
          requestId: body.requestId,
          lines: {
            create: lines.map((line, index) => ({
              findingItemId: line.findingItemId,
              sparePartId: line.referenceId!,
              description: line.description,
              quantity: line.quantity,
              rate: line.rate,
              sortOrder: index,
            })),
          },
        },
      });
      await tx.auditLog.create({
        data: { userId: actor.id, action: "JOB_PARTS_QUERY_ASKED", details: JSON.stringify({ jobCardId: jobId, branchId: job.branchId, estimateId: estimate.id, lines: lines.length }) },
      });
      await followPartsQuery(tx, jobId, actor.id, { action: "PARTS_QUERY_ASKED", note: body.note.trim(), requestId: body.requestId });
    }, JOB_CARD_TRANSACTION);
    await drainJobcardNotifications(jobId);
    return this.queries(jobId, actor);
  }

  /** The advisor takes the query back (the customer agreed after all, say). The job returns to the advisor. */
  async withdraw(jobId: string, body: z.infer<typeof withdrawQueryBody>, actor: PartsActor) {
    await prisma.$transaction(async (tx) => {
      await lock(tx, jobId);
      if (!isAdvisorEditor(actor)) throw new ForbiddenError("Only the service advisor can withdraw a parts query.");
      const query = await tx.jobPartsQuery.findFirst({ where: { id: body.queryId, jobCardId: jobId } });
      if (!query) throw new NotFoundError("This parts query is no longer on the job. Reload the job.");
      if (query.status !== "OPEN") return;
      await tx.jobPartsQuery.update({ where: { id: query.id }, data: { status: "WITHDRAWN" } });
      await tx.auditLog.create({ data: { userId: actor.id, action: "JOB_PARTS_QUERY_WITHDRAWN", details: JSON.stringify({ jobCardId: jobId, queryId: query.id }) } });
      await followPartsQuery(tx, jobId, actor.id, { action: "PARTS_QUERY_WITHDRAWN" });
    }, JOB_CARD_TRANSACTION);
    return this.queries(jobId, actor);
  }

  /** The store answers the open query: parts to offer for each line, or no other option. Back to the advisor. */
  async answer(jobId: string, body: z.infer<typeof answerQueryBody>, actor: PartsActor) {
    await prisma.$transaction(async (tx) => {
      await lock(tx, jobId);
      if (!isStore(actor)) throw new ForbiddenError("Only store staff answer a parts query.");
      const query = await tx.jobPartsQuery.findFirst({ where: { jobCardId: jobId, status: "OPEN" }, include: { lines: true } });
      if (!query) {
        if (await tx.jobStageEvent.findUnique({ where: { jobCardId_requestId: { jobCardId: jobId, requestId: body.requestId } }, select: { id: true } })) return;
        throw new ConflictError("There is no open parts query on this job. Reload the job.");
      }
      const missing = query.lines.filter((line) => !body.lines.some((answer) => answer.lineId === line.id));
      if (missing.length) throw new BadRequestError(`Answer every part on the query. ${missing[0].description} has no answer yet.`).withCode("FIELD_VALIDATION", { field: "lines" });
      const optionIds = [...new Set(body.lines.flatMap((line) => line.optionPartIds))];
      const valid = new Set(
        (await tx.sparePart.findMany({ where: { id: { in: optionIds }, partStatus: "ACTIVE" }, select: { id: true } })).map((row) => row.id),
      );
      for (const answer of body.lines) {
        const line = query.lines.find((row) => row.id === answer.lineId);
        if (!line) throw new BadRequestError("A line on your answer is not on this query. Reload the job.");
        if (answer.optionPartIds.some((id) => !valid.has(id))) throw new BadRequestError("Choose active parts from the list.").withCode("FIELD_VALIDATION", { field: "optionPartIds" });
        if (answer.optionPartIds.includes(line.sparePartId))
          throw new BadRequestError(`${line.description} is already on the estimate. Offer a different part.`).withCode("FIELD_VALIDATION", { field: "optionPartIds" });
        await tx.jobPartsQueryOption.deleteMany({ where: { lineId: line.id } });
        if (answer.optionPartIds.length)
          await tx.jobPartsQueryOption.createMany({ data: answer.optionPartIds.map((sparePartId, index) => ({ lineId: line.id, sparePartId, sortOrder: index })) });
        await tx.jobPartsQueryLine.update({ where: { id: line.id }, data: { noOption: answer.noOption, storeNote: answer.note?.trim() || null } });
      }
      const answerNote = body.note?.trim() || null;
      await tx.jobPartsQuery.update({ where: { id: query.id }, data: { status: "ANSWERED", answeredById: actor.id, answeredAt: new Date(), answerNote } });
      const summary = queryAnswerSummary(body.lines.map((line) => ({ optionCount: line.optionPartIds.length, noOption: line.noOption })));
      await tx.auditLog.create({ data: { userId: actor.id, action: "JOB_PARTS_QUERY_ANSWERED", details: JSON.stringify({ jobCardId: jobId, queryId: query.id, options: optionIds.length }) } });
      await followPartsQuery(tx, jobId, actor.id, {
        action: "PARTS_QUERY_ANSWERED",
        note: answerNote ? `${summary} Store note: ${answerNote}` : summary,
        requestId: body.requestId,
      });
    }, JOB_CARD_TRANSACTION);
    await drainJobcardNotifications(jobId);
    return this.queries(jobId, actor);
  }

  /**
   * "Use this part": the advisor puts one of the store's parts on the estimate in place of the queried one.
   * The undecided estimate is saved in place (repriced, presentation cleared) and the finding records the change.
   */
  async applyOption(jobId: string, body: z.infer<typeof applyOptionBody>, actor: PartsActor) {
    if (!isAdvisorEditor(actor)) throw new ForbiddenError("Only the service advisor can change the estimate.");
    const job = await this.job(prisma, jobId);
    if (job.stage !== "ESTIMATE") throw new ConflictError("The job is not at the estimate step any more. Reload the job.");
    const line = await prisma.jobPartsQueryLine.findFirst({
      where: { id: body.lineId, query: { jobCardId: jobId } },
      include: { options: true, query: { select: { id: true, status: true, estimateId: true, answeredById: true } } },
    });
    if (!line) throw new NotFoundError("This line is no longer on the parts query. Reload the estimate.");
    if (line.query.status !== "ANSWERED") throw new ConflictError("The store has not answered this parts query yet.");
    if (!line.options.some((option) => option.sparePartId === body.sparePartId)) throw new BadRequestError("Choose one of the parts the store offered.");
    const estimate = await prisma.estimate.findFirst({
      where: { jobCardId: jobId },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      include: { approvals: { select: { id: true } }, lines: { orderBy: { sortOrder: "asc" } } },
    });
    if (!estimate || estimate.id !== line.query.estimateId) throw new ConflictError("The estimate has a newer revision since the store answered. Ask the store again.");
    if (estimate.approvals.length) throw new ConflictError("The customer has already answered this estimate. It cannot be changed now.");
    const target = estimate.lines.find(
      (row) => row.type === "PART" && (line.findingItemId ? row.findingItemId === line.findingItemId : row.referenceId === line.sparePartId),
    );
    if (!target) throw new ConflictError(`${line.description} is no longer on the estimate.`);
    if (estimate.lines.some((row) => row.id !== target.id && row.type.replace("INCLUDED_", "") === "PART" && row.referenceId === body.sparePartId))
      throw new ConflictError("That part is already on the estimate.");
    const part = await prisma.sparePart.findFirst({ where: { id: body.sparePartId, partStatus: "ACTIVE" }, select: partSelect });
    if (!part) throw new ConflictError("That part is no longer active. Ask the store for another option.");

    const lines = estimate.lines
      .filter((row) => ["PART", "LABOUR", "SERVICE"].includes(row.type) && row.referenceId)
      .map((row) => ({
        type: row.type as "PART" | "LABOUR" | "SERVICE",
        referenceId: row.id === target.id ? part.id : row.referenceId!,
        quantity: row.quantity.toNumber(),
        payer: row.payer,
        findingItemId: row.findingItemId,
        complaintId: row.complaintId,
      }));
    await this.estimates.addEstimate(
      jobId,
      { description: estimate.description, upfrontPaymentPercent: estimate.upfrontPaymentPercent.toNumber(), lines },
      actor.id,
      undefined,
      { draft: { estimateId: estimate.id, updatedAt: estimate.updatedAt } },
    );
    await prisma.$transaction(async (tx) => {
      await lock(tx, jobId);
      if (line.findingItemId) {
        const item = await tx.jobFindingItem.findUnique({ where: { id: line.findingItemId } });
        if (item) {
          const figures = (await stockAt(tx, job.branchId, [part.id])).get(part.id) ?? NO_STOCK;
          const backToRequested = part.id === item.requestedPartId;
          await tx.jobFindingItem.update({
            where: { id: item.id },
            data: {
              referenceId: part.id,
              description: part.name,
              kind: categoryOf(part) === "OIL" ? "OIL" : "PART",
              requestedPartId: backToRequested ? null : (item.requestedPartId ?? item.referenceId),
              requestedDescription: backToRequested ? null : (item.requestedDescription ?? item.description),
              changeReason: backToRequested ? null : "CHEAPER_OPTION",
              stockAnswer: suggestedAnswer(figures.available, item.quantity.toNumber()),
              stockAvailable: new Prisma.Decimal(figures.available),
              expectedAt: null,
              storeCheckedById: line.query.answeredById,
              storeCheckedAt: new Date(),
            },
          });
        }
      }
      await tx.jobPartsQueryLine.update({ where: { id: line.id }, data: { appliedPartId: part.id, appliedAt: new Date() } });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "JOB_PARTS_QUERY_OPTION_USED",
          details: JSON.stringify({ jobCardId: jobId, branchId: job.branchId, queryLineId: line.id, fromPartId: line.sparePartId, toPartId: part.id, estimateId: estimate.id }),
        },
      });
    }, JOB_CARD_TRANSACTION);
    return this.queries(jobId, actor);
  }
}
