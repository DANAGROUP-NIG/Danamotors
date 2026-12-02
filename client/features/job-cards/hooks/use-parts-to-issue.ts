"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api/apiClient";
import { jobCardKeys } from "../api/job-card.keys";
import type { JobPartsToIssue, PartToIssue, PartsToIssueResponse } from "../types/parts-issue.types";

export const partsToIssueKey = (branchId: string) => [...jobCardKeys.all, "parts-to-issue", branchId] as const;

/** The store's queue at one branch: approved parts not issued in full yet. */
export function usePartsToIssue(branchId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: partsToIssueKey(branchId ?? ""),
    queryFn: () => apiGet<PartsToIssueResponse>(`/service/parts-to-issue?branchId=${branchId}`),
    enabled: enabled && !!branchId,
    refetchInterval: 60_000,
  });
}

interface IssueInput {
  job: JobPartsToIssue;
  branchId: string;
  issuedById: string;
  lines: { part: PartToIssue; quantity: number }[];
}

/**
 * Issues each part through the existing part issue, which checks the approved estimate, moves the
 * stock and tells the technician the parts are ready. Stops at the first refusal; parts issued before
 * it stay issued, and the queue reloads to show what is left.
 */
export function useIssueParts() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ job, branchId, issuedById, lines }: IssueInput) => {
      let issued = 0;
      for (const { part, quantity } of lines) {
        await apiPost("/inventory/issuances", {
          sparePartId: part.sparePartId,
          branchId,
          jobCardId: job.id,
          issuedById,
          quantity,
          notes: `Issued for job card ${job.jobNumber}`,
        });
        issued += 1;
      }
      return issued;
    },
    onSettled: (_data, _error, input) => {
      void client.invalidateQueries({ queryKey: partsToIssueKey(input.branchId) });
      void client.invalidateQueries({ queryKey: jobCardKeys.detail(input.job.id) });
    },
  });
}
