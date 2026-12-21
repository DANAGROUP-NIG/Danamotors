"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/api/apiClient";

const root = "/credit-control";
export const creditTypes = { SIGNED_MOU: "Signed MOU", ONE_TIME_APPROVED: "One-time grant" } as const;
export type CreditType = keyof typeof creditTypes;
export const statusLabels = {
  PENDING: "Pending", APPROVED: "Approved", DECLINED: "Declined", SUPERSEDED: "Superseded",
  RAISED: "Submitted", UNDER_REVIEW: "Under review", RECOMMENDED: "Recommended",
  USED: "Used", SETTLED: "Settled", CANCELLED: "Cancelled",
  NOT_RECOMMENDED: "Not recommended", CLOSED: "Closed",
} as const;

type Status = keyof typeof statusLabels;
export type CreditSummary = {
  creditType: CreditType;
  creditLimit: number | null;
  creditDays: number | null;
  checkStatus: "PENDING" | "APPROVED" | "DECLINED" | "SUPERSEDED" | null;
  exposure?: Exposure;
};
type Exposure = { outstanding: number; available: number; overdueBills: number; overdueAmount: number };
type Page = { page: number; limit: number; hasMore: boolean };
export type Check = {
  id: string; jobCardId: string; jobNumber: string; customerName: string; amount: number;
  creditLimit: number | null; creditDays: number | null; status: Status;
  exposure?: Exposure; overLimit?: number; fits: boolean;
};
export type CreditRequest = {
  id: string; customerId: string; isDraft: boolean; customerName: string; amount: number; creditDays: number; reason: string;
  kind: "ONE_TIME" | "SIGNED_MOU"; status: Status;
  decisionComment: string | null; documents: Array<{ type: string; url: string }>;
};
type CreditCustomer = {
  documents: Array<{ id: string; type: string; url: string }>;
  id: string; serialNumber: number; companyName: string; fleetCount: number;
  creditLimit: number; creditDays: number; creditType: CreditType; exposure?: Exposure;
};

export function getCreditCustomers(page: number, creditType: CreditType | "", limit = 25, exporting = false) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (creditType) params.set("creditType", creditType);
  return apiGet<Page & { customers: CreditCustomer[] }>(`${root}/customers${exporting ? "/export" : ""}?${params}`);
}

export function useCreditControlLists(view: "checks" | "requests" | "customers" | null, page: number, type: CreditType | "") {
  const checks = useQuery({
    queryKey: [root, "checks", page],
    queryFn: () => apiGet<Page & { checks: Check[] }>(`${root}/checks?page=${page}`),
    enabled: view === "checks",
  });
  const requests = useQuery({
    queryKey: [root, "requests", page],
    queryFn: () => apiGet<Page & { requests: CreditRequest[]; requiredCreditDocuments: string[] }>(`${root}/requests?page=${page}`),
    enabled: view === "requests",
  });
  const customers = useQuery({
    queryKey: [root, "customers", page, type],
    queryFn: () => getCreditCustomers(page, type),
    enabled: view === "customers",
    refetchInterval: 30000,
  });
  return { checks, requests, customers };
}

export function useCreditControlMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      apiPost<{ warning?: string }>(`${root}/${path}`, body),
    onSuccess: (data, variables) => {
      void client.invalidateQueries({ queryKey: [root] });
      toast.success(variables.path.endsWith("/decision") ? "Credit decision recorded." : variables.path.endsWith("/submit") ? "Credit profile submitted to VP." : "Credit request saved.");
      if (data.warning) toast.warning(data.warning);
    },
    onError: error => toast.error(creditError(error, "Could not save the credit action.")),
  });
}

export function creditError(error: unknown, fallback: string) {
  const apiError = error as { response?: { status?: number; data?: { message?: string } } };
  return apiError.response?.status === 403
    ? "You do not have access to Credit Control in this branch."
    : apiError.response?.data?.message ?? fallback;
}

type AgeingReport = { rows: { companyName: string; oneTime: boolean; values: number[] }[]; totals: number[] };
export function useAgeing(asOf: string) {
  return useQuery({ queryKey: [root, "ageing", asOf], enabled: Boolean(asOf),
    queryFn: () => apiGet<AgeingReport>(root + "/ageing?asOf=" + asOf) });
}

export function uploadCreditFile(customerId: string, type: string, file: File, contentBase64: string) {
  return apiPost(root + "/documents", { customerId, type, fileName: file.name, mimeType: file.type, contentBase64 });
}
