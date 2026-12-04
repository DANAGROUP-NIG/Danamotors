export const WORKSHOP_EVENTS = {
  ESTIMATE_REVIEW_REQUESTED: "Estimate awaiting branch approval",
  ESTIMATE_REVIEW_APPROVED: "Estimate approved by branch administrator",
  ESTIMATE_REVIEW_REJECTED: "Estimate returned for changes",
  PART_REQUESTED: "Parts requested",
  PARTS_TO_ISSUE: "Issue parts now",
  PARTS_ISSUED: "Parts ready to collect",
  PART_RECEIVED: "Parts collection confirmed",
  PARTS_UNAVAILABLE: "Waiting for parts",
  TECHNICIAN_ASSIGNED: "Job assigned to you",
  JOB_SENT_FOR_QC: "Job done: QC required",
  QC_PASSED: "QC passed",
  QC_FAILED: "QC failed: rework required",
  JOB_READY: "Vehicle ready",
  STAGE_HANDOFF: "Job sent to you",
  REPAIR_FINDING: "New finding during repair",
  SUPPLEMENTARY_APPROVED: "Supplementary work approved",
  ADVANCE_REQUESTED: "Advance payment needed",
  ESTIMATION_WAIVER_REQUESTED: "Estimation charge waiver requested",
  ESTIMATION_WAIVER_APPROVED: "Estimation charge waived",
  ESTIMATION_WAIVER_DECLINED: "Estimation charge waiver declined",
  RELEASE_APPROVAL_REQUESTED: "Approval needed to release a vehicle",
  PROMISED_24H: "Promised delivery in 24 hours",
  PROMISED_12H: "Promised delivery in 12 hours",
} as const;
export type WorkshopEvent = keyof typeof WORKSHOP_EVENTS;
// Email is intentionally excluded: issue #140 marks it as a suggestion.
export const EVENT_CHANNELS = Object.fromEntries(
  Object.keys(WORKSHOP_EVENTS).map((event) => [event, ["in-app"] as const]),
);
export interface WorkshopNotificationPayload {
  dedupeKey: string;
  jobCardId: string;
  jobNumber: string;
  customer?: string;
  registration: string;
  branchId: string;
  /** The job card step, for stage handoffs. */
  step?: string;
  /** Why the job was sent back, for a handoff that returns it (for example by the workshop manager). */
  returnNote?: string;
  /** A handoff sent on with a note (the store's summary, the advisor's parts query). */
  sendNote?: string;
  /** What the technician found during repair, for a new finding. */
  detail?: string;
}
export function workshopNotification(
  event: WorkshopEvent,
  payload: WorkshopNotificationPayload,
) {
  const context = [payload.jobNumber, payload.customer, payload.registration]
    .filter(Boolean)
    .join(", ");
  const step = payload.step ? `. Step: ${payload.step}` : "";
  const title = payload.returnNote
    ? "Job returned to you"
    : WORKSHOP_EVENTS[event];
  const sent = payload.returnNote ?? payload.sendNote;
  const note = sent
    ? `. Note: ${sent}`
    : payload.detail
      ? `. ${payload.detail}`
      : "";
  return {
    type: event,
    title,
    message: `${title}: ${context}${step}${note}`,
    link: `/job-cards/${payload.jobCardId}`,
    branchId: payload.branchId,
    dedupeKey: `${event}:${payload.dedupeKey}`,
  };
}
