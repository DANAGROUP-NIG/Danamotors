import { JobStage, type JobCard, type JobcardNotificationEvent, type Prisma } from '@prisma/client';
import { z } from 'zod';
import { ROLES } from '../../shared/constants/roles';
import { canonicalNotificationStatus, type NotificationJob } from './jobcard-notification-policy';
import { workshopNotification, type WorkshopEvent } from './notification.events';
import { STAGE_LABELS, workNotStarted } from '../service/job-stage.logic';

/** Added to "Parts ready to collect" while the technician cannot collect yet. */
export const COLLECT_AFTER_GO_AHEAD = 'The technician collects them once the workshop supervisor gives the go-ahead.';

/** The store's notice when the job is released to the workshop (approved and the advance settled). */
export const PARTS_TO_ISSUE_DETAIL = 'The estimate is approved and the job is released to the workshop. Issue the approved parts from the job card.';

export const DURABLE_WORKSHOP_EVENTS = ['PART_REQUESTED', 'PARTS_TO_ISSUE', 'PARTS_ISSUED', 'PARTS_UNAVAILABLE', 'PART_RECEIVED', 'STAGE_HANDOFF', 'REPAIR_FINDING', 'SUPPLEMENTARY_APPROVED'] as const;

/** The stage snapshot a STAGE_HANDOFF event carries, so delivery can tell when it is out of date. */
const stageHandoff = z.object({ stage: z.nativeEnum(JobStage), stageOwnerId: z.string().nullable(), stageOwnerRole: z.string(), returnNote: z.string().optional(), sendNote: z.string().optional() });

/** A job handed to "the store" (no named person) reaches the branch store officers, as a parts request does. */
export function handoffToStore(handoff: { stageOwnerId: string | null; stageOwnerRole: string }) {
  return !handoff.stageOwnerId && handoff.stageOwnerRole === ROLES.BRANCH_STORE_MANAGER;
}

/** The new owner of the job: the named person, or everyone with the owner role in the branch. */
export function stageHandoffRecipients(branchId: string, handoff: { stageOwnerId: string | null; stageOwnerRole: string }) {
  return handoff.stageOwnerId
    ? { isActive: true, branchId, id: handoff.stageOwnerId }
    : { isActive: true, branchId, role: { name: handoff.stageOwnerRole } } satisfies Prisma.UserWhereInput;
}
export type DurableWorkshopEvent = typeof DURABLE_WORKSHOP_EVENTS[number];

/** A new finding during repair carries what the technician wrote, for the advisor's notice. */
const repairDetail = z.object({ findingText: z.string().optional() });

/**
 * Who in the branch receives a parts request: the branch store officers, or the branch's general store
 * manager when the branch has no store officer. TODO(confirm) the fallback with the store lead.
 */
export async function branchStoreRecipients(tx: Prisma.TransactionClient, branchId: string, excludeId?: string) {
  const find = (role: string) =>
    tx.user.findMany({
      where: { branchId, isActive: true, role: { name: role }, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
  const officers = await find(ROLES.BRANCH_STORE_MANAGER);
  return officers.length ? officers : find(ROLES.GENERAL_STORE_MANAGER);
}

export function workshopRecipients(event: WorkshopEvent, card: { branchId: string; serviceAdvisorId: string | null; technicianId: string | null; qualityInspectorId: string | null }, signerId?: string | null) {
  const ids: string[] = [];
  const roles: string[] = [];
  const queries: Prisma.UserWhereInput[] = [];
  if (event === 'PART_REQUESTED' || event === 'PARTS_TO_ISSUE') {
    roles.push(ROLES.BRANCH_STORE_MANAGER);
    queries.push({ role: { name: ROLES.GENERAL_STORE_MANAGER } });
  } else if (event === 'PART_RECEIVED') {
    if (signerId) ids.push(signerId);
    if (card.serviceAdvisorId) ids.push(card.serviceAdvisorId);
  } else if (event === 'SUPPLEMENTARY_APPROVED') {
    // The technician continues with the newly approved work.
    if (card.technicianId) ids.push(card.technicianId);
  } else {
    if (card.serviceAdvisorId) ids.push(card.serviceAdvisorId); else roles.push(ROLES.SERVICE_ADVISOR);
    if (event === 'PARTS_ISSUED' && card.technicianId) ids.push(card.technicianId);
  }
  if (ids.length) queries.push({ id: { in: ids }, branchId: card.branchId });
  if (roles.length) queries.push({ branchId: card.branchId, role: { name: { in: roles } } });
  return { isActive: true, OR: queries } satisfies Prisma.UserWhereInput;
}

type WorkshopJob = Pick<JobCard, 'id' | 'branchId' | 'jobNumber' | 'status' | 'technicianId' | 'qualityInspectorId' | 'serviceAdvisorId' | 'deliveryAdvisorId' | 'createdById' | 'customerId' | 'promisedAt'>;

/** Persist with the business write; the existing worker performs delivery after commit. */
export async function enqueueWorkshopNotification(tx: Prisma.TransactionClient, event: DurableWorkshopEvent, card: WorkshopJob, occurrenceId: string, actorId: string, branchStoreOnly = false, extra: Prisma.InputJsonObject = {}) {
  const after = {
    id: card.id, branchId: card.branchId, jobNumber: card.jobNumber, status: card.status,
    technicianId: card.technicianId, qualityInspectorId: card.qualityInspectorId,
    serviceAdvisorId: card.serviceAdvisorId, deliveryAdvisorId: card.deliveryAdvisorId,
    createdById: card.createdById, customerId: event === 'PART_RECEIVED' ? null : card.customerId,
    promisedAt: card.promisedAt?.toISOString() ?? null,
    workshopEvent: event, workshopOccurrence: occurrenceId, branchStoreOnly, ...extra,
  } satisfies Prisma.InputJsonObject;
  const id = `workshop:${card.id}:${event}:${occurrenceId}`;
  await tx.jobcardNotificationEvent.upsert({ where: { id }, create: { id, jobCardId: card.id, actorId, after }, update: {} });
}

export async function deliverWorkshopNotification(tx: Prisma.TransactionClient, row: JobcardNotificationEvent, event: DurableWorkshopEvent, card: NotificationJob, occurrence: string, branchStoreOnly: boolean, now: Date) {
  await tx.$queryRaw`SELECT id FROM "JobCard" WHERE id = ${card.id} FOR SHARE`;
  const isReceipt = event === 'PART_RECEIVED';
  const handoff = event === 'STAGE_HANDOFF' ? stageHandoff.parse(row.after) : null;
  const live = await tx.jobCard.findUnique({ where: { id: card.id }, include: { customer: !isReceipt, vehicle: true } });
  if (!live) throw new Error('Job missing during parts notification delivery');
  // A handoff is out of date once the job has moved on or changed hands again.
  const movedOn = !!handoff && (live.stage !== handoff.stage || live.stageOwnerId !== handoff.stageOwnerId || live.stageOwnerRole !== handoff.stageOwnerRole);
  const obsolete = live.branchId !== card.branchId || movedOn || (['PART_REQUESTED', 'PARTS_TO_ISSUE', 'PARTS_UNAVAILABLE'].includes(event) && ['BILLED', 'DELIVERED', 'CANCELLED'].includes(canonicalNotificationStatus(live.status)));
  if (obsolete) {
    await tx.jobcardNotificationAudit.createMany({ data: [{ jobCardId: card.id, eventId: row.id, eventType: event, recipientId: 'obsolete-parts', status: 'SUPPRESSED_STALE_ACTION', createdAt: now }], skipDuplicates: true });
    return;
  }
  const users = (branchStoreOnly && !handoff) || (handoff && handoffToStore(handoff))
    ? await branchStoreRecipients(tx, card.branchId)
    : await tx.user.findMany({ where: handoff ? stageHandoffRecipients(card.branchId, handoff) : workshopRecipients(event, live, row.actorId), select: { id: true } });
  if (!users.length && !isReceipt && !handoff) throw new Error('No active parts notification recipient');
  const recipients = users.filter(user => isReceipt || user.id !== row.actorId);
  const notification = workshopNotification(event, { dedupeKey: `${card.id}:${occurrence}`, jobCardId: card.id, jobNumber: live.jobNumber, branchId: live.branchId,
    customer: isReceipt ? undefined : live.customer ? `${live.customer.firstName} ${live.customer.lastName}` : 'Customer not recorded', registration: live.vehicle?.registrationNumber ?? 'Registration not recorded', step: handoff ? STAGE_LABELS[handoff.stage] : undefined, returnNote: handoff?.returnNote, sendNote: handoff?.sendNote, detail: event === 'REPAIR_FINDING' ? repairDetail.parse(row.after).findingText : event === 'PARTS_TO_ISSUE' ? PARTS_TO_ISSUE_DETAIL : event === 'PARTS_ISSUED' && workNotStarted(live.stage, live.status) ? COLLECT_AFTER_GO_AHEAD : undefined });
  if (recipients.length) await tx.notification.createMany({ data: recipients.map(user => ({ ...notification, userId: user.id })), skipDuplicates: true });
  await tx.jobcardNotificationAudit.createMany({ data: recipients.length
    ? recipients.map(user => ({ jobCardId: card.id, eventId: row.id, eventType: event, recipientId: `user:${user.id}`, channel: 'in-app', status: 'DELIVERED', createdAt: now }))
    : [{ jobCardId: card.id, eventId: row.id, eventType: event, recipientId: isReceipt || (handoff && !users.length) ? 'no-eligible-recipient' : 'actor-only', status: 'SUPPRESSED_NO_ELIGIBLE_RECIPIENT', createdAt: now }], skipDuplicates: true });
}
