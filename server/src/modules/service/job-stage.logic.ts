import type { JobStage } from "@prisma/client";
import {
  allGateReasons,
  checkInStep,
  type CheckInGates,
} from "./job-check-in.logic";
import { ROLES } from "../../shared/constants/roles";
import {
  DIAGNOSIS_REVIEWERS,
  WARRANTY_SKIPPED_REASON,
} from "./job-diagnosis.logic";
import type { QcState } from "./job-quality-check.logic";

/**
 * The staged job card: one job, one step, one owner.
 * Pure rules only. The stage service (job-stage.service.ts) loads the facts and writes.
 */

export const CANONICAL_STATUSES = [
  "OPEN",
  "IN_PROGRESS",
  "WAITING_PARTS",
  "QC",
  "READY",
  "BILLED",
  "DELIVERED",
  "CANCELLED",
] as const;
export type CanonicalStatus = (typeof CANONICAL_STATUSES)[number];
/** Statuses a lifecycle write can move a job to. OPEN is set at opening and BILLED by billing. */
export type WorkflowStatus = Exclude<CanonicalStatus, "OPEN" | "BILLED">;

/** The 9 working steps, in order. CLOSED and CANCELLED are end states, not steps. */
export const STAGE_ORDER = [
  "CHECK_IN",
  "DIAGNOSIS",
  "PARTS_CHECK",
  "WARRANTY",
  "ESTIMATE",
  "REPAIR",
  "QUALITY_CHECK",
  "BILLING",
  "DELIVERY",
] as const satisfies readonly JobStage[];

export const ALL_STAGES = [
  ...STAGE_ORDER,
  "CLOSED",
  "CANCELLED",
] as const satisfies readonly JobStage[];

/** Server-side wording for audit entries and notifications. The client keeps its own display mapping. */
export const STAGE_LABELS: Record<JobStage, string> = {
  CHECK_IN: "Check-in",
  DIAGNOSIS: "Diagnosis",
  PARTS_CHECK: "Parts check",
  WARRANTY: "Warranty check",
  ESTIMATE: "Estimate",
  REPAIR: "Repair",
  QUALITY_CHECK: "Quality check",
  BILLING: "Billing",
  DELIVERY: "Delivery",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

/** Every legacy spelling seen in the codebase, mapped to the canonical lifecycle value. */
const LEGACY_STATUS: Record<string, CanonicalStatus> = {
  Open: "OPEN",
  Pending: "OPEN",
  "In Progress": "IN_PROGRESS",
  "On Hold": "IN_PROGRESS",
  "Quality Check": "QC",
  Ready: "READY",
  Completed: "READY",
  COMPLETED: "READY",
  Billed: "BILLED",
  Closed: "DELIVERED",
  CLOSED: "DELIVERED",
  Delivered: "DELIVERED",
  Cancelled: "CANCELLED",
  Canceled: "CANCELLED",
  CANCELED: "CANCELLED",
};

export function normaliseJobStatus(status: string): CanonicalStatus | null {
  if ((CANONICAL_STATUSES as readonly string[]).includes(status))
    return status as CanonicalStatus;
  return LEGACY_STATUS[status] ?? null;
}

/** The stage a job holding this status is at when no stage history exists. Same mapping as the phase 0 migration. */
export function stageForLegacyStatus(status: string): JobStage {
  switch (normaliseJobStatus(status)) {
    case "IN_PROGRESS":
    case "WAITING_PARTS":
      return "REPAIR";
    case "QC":
      return "QUALITY_CHECK";
    case "READY":
      return "BILLING";
    case "BILLED":
      return "DELIVERY";
    case "DELIVERED":
      return "CLOSED";
    case "CANCELLED":
      return "CANCELLED";
    default:
      // OPEN, and any unknown spelling, is open work waiting for its estimate.
      return "ESTIMATE";
  }
}

export interface LegacyStatusFacts {
  waitingParts?: boolean;
  markedReady?: boolean;
  billed?: boolean;
}

/** The status the existing workflow must hold for a stage, so reports, billing and late deliveries keep working. */
export function legacyStatusForStage(
  stage: JobStage,
  facts: LegacyStatusFacts = {},
): CanonicalStatus {
  switch (stage) {
    case "CHECK_IN":
    case "DIAGNOSIS":
    case "PARTS_CHECK":
    case "WARRANTY":
    case "ESTIMATE":
      return "OPEN";
    case "REPAIR":
      return facts.waitingParts ? "WAITING_PARTS" : "IN_PROGRESS";
    case "QUALITY_CHECK":
      return "QC";
    case "BILLING":
      // QC until the advisor marks it ready, then READY, then BILLED once invoiced (phase 8: the job stays
      // at billing until the advisor sends it to delivery).
      return facts.billed ? "BILLED" : facts.markedReady ? "READY" : "QC";
    case "DELIVERY":
      return facts.billed ? "BILLED" : "READY";
    case "CLOSED":
      return "DELIVERED";
    case "CANCELLED":
      return "CANCELLED";
  }
}

/** Statuses a job at each stage may hold. Used to prove stage and status never disagree. */
export const STAGE_STATUSES: Record<JobStage, readonly CanonicalStatus[]> = {
  CHECK_IN: ["OPEN"],
  DIAGNOSIS: ["OPEN"],
  PARTS_CHECK: ["OPEN"],
  WARRANTY: ["OPEN"],
  ESTIMATE: ["OPEN"],
  // OPEN at repair: released to the workshop supervisor, who has not told the technician to start yet.
  REPAIR: ["OPEN", "IN_PROGRESS", "WAITING_PARTS"],
  QUALITY_CHECK: ["QC"],
  BILLING: ["QC", "READY", "BILLED"],
  DELIVERY: ["READY", "BILLED"],
  CLOSED: ["DELIVERED"],
  CANCELLED: ["CANCELLED"],
};

export function stageAllowsStatus(stage: JobStage, status: string) {
  const canonical = normaliseJobStatus(status);
  return !!canonical && STAGE_STATUSES[stage].includes(canonical);
}

/**
 * The stage a job must be at after its status (or QC result) changed by any path.
 * Stage-only moves (check-in to diagnosis, QC pass to billing and so on) are made by stage actions;
 * this keeps the stage in step when an existing workflow path changes the status.
 */
export function reconcileStage(
  current: JobStage,
  status: string,
  qcState: QcState,
  creditApproved = false,
): JobStage {
  const canonical = normaliseJobStatus(status);
  const qc = qcState;
  switch (canonical) {
    case "CANCELLED":
      return "CANCELLED";
    case "DELIVERED":
      return "CLOSED";
    case "BILLED":
      // A bill keeps the job at billing until it is paid and sent on (phase 8); a job already at delivery
      // (on credit) stays there.
      return current === "DELIVERY" ? "DELIVERY" : "BILLING";
    case "READY":
      // An unbilled job waits at delivery only on approved credit. A cancelled bill returns it to billing.
      return current === "DELIVERY" && creditApproved ? "DELIVERY" : "BILLING";
    case "QC":
      return current === "BILLING" && qc === "PASSED"
        ? "BILLING"
        : "QUALITY_CHECK";
    case "IN_PROGRESS":
    case "WAITING_PARTS":
      return "REPAIR";
    case "OPEN":
      return STAGE_STATUSES[current].includes("OPEN") ? current : "ESTIMATE";
    default:
      return current;
  }
}

export interface OwnerFacts {
  status: string;
  serviceAdvisorId: string | null;
  technicianId: string | null;
  qualityInspectorId: string | null;
  deliveryAdvisorId: string | null;
  /** Diagnosis: the technician has sent the findings to the workshop manager. */
  diagnosisSubmitted?: boolean;
  /** Estimate: the billing officer was asked for the advance and it is not settled yet. */
  advanceHeldByBilling?: boolean;
  /** Billing: the invoice has a balance still to collect (no approved credit). */
  balanceDue?: boolean;
  /** Parts check: the store has sent its answers to the workshop supervisor. */
  partsCheckAnswered?: boolean;
  /** Estimate: the advisor asked the store about parts and the store has not answered yet. */
  partsQueryOpen?: boolean;
}

export interface StageOwner {
  ownerId: string | null;
  ownerRole: string | null;
}

/**
 * Who holds the job at a stage. Role names follow "Default business decisions":
 * workshop supervisor = WorkshopManager, who also reviews the technician's findings (no separate
 * service engineer since 30 Nov 2026).
 */
export function stageOwnerFor(stage: JobStage, job: OwnerFacts): StageOwner {
  const advisor = {
    ownerId: job.serviceAdvisorId,
    ownerRole: ROLES.SERVICE_ADVISOR,
  };
  const workshop = job.technicianId
    ? { ownerId: job.technicianId, ownerRole: ROLES.TECHNICIAN }
    : { ownerId: null, ownerRole: ROLES.WORKSHOP_MANAGER };
  switch (stage) {
    case "CHECK_IN":
      return advisor;
    case "ESTIMATE":
      // A parts query: the store holds the job until it answers. After "Notify billing officer" the billing
      // officer holds the job until the advance is settled.
      if (job.partsQueryOpen)
        return { ownerId: null, ownerRole: ROLES.BRANCH_STORE_MANAGER };
      return job.advanceHeldByBilling
        ? { ownerId: null, ownerRole: ROLES.BILLING_OFFICER }
        : advisor;
    case "PARTS_CHECK":
      // The store checks the parts, then the workshop supervisor confirms what the store found.
      return job.partsCheckAnswered
        ? { ownerId: null, ownerRole: ROLES.WORKSHOP_MANAGER }
        : { ownerId: null, ownerRole: ROLES.BRANCH_STORE_MANAGER };
    case "DIAGNOSIS":
      // Once the findings are sent, the workshop manager holds the job until they confirm or return it.
      return job.diagnosisSubmitted
        ? { ownerId: null, ownerRole: ROLES.WORKSHOP_MANAGER }
        : workshop;
    case "REPAIR":
      // Released but not started: the workshop supervisor tells the technician to start.
      return normaliseJobStatus(job.status) === "OPEN"
        ? { ownerId: null, ownerRole: ROLES.WORKSHOP_MANAGER }
        : workshop;
    case "WARRANTY":
      return { ownerId: null, ownerRole: ROLES.WARRANTY_OFFICER };
    case "QUALITY_CHECK":
      return {
        ownerId: job.qualityInspectorId,
        ownerRole: ROLES.WORKSHOP_MANAGER,
      };
    case "BILLING":
      // The advisor marks the vehicle ready; billing officers invoice it and hold it until the balance is
      // collected (or credit is approved); then the advisor sends it to delivery.
      return normaliseJobStatus(job.status) === "READY" ||
        (normaliseJobStatus(job.status) === "BILLED" && job.balanceDue)
        ? { ownerId: null, ownerRole: ROLES.BILLING_OFFICER }
        : advisor;
    case "DELIVERY":
      return {
        ownerId: job.deliveryAdvisorId ?? job.serviceAdvisorId,
        ownerRole: ROLES.SERVICE_ADVISOR,
      };
    case "CLOSED":
    case "CANCELLED":
      return { ownerId: null, ownerRole: null };
  }
}

const ADMINS = [ROLES.SUPER_ADMIN, ROLES.ADMIN];
const ADVISORS = [ROLES.SERVICE_ADVISOR, ROLES.SERVICE_MANAGER, ...ADMINS];
const SUPERVISORS = [
  ROLES.WORKSHOP_MANAGER,
  ROLES.GENERAL_WORKSHOP_MANAGER,
  ROLES.SERVICE_MANAGER,
  ...ADMINS,
];
const WORKSHOP = [...SUPERVISORS, ROLES.TECHNICIAN, ROLES.ENGINEER];
const RELEASERS = [ROLES.SERVICE_ADVISOR, ...SUPERVISORS];
const WARRANTY_ROLES = [ROLES.WARRANTY_OFFICER, ...ADMINS];
const BILLERS = [
  ROLES.BILLING_OFFICER,
  ROLES.BILLING_MANAGER,
  ROLES.GENERAL_BILLING_MANAGER,
];
/** Store staff: the branch store officer and the general store manager. */
export const STORE_ROLES: readonly string[] = [
  ROLES.BRANCH_STORE_MANAGER,
  ROLES.GENERAL_STORE_MANAGER,
  ...ADMINS,
];
/** The roles that can cancel a job today (JOB_TRANSITION_ROLES managers). */
const CANCELLERS: string[] = [
  ...ADMINS,
  ROLES.WORKSHOP_MANAGER,
  ROLES.GENERAL_WORKSHOP_MANAGER,
  ROLES.SERVICE_ADVISOR,
  ROLES.SERVICE_MANAGER,
];

/** Roles that work a stage. Anyone else sees it read-only. A technician also has to be the assigned one. */
export const STAGE_ROLES: Record<JobStage, readonly string[]> = {
  CHECK_IN: ADVISORS,
  DIAGNOSIS: WORKSHOP,
  PARTS_CHECK: [...STORE_ROLES, ...SUPERVISORS],
  WARRANTY: WARRANTY_ROLES,
  ESTIMATE: ADVISORS,
  REPAIR: WORKSHOP,
  QUALITY_CHECK: SUPERVISORS,
  BILLING: [...ADVISORS, ...BILLERS],
  DELIVERY: ADVISORS,
  CLOSED: [],
  CANCELLED: [],
};

export interface StageFacts {
  stage: JobStage;
  status: string;
  qcState: QcState;
  technicianId: string | null;
  complaintCount: number;
  /** Problem text from the existing gate checks, or null when the gate is met. */
  openingSignatureProblem: string | null;
  /** Check-in only: what is still missing on Details, Walk-around and Customer consent. Null at other steps. */
  checkInGates: CheckInGates | null;
  approvalProblem: string | null;
  depositProblem: string | null;
  /** In warranty, an open campaign, a warranty case, or a finding flagged "possible warranty" (diagnosisRoute). */
  warrantyRelevant: boolean;
  /** Diagnosis: the findings have been sent to the workshop manager. */
  diagnosisSubmitted: boolean;
  /** Diagnosis: what stops the findings going for review (findingProblems). Empty elsewhere. */
  findingProblems: string[];
  /** Diagnosis and parts check: the findings ask for parts, so the store checks them before warranty and estimate. */
  partsNeeded?: boolean;
  /** Parts check: the store has sent its answers to the workshop supervisor. */
  partsCheckAnswered?: boolean;
  /** Parts check: what stops the store sending its answers (parts without an answer). */
  partsCheckProblems?: string[];
  /** Estimate: a parts query to the store is open. */
  partsQueryOpen?: boolean;
  /** Warranty check: what stops the officer returning the job (decisionProblems). Empty elsewhere. */
  warrantyProblems: string[];
  billed: boolean;
  creditApproved: boolean;
  /** Billing (phase 8): why the job cannot go to delivery yet (deliveryPaymentProblem), or null. */
  paymentProblem?: string | null;
  unansweredCampaigns: number;
  /** Estimate: the billing officer holds the job until the advance is settled. */
  advanceHeldByBilling?: boolean;
  /** Estimate step only (phase 5): where the latest revision is. Absent elsewhere. */
  estimate?: EstimateStageFacts | null;
  /** Repair only (phase 6): what stops the quality check (work left, new findings without the customer's answer). */
  repairProblems?: string[];
  /** Repair only: a part the approved estimate asked for is not issued in full yet (the job can wait for it). */
  partsOutstanding?: boolean;
}

export interface EstimateStageFacts {
  reviewStatus?:
    | "LEGACY"
    | "DRAFT"
    | "ESTIMATE_PENDING_APPROVAL"
    | "ESTIMATE_APPROVED"
    | "ESTIMATE_REJECTED";
  hasEstimate: boolean;
  presented: boolean;
  decided: boolean;
  outcome: "APPROVED" | "PARTIAL" | "ALL_DECLINED" | null;
  /** Terms clause 4 charge when everything was declined. */
  charge: "NONE" | "ADDED" | "WAIVER_REQUESTED" | "WAIVED";
}

const allDeclined = (facts: StageFacts) =>
  facts.estimate?.outcome === "ALL_DECLINED";

export interface StageActor {
  id: string;
  role: string;
}

export const STAGE_ACTIONS = [
  "SEND_TO_SUPERVISOR",
  "SEND_TO_ENGINEER",
  "SEND_TO_STORE",
  "STORE_TO_SUPERVISOR",
  "SEND_TO_WARRANTY",
  "SEND_TO_ADVISOR",
  "RETURN_TO_TECHNICIAN",
  "RETURN_TO_STORE",
  "WARRANTY_TO_ADVISOR",
  "RELEASE_TO_REPAIR",
  "RETURN_FROM_BILLING",
  "START_WORK",
  "SEND_DECLINED_TO_BILLING",
  "PAUSE_FOR_PARTS",
  "RESUME_REPAIR",
  "SEND_TO_QC",
  // The forward handoff comes first so it is the primary button while nothing is enabled yet.
  "QC_PASSED_TO_ADVISOR",
  "RETURN_TO_REPAIR",
  "MARK_READY",
  "SEND_TO_DELIVERY",
  "DELIVER",
  "CANCEL",
] as const;
export type StageAction = (typeof STAGE_ACTIONS)[number];

interface ActionRule {
  from: JobStage[];
  to: JobStage | "SAME";
  /** Only offered while the job holds one of these statuses. */
  statuses?: CanonicalStatus[];
  /** The status the existing workflow moves the job to, when the action changes it. */
  toStatus?: WorkflowStatus;
  roles: readonly string[];
  /** A handoff passes the job on; one of them becomes the primary button. */
  kind: "handoff" | "secondary" | "danger";
  requiresNote?: boolean;
  /**
   * Run only by the service that records the step's evidence first (POST /stage refuses it), with this
   * message saying where to do it instead.
   */
  serviceOnly?: string;
  /** Offered only when this holds, for example the warranty route. */
  when?: (facts: StageFacts) => boolean;
  gates: (facts: StageFacts) => string[];
}

const TECHNICIAN_GATE = (facts: StageFacts) =>
  facts.technicianId ? [] : ["Assign a technician to this job first."];
const SUBMITTED_GATE = (facts: StageFacts) =>
  facts.diagnosisSubmitted
    ? []
    : [
        "The technician has not sent the findings to the workshop supervisor yet.",
      ];
/**
 * The supervisor confirms the diagnosis at Diagnosis when it needs no parts, or at the parts check once the
 * store has answered.
 */
const READY_TO_CONFIRM = (facts: StageFacts) =>
  facts.stage === "PARTS_CHECK"
    ? !!facts.partsCheckAnswered
    : facts.diagnosisSubmitted && !facts.partsNeeded;
/** The technician sends the findings; the supervisor can do it for a technician without a device. */
const FINDINGS_SENDERS = [ROLES.TECHNICIAN, ...SUPERVISORS];
const problems = (...values: (string | null)[]) =>
  values.filter((value): value is string => !!value);

export const ACTION_RULES: Record<StageAction, ActionRule> = {
  SEND_TO_SUPERVISOR: {
    from: ["CHECK_IN"],
    to: "DIAGNOSIS",
    roles: ADVISORS,
    kind: "handoff",
    // Details valid, walk-around saved and consent signed, each reason naming the step that fixes it.
    gates: (facts) =>
      facts.checkInGates ? allGateReasons(facts.checkInGates) : [],
  },
  SEND_TO_ENGINEER: {
    from: ["DIAGNOSIS"],
    to: "SAME",
    roles: FINDINGS_SENDERS,
    kind: "handoff",
    when: (facts) => !!facts.technicianId && !facts.diagnosisSubmitted,
    gates: (facts) => facts.findingProblems,
  },
  // The findings ask for parts: the workshop supervisor confirms them and sends them to the store first.
  SEND_TO_STORE: {
    from: ["DIAGNOSIS"],
    to: "PARTS_CHECK",
    roles: DIAGNOSIS_REVIEWERS,
    kind: "handoff",
    when: (facts) => facts.diagnosisSubmitted && !!facts.partsNeeded,
    gates: (facts) => [...TECHNICIAN_GATE(facts), ...SUBMITTED_GATE(facts)],
  },
  // The store has answered every part (stock, order date, alternate or corrected part number).
  STORE_TO_SUPERVISOR: {
    from: ["PARTS_CHECK"],
    to: "SAME",
    roles: STORE_ROLES,
    kind: "handoff",
    when: (facts) => !facts.partsCheckAnswered,
    gates: (facts) => facts.partsCheckProblems ?? [],
  },
  // The workshop supervisor confirms the diagnosis (and the store's answers); routing (diagnosisRoute) decides
  // which of these two is offered.
  SEND_TO_WARRANTY: {
    from: ["DIAGNOSIS", "PARTS_CHECK"],
    to: "WARRANTY",
    roles: DIAGNOSIS_REVIEWERS,
    kind: "handoff",
    when: (facts) => facts.warrantyRelevant && READY_TO_CONFIRM(facts),
    gates: (facts) => [...TECHNICIAN_GATE(facts), ...SUBMITTED_GATE(facts)],
  },
  SEND_TO_ADVISOR: {
    from: ["DIAGNOSIS", "PARTS_CHECK"],
    to: "ESTIMATE",
    roles: DIAGNOSIS_REVIEWERS,
    kind: "handoff",
    when: (facts) => !facts.warrantyRelevant && READY_TO_CONFIRM(facts),
    gates: (facts) => [...TECHNICIAN_GATE(facts), ...SUBMITTED_GATE(facts)],
  },
  // Back to the technician to diagnose again, from the review or from the parts check (a part cannot be had
  // and another repair is needed, for example).
  RETURN_TO_TECHNICIAN: {
    from: ["DIAGNOSIS", "PARTS_CHECK"],
    to: "DIAGNOSIS",
    roles: DIAGNOSIS_REVIEWERS,
    kind: "secondary",
    requiresNote: true,
    when: (facts) =>
      facts.stage === "PARTS_CHECK"
        ? !!facts.partsCheckAnswered
        : facts.diagnosisSubmitted,
    gates: () => [],
  },
  // The supervisor does not accept what the store found (an alternate that will not fit, say).
  RETURN_TO_STORE: {
    from: ["PARTS_CHECK"],
    to: "SAME",
    roles: DIAGNOSIS_REVIEWERS,
    kind: "secondary",
    requiresNote: true,
    when: (facts) => !!facts.partsCheckAnswered,
    gates: () => [],
  },
  WARRANTY_TO_ADVISOR: {
    from: ["WARRANTY"],
    to: "ESTIMATE",
    roles: WARRANTY_ROLES,
    kind: "handoff",
    // Who pays is decided for every item, and the reason is written when the history is irregular.
    gates: (facts) => facts.warrantyProblems,
  },
  // To the workshop supervisor, still OPEN: the technician starts only when the supervisor says so (START_WORK).
  RELEASE_TO_REPAIR: {
    from: ["ESTIMATE"],
    to: "REPAIR",
    roles: RELEASERS,
    kind: "handoff",
    when: (facts) => !allDeclined(facts),
    gates: (facts) => [
      ...TECHNICIAN_GATE(facts),
      ...problems(
        facts.openingSignatureProblem,
        facts.approvalProblem,
        facts.depositProblem,
      ),
      ...(facts.partsQueryOpen
        ? [
            "The store has not answered your parts query yet. Wait for the answer or withdraw the query.",
          ]
        : []),
    ],
  },
  // The billing officer hands a job back before the advance is paid in full (the rest is coming later, say).
  RETURN_FROM_BILLING: {
    from: ["ESTIMATE"],
    to: "SAME",
    roles: BILLERS,
    kind: "secondary",
    requiresNote: true,
    when: (facts) => !!facts.advanceHeldByBilling,
    gates: () => [],
  },
  START_WORK: {
    from: ["REPAIR"],
    to: "SAME",
    statuses: ["OPEN"],
    toStatus: "IN_PROGRESS",
    roles: SUPERVISORS,
    kind: "handoff",
    gates: (facts) => [
      ...TECHNICIAN_GATE(facts),
      ...problems(
        facts.openingSignatureProblem,
        facts.approvalProblem,
        facts.depositProblem,
      ),
    ],
  },
  // The customer declined all work: the estimation charge (terms clause 4) is billed, no repair or QC.
  SEND_DECLINED_TO_BILLING: {
    from: ["ESTIMATE"],
    to: "BILLING",
    toStatus: "READY",
    roles: [ROLES.SERVICE_ADVISOR, ROLES.SERVICE_MANAGER],
    kind: "handoff",
    when: (facts) => allDeclined(facts) && facts.estimate?.charge !== "WAIVED",
    gates: (facts) => {
      const charge = facts.estimate?.charge;
      if (charge === "ADDED") return [];
      if (charge === "WAIVER_REQUESTED")
        return ["A manager has not answered the waiver request yet."];
      return ["Add the estimation charge, or request a waiver."];
    },
  },
  PAUSE_FOR_PARTS: {
    from: ["REPAIR"],
    to: "SAME",
    statuses: ["IN_PROGRESS"],
    toStatus: "WAITING_PARTS",
    roles: WORKSHOP,
    kind: "secondary",
    // Only a job that is really waiting for a part from the store can be paused for parts.
    when: (facts) => !!facts.partsOutstanding,
    gates: () => [],
  },
  RESUME_REPAIR: {
    from: ["REPAIR"],
    to: "SAME",
    statuses: ["WAITING_PARTS"],
    toStatus: "IN_PROGRESS",
    roles: WORKSHOP,
    kind: "handoff",
    gates: (facts) =>
      problems(
        facts.openingSignatureProblem,
        facts.approvalProblem,
        facts.depositProblem,
      ),
  },
  SEND_TO_QC: {
    from: ["REPAIR"],
    to: "QUALITY_CHECK",
    statuses: ["IN_PROGRESS"],
    toStatus: "QC",
    roles: WORKSHOP,
    kind: "handoff",
    gates: (facts) => [
      ...TECHNICIAN_GATE(facts),
      ...(facts.repairProblems ?? []),
      ...problems(facts.openingSignatureProblem, facts.approvalProblem),
    ],
  },
  RETURN_TO_REPAIR: {
    from: ["QUALITY_CHECK"],
    to: "REPAIR",
    toStatus: "IN_PROGRESS",
    roles: SUPERVISORS,
    kind: "handoff",
    gates: (facts) => [
      ...(facts.qcState === "FAILED"
        ? []
        : [
            "Record a failed quality check before returning the job to the technician.",
          ]),
      ...problems(
        facts.openingSignatureProblem,
        facts.approvalProblem,
        facts.depositProblem,
      ),
    ],
  },
  QC_PASSED_TO_ADVISOR: {
    from: ["QUALITY_CHECK"],
    to: "BILLING",
    roles: SUPERVISORS,
    kind: "handoff",
    gates: (facts) =>
      facts.qcState === "PASSED"
        ? []
        : [
            "Record a passed quality check before sending the job to the service advisor.",
          ],
  },
  MARK_READY: {
    from: ["BILLING"],
    to: "SAME",
    statuses: ["QC"],
    toStatus: "READY",
    // The service advisor marks a job ready; a service manager who received the vehicle can too.
    roles: [ROLES.SERVICE_ADVISOR, ROLES.SERVICE_MANAGER],
    kind: "handoff",
    gates: (facts) => [
      ...(facts.qcState === "PASSED"
        ? []
        : ["Record a passed quality check first."]),
      ...(facts.unansweredCampaigns > 0
        ? [
            "Record whether the campaign work was done for each campaign on this job.",
          ]
        : []),
      ...problems(facts.openingSignatureProblem, facts.approvalProblem),
    ],
  },
  // Payment before delivery: balance paid, credit approved, or nothing for the customer to pay.
  SEND_TO_DELIVERY: {
    from: ["BILLING"],
    to: "DELIVERY",
    statuses: ["READY", "BILLED"],
    roles: ADVISORS,
    kind: "handoff",
    gates: (facts) => (facts.paymentProblem ? [facts.paymentProblem] : []),
  },
  // Delivery (phase 9): the existing delivery path (DELIVERED with the gate pass) closes the job. Run only by the
  // delivery service, after the belongings, the collector and the customer's signature are recorded.
  DELIVER: {
    from: ["DELIVERY"],
    to: "CLOSED",
    statuses: ["READY", "BILLED"],
    toStatus: "DELIVERED",
    roles: ADVISORS,
    kind: "handoff",
    serviceOnly:
      "Complete the delivery on the Delivery step: it records the belongings, who collected the vehicle and the customer's signature.",
    gates: (facts) => (facts.paymentProblem ? [facts.paymentProblem] : []),
  },
  CANCEL: {
    from: [
      "CHECK_IN",
      "DIAGNOSIS",
      "PARTS_CHECK",
      "WARRANTY",
      "ESTIMATE",
      "REPAIR",
      "QUALITY_CHECK",
      "BILLING",
    ],
    // An invoiced job (BILLED, phase 8 keeps it at billing) is not offered: its bill is cancelled first.
    statuses: ["OPEN", "IN_PROGRESS", "WAITING_PARTS", "QC", "READY"],
    to: "CANCELLED",
    toStatus: "CANCELLED",
    roles: CANCELLERS,
    kind: "danger",
    requiresNote: true,
    gates: (facts) =>
      facts.billed
        ? ["A billed job cannot be cancelled. Cancel the bill first."]
        : [],
  },
};

export function targetStage(action: StageAction, from: JobStage): JobStage {
  const to = ACTION_RULES[action].to;
  return to === "SAME" ? from : to;
}

/** Can this person work the stage at all (not counting gates)? */
export function canWorkStage(
  stage: JobStage,
  actor: StageActor,
  technicianId: string | null,
) {
  if (!STAGE_ROLES[stage].includes(actor.role)) return false;
  return actor.role !== ROLES.TECHNICIAN || technicianId === actor.id;
}

function offered(action: StageAction, facts: StageFacts) {
  const rule = ACTION_RULES[action];
  if (!rule.from.includes(facts.stage)) return false;
  if (
    rule.statuses &&
    !rule.statuses.includes(normaliseJobStatus(facts.status) as CanonicalStatus)
  )
    return false;
  return !rule.when || rule.when(facts);
}

function permitted(action: StageAction, facts: StageFacts, actor: StageActor) {
  if (!ACTION_RULES[action].roles.includes(actor.role)) return false;
  // A technician acts only on a job assigned to them.
  return actor.role !== ROLES.TECHNICIAN || facts.technicianId === actor.id;
}

export interface ActionView {
  action: StageAction;
  kind: "primary" | "secondary" | "danger";
  enabled: boolean;
  reasons: string[];
  requiresNote: boolean;
}

/**
 * The actions this person can see on the job now, each with its blocking reasons.
 * At most one is primary: the first enabled handoff, or the first handoff when none is enabled.
 */
export function availableActions(
  facts: StageFacts,
  actor: StageActor,
): ActionView[] {
  const views = STAGE_ACTIONS.filter(
    (action) => offered(action, facts) && permitted(action, facts, actor),
  ).map((action) => {
    const reasons = ACTION_RULES[action].gates(facts);
    return {
      action,
      rule: ACTION_RULES[action],
      enabled: reasons.length === 0,
      reasons,
    };
  });
  const handoffs = views.filter((view) => view.rule.kind === "handoff");
  const primary = handoffs.find((view) => view.enabled) ?? handoffs[0];
  return views.map(({ action, rule, enabled, reasons }) => ({
    action,
    kind:
      rule.kind === "danger"
        ? "danger"
        : action === primary?.action
          ? "primary"
          : "secondary",
    enabled,
    reasons,
    requiresNote: !!rule.requiresNote,
  }));
}

export type ActionCheck =
  | { ok: true; to: JobStage; toStatus?: WorkflowStatus }
  | {
      ok: false;
      kind: "unavailable" | "forbidden" | "blocked";
      reasons: string[];
    };

/** The authoritative check before a stage action runs. */
export function checkStageAction(
  action: StageAction,
  facts: StageFacts,
  actor: StageActor,
): ActionCheck {
  if (!offered(action, facts))
    return {
      ok: false,
      kind: "unavailable",
      reasons: [
        `This action is not possible while the job is at ${STAGE_LABELS[facts.stage]}. Reload the job to see its current step.`,
      ],
    };
  if (!permitted(action, facts, actor))
    return {
      ok: false,
      kind: "forbidden",
      reasons: [
        actor.role === ROLES.TECHNICIAN &&
        ACTION_RULES[action].roles.includes(actor.role)
          ? "Only the technician assigned to this job can do this."
          : "Your role cannot do this on this step.",
      ],
    };
  const reasons = ACTION_RULES[action].gates(facts);
  if (reasons.length) return { ok: false, kind: "blocked", reasons };
  return {
    ok: true,
    to: targetStage(action, facts.stage),
    toStatus: ACTION_RULES[action].toStatus,
  };
}

export type SubStep =
  | "DETAILS"
  | "WALK_AROUND"
  | "CUSTOMER_CONSENT"
  | "SEND_TO_WORKSHOP"
  | "ASSIGN_TECHNICIAN"
  | "FINDINGS"
  | "ENGINEER_REVIEW"
  | "STORE_CHECK"
  | "PARTS_REVIEW"
  | "WARRANTY_REVIEW"
  | "ESTIMATE_PREPARE"
  | "ESTIMATE_PENDING_APPROVAL"
  | "ESTIMATE_APPROVED"
  | "ESTIMATE_REJECTED"
  | "ESTIMATE_DECLINED"
  | "ESTIMATE_APPROVAL"
  | "PARTS_QUERY"
  | "ADVANCE_PAYMENT"
  | "RELEASE"
  | "START_INSTRUCTION"
  | "WORK"
  | "WAITING_PARTS"
  | "INSPECTION"
  | "QC_PASSED"
  | "QC_FAILED"
  | "MARK_READY"
  | "INVOICE"
  | "PAYMENT"
  | "HANDOVER";

/** The part of the current step the job is on. Later phases refine these as each stage is rebuilt. */
export function currentSubStep(facts: StageFacts): SubStep | null {
  const status = normaliseJobStatus(facts.status);
  const qc = facts.qcState;
  switch (facts.stage) {
    case "CHECK_IN":
      return facts.checkInGates ? checkInStep(facts.checkInGates) : "DETAILS";
    case "DIAGNOSIS":
      if (!facts.technicianId) return "ASSIGN_TECHNICIAN";
      return facts.diagnosisSubmitted ? "ENGINEER_REVIEW" : "FINDINGS";
    case "PARTS_CHECK":
      return facts.partsCheckAnswered ? "PARTS_REVIEW" : "STORE_CHECK";
    case "WARRANTY":
      return "WARRANTY_REVIEW";
    case "ESTIMATE": {
      const estimate = facts.estimate;
      if (
        estimate?.reviewStatus === "ESTIMATE_PENDING_APPROVAL" ||
        estimate?.reviewStatus === "ESTIMATE_REJECTED"
      )
        return estimate.reviewStatus;
      if (facts.partsQueryOpen) return "PARTS_QUERY";
      if (
        estimate?.reviewStatus === "ESTIMATE_APPROVED" &&
        !estimate.presented &&
        !estimate.decided
      )
        return "ESTIMATE_APPROVED";
      if (estimate?.outcome === "ALL_DECLINED") return "ESTIMATE_DECLINED";
      if (estimate && !estimate.decided)
        return estimate.presented ? "ESTIMATE_APPROVAL" : "ESTIMATE_PREPARE";
      if (estimate && !estimate.hasEstimate) return "ESTIMATE_PREPARE";
      if (facts.approvalProblem) return "ESTIMATE_APPROVAL";
      return facts.depositProblem || facts.advanceHeldByBilling
        ? "ADVANCE_PAYMENT"
        : "RELEASE";
    }
    case "REPAIR":
      if (status === "OPEN") return "START_INSTRUCTION";
      return status === "WAITING_PARTS" ? "WAITING_PARTS" : "WORK";
    case "QUALITY_CHECK":
      return qc === "PASSED"
        ? "QC_PASSED"
        : qc === "FAILED"
          ? "QC_FAILED"
          : "INSPECTION";
    case "BILLING":
      return status === "BILLED"
        ? "PAYMENT"
        : status === "READY"
          ? "INVOICE"
          : "MARK_READY";
    case "DELIVERY":
      return "HANDOVER";
    default:
      return null;
  }
}

export interface StageAlert {
  code:
    | "PROMISE_PASSED"
    | "PROMISE_SOON"
    | "WAITING_PARTS"
    | "QC_FAILED"
    | "NO_TECHNICIAN"
    | "CAMPAIGN_ANSWERS";
  tone: "danger" | "warning";
  message: string;
}

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

/** At most 3 alerts, the most urgent first. */
export function stageAlerts(
  facts: StageFacts & { promisedAt: Date | null },
  now: Date,
): StageAlert[] {
  const alerts: StageAlert[] = [];
  const open = !["CLOSED", "CANCELLED"].includes(facts.stage);
  if (open && facts.promisedAt && facts.promisedAt.getTime() < now.getTime())
    alerts.push({
      code: "PROMISE_PASSED",
      tone: "danger",
      message: "The promised delivery time has passed.",
    });
  if (facts.stage === "QUALITY_CHECK" && facts.qcState === "FAILED")
    alerts.push({
      code: "QC_FAILED",
      tone: "danger",
      message: "The quality check failed. Return the job to the technician.",
    });
  if (
    open &&
    facts.promisedAt &&
    facts.promisedAt.getTime() >= now.getTime() &&
    facts.promisedAt.getTime() - now.getTime() < FOUR_HOURS_MS
  )
    alerts.push({
      code: "PROMISE_SOON",
      tone: "warning",
      message: "The promised delivery time is less than 4 hours away.",
    });
  if (normaliseJobStatus(facts.status) === "WAITING_PARTS")
    alerts.push({
      code: "WAITING_PARTS",
      tone: "warning",
      message: "Work is paused while the job waits for parts.",
    });
  if (["DIAGNOSIS", "REPAIR"].includes(facts.stage) && !facts.technicianId)
    alerts.push({
      code: "NO_TECHNICIAN",
      tone: "warning",
      message: "No technician is assigned to this job.",
    });
  if (facts.stage === "BILLING" && facts.unansweredCampaigns > 0)
    alerts.push({
      code: "CAMPAIGN_ANSWERS",
      tone: "warning",
      message:
        "Campaign work on this job still needs a done or not done answer.",
    });
  return alerts.slice(0, 3);
}

export interface StageEventFact {
  fromStage: JobStage | null;
  toStage: JobStage;
  actorName: string | null;
  createdAt: Date;
  note?: string | null;
}

export interface StageSummary {
  stage: (typeof STAGE_ORDER)[number];
  state: "COMPLETED" | "SKIPPED";
  /** Null for jobs created before the staged job card: shown as "Not provided". */
  by: string | null;
  at: Date | null;
  /** Why a step was skipped, for example "Not under warranty". */
  reason: string | null;
}

/** The step a cancelled job was at when it was cancelled, from its event log. */
export function stageBeforeCancel(events: StageEventFact[]): JobStage | null {
  const cancel = [...events]
    .reverse()
    .find((event) => event.toStage === "CANCELLED");
  return cancel?.fromStage ?? null;
}

/** One line per completed or skipped step before the current one, oldest first. */
export function stageSummaries(
  stage: JobStage,
  events: StageEventFact[],
): StageSummary[] {
  const reached =
    stage === "CLOSED"
      ? STAGE_ORDER.length
      : stage === "CANCELLED"
        ? STAGE_ORDER.indexOf(
            (stageBeforeCancel(events) ??
              "CHECK_IN") as (typeof STAGE_ORDER)[number],
          )
        : STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number]);
  const warrantyVisited = events.some((event) => event.toStage === "WARRANTY");
  const skip = warrantyVisited
    ? undefined
    : [...events]
        .reverse()
        .find(
          (event) =>
            ["DIAGNOSIS", "PARTS_CHECK"].includes(event.fromStage ?? "") &&
            event.toStage === "ESTIMATE",
        );
  const partsChecked = events.some((event) => event.toStage === "PARTS_CHECK");
  const partsSkip = partsChecked
    ? undefined
    : [...events]
        .reverse()
        .find(
          (event) =>
            event.fromStage === "DIAGNOSIS" && event.toStage !== "DIAGNOSIS",
        );
  return STAGE_ORDER.slice(0, Math.max(reached, 0)).map((step) => {
    if (step === "WARRANTY" && skip)
      return {
        stage: step,
        state: "SKIPPED",
        by: skip.actorName,
        at: skip.createdAt,
        reason: skip.note?.trim() || WARRANTY_SKIPPED_REASON,
      };
    if (step === "PARTS_CHECK" && !partsChecked)
      return {
        stage: step,
        state: "SKIPPED",
        by: partsSkip?.actorName ?? null,
        at: partsSkip?.createdAt ?? null,
        reason: PARTS_CHECK_SKIPPED_REASON,
      };
    const left = [...events]
      .reverse()
      .find((event) => event.fromStage === step && event.toStage !== step);
    return {
      stage: step,
      state: "COMPLETED",
      by: left?.actorName ?? null,
      at: left?.createdAt ?? null,
      reason: null,
    };
  });
}

/** Why a job has no parts check: the diagnosis asked for no parts (or the job was diagnosed before the step existed). */
export const PARTS_CHECK_SKIPPED_REASON = "No parts to check";

/**
 * The header's Warranty or Non-warranty tag, as on the paper job card: the vehicle was under
 * warranty when the job opened, or the job has a warranty case. Campaigns alone do not make it a
 * warranty job. TODO(confirm): whether goodwill-only jobs should also show "Warranty".
 */
export function isWarrantyJob(
  coverageAtOpening: string | null | undefined,
  hasWarrantyCase: boolean,
): boolean {
  return coverageAtOpening === "ACTIVE" || hasWarrantyCase;
}

/**
 * Who may run a stage action at all (before the stage's own role rules). Changing a job card needs
 * jobcard:update; the billing officer, who records receipts but does not edit job cards, may still hand a
 * job held for the advance back to the service advisor (RETURN_FROM_BILLING).
 */
export function stageActionPermitted(
  user: { role: string; permissions: readonly string[] },
  action?: string,
): boolean {
  if (
    user.role === ROLES.SUPER_ADMIN ||
    user.permissions.includes("jobcard:update")
  )
    return true;
  // Store staff do not edit job cards; they answer the parts check, which hands the job on.
  if (action === "STORE_TO_SUPERVISOR")
    return user.permissions.includes("partissuance:create");
  return (
    action === "RETURN_FROM_BILLING" &&
    user.permissions.includes("receipt:create")
  );
}

/** The stage actions offered to a person on the workspace, by stageActionPermitted. */
export function permittedActions(
  views: ActionView[],
  user: { role: string; permissions: readonly string[] },
): ActionView[] {
  return views.filter((view) => stageActionPermitted(user, view.action));
}

/**
 * Work on the job has not started: before release to the workshop, or released and waiting for the
 * workshop supervisor's go-ahead. The technician collects issued parts only once it has.
 */
export function workNotStarted(stage: string, status: string): boolean {
  return (
    ["CHECK_IN", "DIAGNOSIS", "PARTS_CHECK", "WARRANTY", "ESTIMATE"].includes(
      stage,
    ) ||
    (stage === "REPAIR" && normaliseJobStatus(status) === "OPEN")
  );
}
