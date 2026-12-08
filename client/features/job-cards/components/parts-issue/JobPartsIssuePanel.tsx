"use client";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { INVENTORY_PERMISSIONS, JOB_PART_ISSUER_ROLES } from "@/features/auth/roles";
import { useJobPartsToIssue } from "../../hooks/use-job-parts-check";
import { JobCardParts } from "./PartsToIssuePage";

/**
 * The store issues approved parts from the job card itself (no trip to another menu). Shown to store staff
 * while the approved estimate still has parts to issue; issuing tells the technician to collect them.
 */
export function JobPartsIssuePanel({ jobCardId, branchId }: { jobCardId: string; branchId: string }) {
  const { hasAccess, hasPermission } = useAuth();
  const allowed = hasAccess(JOB_PART_ISSUER_ROLES) && hasPermission(INVENTORY_PERMISSIONS.PARTISSUANCE_CREATE);
  const query = useJobPartsToIssue(jobCardId, allowed);
  if (!allowed || !query.data?.job) return null;
  return <JobCardParts job={query.data.job} branchId={branchId} highlighted={false} onJobCard />;
}
