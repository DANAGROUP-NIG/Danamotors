"use client";
import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut } from "@/lib/api/apiClient";
import { jobCardKeys } from "../api/job-card.keys";
import type { JobPartsToIssue } from "../types/parts-issue.types";
import type {
  AnswerQueryPayload,
  AskQueryPayload,
  JobPartsCheck,
  JobPartsQueries,
  PartAnswerPayload,
  PartOption,
  QueryOption,
} from "../types/job-parts-check.types";

const base = (id: string) => `/service/job-cards/${id}/parts-check`;
export const partsCheckKey = (id: string) => [...jobCardKeys.detail(id), "parts-check"] as const;
export const partsQueriesKey = (id: string) => [...jobCardKeys.detail(id), "parts-queries"] as const;
export const jobPartsToIssueKey = (id: string) => [...jobCardKeys.detail(id), "parts-to-issue"] as const;

/** The store's parts check for one job: parts, stock, alternates and answers. */
export function useJobPartsCheck(id: string, enabled = true) {
  return useQuery({ queryKey: partsCheckKey(id), queryFn: () => apiGet<JobPartsCheck>(base(id)), enabled: enabled && !!id });
}

/** Any active part with its stock at the job's branch, for "Change part". */
export function usePartSearch(id: string, q: string, enabled: boolean) {
  return useQuery({
    queryKey: [...partsCheckKey(id), "search", q] as const,
    queryFn: () => apiGet<{ options: PartOption[] }>(`${base(id)}/parts?q=${encodeURIComponent(q)}`),
    enabled: enabled && !!id,
    staleTime: 30_000,
    // Search results are fetched for what was typed; they do not follow the job.
    refetchInterval: false,
  });
}

export function useAnswerPart(id: string) {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: ({ itemId, body }: { itemId: string; body: PartAnswerPayload }) =>
      apiPut<JobPartsCheck, PartAnswerPayload>(`${base(id)}/items/${itemId}`, body),
    onSuccess: (check) => {
      client.setQueryData(partsCheckKey(id), check);
      // The handoff's gate (every part answered) lives on the workspace.
      void client.invalidateQueries({ queryKey: jobCardKeys.workspace(id) });
    },
  });
}

/** Parts queries on the current estimate. */
export function useJobPartsQueries(id: string, enabled = true) {
  return useQuery({
    queryKey: partsQueriesKey(id),
    queryFn: () => apiGet<JobPartsQueries>(`${base(id)}/queries`),
    enabled: enabled && !!id,
  });
}

export function useQuerySuggestions(id: string, lineId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...partsQueriesKey(id), "suggestions", lineId] as const,
    queryFn: () => apiGet<{ options: QueryOption[] }>(`${base(id)}/queries/lines/${lineId}/suggestions`),
    enabled: enabled && !!id && !!lineId,
  });
}

/** After a query change: the queries (from the response), the estimate and the workspace owner. */
function useApplyQueries(id: string) {
  const client = useQueryClient();
  return useCallback(
    (queries: JobPartsQueries) => {
      client.setQueryData(partsQueriesKey(id), queries);
      void client.invalidateQueries({ queryKey: jobCardKeys.detail(id) });
    },
    [client, id],
  );
}

export function useAskStore(id: string) {
  const apply = useApplyQueries(id);
  return useMutation({
    networkMode: "always",
    mutationFn: (body: AskQueryPayload) => apiPost<JobPartsQueries, AskQueryPayload>(`${base(id)}/queries`, body),
    onSuccess: apply,
  });
}

export function useWithdrawQuery(id: string) {
  const apply = useApplyQueries(id);
  return useMutation({
    networkMode: "always",
    mutationFn: (queryId: string) => apiPost<JobPartsQueries, { queryId: string }>(`${base(id)}/queries/withdraw`, { queryId }),
    onSuccess: apply,
  });
}

export function useAnswerQuery(id: string) {
  const apply = useApplyQueries(id);
  return useMutation({
    networkMode: "always",
    mutationFn: (body: AnswerQueryPayload) => apiPost<JobPartsQueries, AnswerQueryPayload>(`${base(id)}/queries/answer`, body),
    onSuccess: apply,
  });
}

export function useApplyOption(id: string) {
  const apply = useApplyQueries(id);
  return useMutation({
    networkMode: "always",
    mutationFn: (body: { lineId: string; sparePartId: string }) =>
      apiPost<JobPartsQueries, { lineId: string; sparePartId: string }>(`${base(id)}/queries/apply`, body),
    onSuccess: apply,
  });
}

/** The store's issue panel on the job card: approved parts still to issue for this job. */
export function useJobPartsToIssue(id: string, enabled: boolean) {
  return useQuery({
    queryKey: jobPartsToIssueKey(id),
    queryFn: () => apiGet<{ job: JobPartsToIssue | null }>(`${base(id)}/to-issue`),
    enabled: enabled && !!id,
    refetchInterval: 30_000,
  });
}
