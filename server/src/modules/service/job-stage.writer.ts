import { coveredDelivery } from "../credit-control/estimate-credit";
import { JOB_CARD_TRANSACTION } from "../../shared/job-card-transaction";
import { Prisma, type JobStage } from "@prisma/client";
import prisma from "../../prisma/client";
import { drainJobcardNotifications } from "../notification/jobcard-notification-router";
import { enqueueWorkshopNotification } from "../notification/workshop-notification-outbox";
import { ROLES } from "../../shared/constants/roles";
import { normaliseJobStatus, reconcileStage, stageAllowsStatus, stageOwnerFor, type StageAction, type StageOwner } from "./job-stage.logic";
import { QC_STATE_SELECT, qcStateFrom, supersedeCurrentInspection } from "./job-qc-state";
import { isAdvanceSettled } from "./job-deposit.service";
import { hasBalanceToCollect } from "./job-bill-balance";

/**
 * The only code that writes JobCard.stage, stageOwnerId, stageOwnerRole and stageEnteredAt.
 * Every path that changes a job's status or QC result calls syncStage in the same transaction,
 * so stage and status can never disagree. Stage-only moves go through moveStage.
 */

export interface StageContext {
  /**
   * OPENED when the job is created; ASSIGNED when the supervisor assigns the technician and bay;
   * ADVANCE_REQUESTED when the advisor notifies the billing officer.
   */
  action?: StageAction | "OPENED" | "ASSIGNED" | "ADVANCE_REQUESTED" | "PARTS_QUERY_ASKED" | "PARTS_QUERY_ANSWERED" | "PARTS_QUERY_WITHDRAWN";
  requestId?: string;
  note?: string | null;
}

const stageJob = {
  id: true,
  branchId: true,
  jobNumber: true,
  status: true,
  stage: true,
  stageOwnerId: true,
  stageOwnerRole: true,
  ...QC_STATE_SELECT,
  technicianId: true,
  qualityInspectorId: true,
  serviceAdvisorId: true,
  deliveryAdvisorId: true,
  createdById: true,
  customerId: true,
  promisedAt: true,
  creditApprovedById: true,
  diagnosis: { select: { submittedAt: true } },
} satisfies Prisma.JobCardSelect;

export type StageJob = Prisma.JobCardGetPayload<{ select: typeof stageJob }>;

export interface StageWrite {
  stage: JobStage;
  stageOwnerId: string | null;
  stageOwnerRole: string | null;
  stageEnteredAt: Date;
  eventId: string;
}

/**
 * Who holds a locked job at a stage. Besides its own fields: whether its findings are with the workshop
 * manager, whether the billing officer holds it for the advance (asked and not settled yet), and whether
 * its invoice still has a balance to collect.
 */
async function ownerOf(tx: Prisma.TransactionClient, stage: JobStage, job: StageJob): Promise<StageOwner> {
  const advanceHeldByBilling =
    stage === "ESTIMATE" && job.stage === "ESTIMATE" && job.stageOwnerRole === ROLES.BILLING_OFFICER && !(await isAdvanceSettled(tx, job.id));
  const balanceDue = stage === "BILLING" && normaliseJobStatus(job.status) === "BILLED" && (await hasBalanceToCollect(tx, job.id));
  const partsCheckAnswered =
    stage === "PARTS_CHECK" && !!(await tx.jobPartsCheck.findUnique({ where: { jobCardId: job.id }, select: { answeredAt: true } }))?.answeredAt;
  const partsQueryOpen = stage === "ESTIMATE" && (await tx.jobPartsQuery.count({ where: { jobCardId: job.id, status: "OPEN" } })) > 0;
  return stageOwnerFor(stage, {
    ...job,
    diagnosisSubmitted: !!job.diagnosis?.submittedAt,
    advanceHeldByBilling: advanceHeldByBilling && !partsQueryOpen,
    balanceDue,
    partsCheckAnswered,
    partsQueryOpen,
  });
}

/** The billing officer hands the job back to the service advisor: what the advisor does next. */
const HAND_BACK_NOTES: Partial<Record<JobStage, string>> = {
  ESTIMATE: "The advance is settled. Release the job to the workshop.",
  BILLING: "Nothing is left to collect on the bill. Send the vehicle to delivery.",
};

function handBackNote(job: StageJob, toStage: JobStage, owner: StageOwner, ctx: StageContext | undefined): string | null {
  const handBack = job.stage === toStage && job.stageOwnerRole === ROLES.BILLING_OFFICER && owner.ownerRole === ROLES.SERVICE_ADVISOR;
  if (!handBack) return null;
  return ctx?.note?.trim() || HAND_BACK_NOTES[toStage] || null;
}

/** Handoffs whose note goes to the new owner as "Job returned to you ... Note: ...". */
const RETURN_NOTE_ACTIONS = new Set<string>(["RETURN_TO_TECHNICIAN", "RETURN_TO_STORE", "PARTS_QUERY_ANSWERED"]);
/** Handoffs whose note goes to the new owner as "Job sent to you ... Note: ...". */
const SEND_NOTE_ACTIONS = new Set<string>(["SEND_TO_STORE", "STORE_TO_SUPERVISOR", "PARTS_QUERY_ASKED"]);

async function lockStageJob(tx: Prisma.TransactionClient, jobCardId: string) {
  // Same row lock the job-card workflow takes; re-locking inside one transaction is a no-op.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "JobCard" WHERE id = ${jobCardId} FOR UPDATE`);
  return tx.jobCard.findUniqueOrThrow({ where: { id: jobCardId }, select: stageJob });
}

async function writeStage(
  tx: Prisma.TransactionClient,
  job: StageJob,
  toStage: JobStage,
  owner: StageOwner,
  actorId: string | null,
  ctx: StageContext | undefined,
  announce: boolean,
): Promise<StageWrite | null> {
  const stageChanged = job.stage !== toStage;
  const ownerChanged = owner.ownerId !== job.stageOwnerId || owner.ownerRole !== job.stageOwnerRole;
  if (!stageChanged && !ownerChanged && !ctx?.requestId) return null;
  if (!stageAllowsStatus(toStage, job.status))
    throw new Error(`Job card ${job.jobNumber}: stage ${toStage} cannot hold status ${job.status}`);

  const now = new Date();
  const handBack = handBackNote(job, toStage, owner, ctx);
  const updated = await tx.jobCard.update({
    where: { id: job.id },
    data: {
      stage: toStage,
      stageOwnerId: owner.ownerId,
      stageOwnerRole: owner.ownerRole,
      ...(stageChanged ? { stageEnteredAt: now } : {}),
    },
    select: { stage: true, stageOwnerId: true, stageOwnerRole: true, stageEnteredAt: true },
  });
  const event = await tx.jobStageEvent.create({
    data: {
      jobCardId: job.id,
      fromStage: job.stage,
      toStage,
      action: ctx?.action ?? null,
      actorId,
      ownerId: owner.ownerId,
      ownerRole: owner.ownerRole,
      note: ctx?.note?.trim() || handBack,
      requestId: ctx?.requestId ?? null,
      createdAt: now,
    },
  });
  await tx.auditLog.create({
    data: {
      userId: actorId,
      action: "JOB_STAGE_CHANGED",
      details: JSON.stringify({
        jobCardId: job.id,
        branchId: job.branchId,
        stageEventId: event.id,
        action: ctx?.action ?? null,
        fromStage: job.stage,
        toStage,
        fromOwnerId: job.stageOwnerId,
        fromOwnerRole: job.stageOwnerRole,
        toOwnerId: owner.ownerId,
        toOwnerRole: owner.ownerRole,
        requestId: ctx?.requestId ?? null,
      }),
    },
  });
  // Moves that also change the status are already announced by the status notification router.
  // Stage-only handoffs tell the new owner here, through the same durable outbox. So does the billing
  // officer handing a job back (advance settled, bill paid or returned by hand), whatever caused it.
  const contextNote = ctx?.note?.trim();
  if ((announce || handBack) && actorId && (stageChanged || ownerChanged) && owner.ownerRole)
    await enqueueWorkshopNotification(tx, "STAGE_HANDOFF", job, event.id, actorId, false, {
      stage: toStage,
      stageOwnerId: owner.ownerId,
      stageOwnerRole: owner.ownerRole,
      // A job sent back (by the workshop manager, or the store's answer to a parts query) tells the person why.
      ...(ctx?.action && RETURN_NOTE_ACTIONS.has(ctx.action) && contextNote ? { returnNote: contextNote } : {}),
      // A job sent on with a note (the store's summary, the advisor's parts query) carries it.
      ...(ctx?.action && SEND_NOTE_ACTIONS.has(ctx.action) && contextNote ? { sendNote: contextNote } : {}),
      ...(handBack ? { returnNote: handBack } : {}),
    });
  return { ...updated, eventId: event.id };
}

/**
 * Brings the stage and owner in line with the job's current status and QC result.
 * Call it in the same transaction, after any write to status, the QC result (inspections), technician,
 * inspector or advisors. Writes nothing when everything already agrees.
 */
export async function syncStage(
  tx: Prisma.TransactionClient,
  jobCardId: string,
  actorId: string | null,
  ctx?: StageContext,
): Promise<StageWrite | null> {
  const job = await lockStageJob(tx, jobCardId);
  const toStage = reconcileStage(job.stage, job.status, qcStateFrom(job), await coveredDelivery(tx, job.id));
  return writeStage(tx, job, toStage, await ownerOf(tx, toStage, job), actorId, ctx, false);
}

/** A stage-only move (no status change), made by a stage action after its gates passed. */
export async function moveStage(
  tx: Prisma.TransactionClient,
  jobCardId: string,
  toStage: JobStage,
  actorId: string,
  ctx: StageContext,
): Promise<StageWrite | null> {
  const job = await lockStageJob(tx, jobCardId);
  return writeStage(tx, job, toStage, await ownerOf(tx, toStage, job), actorId, ctx, true);
}

/**
 * "Notify billing officer": the billing officer holds the job at Estimate until the advance is settled.
 * The advance notice itself tells them, so this move is not announced. Nothing changes when the advance
 * is already settled.
 */
export async function holdForAdvance(tx: Prisma.TransactionClient, jobCardId: string, actorId: string, requestId?: string, options: { checkedOutstanding?: boolean } = {}) {
  const job = await lockStageJob(tx, jobCardId);
  if (job.stage !== "ESTIMATE" || (!options.checkedOutstanding && await isAdvanceSettled(tx, jobCardId))) return null;
  return writeStage(tx, job, "ESTIMATE", { ownerId: null, ownerRole: ROLES.BILLING_OFFICER }, actorId, { action: "ADVANCE_REQUESTED", requestId }, false);
}

/**
 * A parts query at the estimate: asked (the store holds the job), answered (back to the advisor, with the
 * store's summary) or withdrawn by the advisor (back to the advisor, no notice). Call after writing the query.
 */
export async function followPartsQuery(tx: Prisma.TransactionClient, jobCardId: string, actorId: string, ctx: StageContext) {
  const job = await lockStageJob(tx, jobCardId);
  return writeStage(tx, job, job.stage, await ownerOf(tx, job.stage, job), actorId, ctx, ctx.action !== "PARTS_QUERY_WITHDRAWN");
}

/** "Return to service advisor": the billing officer hands the job back before the advance is paid in full. */
export async function returnFromBilling(tx: Prisma.TransactionClient, jobCardId: string, actorId: string, ctx: StageContext) {
  const job = await lockStageJob(tx, jobCardId);
  return writeStage(tx, job, job.stage, { ownerId: job.serviceAdvisorId, ownerRole: ROLES.SERVICE_ADVISOR }, actorId, ctx, true);
}

/**
 * Changed labour or parts need a fresh quality check. A job already passed to billing
 * goes back to the quality check step.
 */
export async function resetQualityCheck(tx: Prisma.TransactionClient, jobCardId: string, actorId: string | null) {
  await supersedeCurrentInspection(tx, jobCardId);
  await syncStage(tx, jobCardId, actorId);
}

/**
 * After money changes hands (a receipt saved or cancelled, an advance exemption recorded): bring each
 * job's step owner up to date, so an advance paid in full or a bill paid hands the job back to the
 * service advisor with a notice. Each job in its own transaction, after the payment has committed:
 * a failure here never undoes the payment, and the next change to the job catches the owner up.
 */
export async function followJobOwners(jobCardIds: Array<string | null | undefined>, actorId: string | null) {
  for (const id of new Set(jobCardIds.filter((value): value is string => !!value))) {
    try {
      await prisma.$transaction((tx) => syncStage(tx, id, actorId), JOB_CARD_TRANSACTION);
      await drainJobcardNotifications(id);
    } catch {
      process.emitWarning(`Job card ${id}: step owner not updated after a payment; it updates on the next change`, { code: "JOBCARD_STAGE_WARNING" });
    }
  }
}
