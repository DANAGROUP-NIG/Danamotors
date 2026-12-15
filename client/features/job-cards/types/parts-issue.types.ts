import type { JobStage } from "./job-workspace.types";

/** One part an approved estimate asked the store for, not issued in full yet. */
export interface PartToIssue {
  sparePartId: string;
  partNumber: string | null;
  /** Source of the part (internal): a source record shares its main part's number. */
  partFlag?: string | null;
  description: string;
  requested: number;
  issued: number;
  outstanding: number;
  /** On hand at the branch and not reserved for another document. */
  available: number;
  rack: string | null;
}

export interface JobPartsToIssue {
  id: string;
  jobNumber: string;
  stage: JobStage;
  plate: string | null;
  vehicle: string | null;
  technician: string | null;
  /** The technician can collect now; false before release or while waiting for the supervisor's go-ahead. */
  workStarted: boolean;
  requestedAt: string | null;
  parts: PartToIssue[];
}

export interface PartsToIssueResponse {
  jobs: JobPartsToIssue[];
}
