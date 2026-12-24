import { apiGet, apiPatch, apiPost } from "@/lib/api/apiClient";
import type {
  EditStnPayload,
  DirectStnPayload,
  DispatchStnPayload,
  ReceiveIndentPayload,
  StnDetail,
  StnListItem,
} from "../types/indent.types";

const BASE = "/inventory/stn";

export const stnKeys = {
  all: ["stns"] as const,
  list: (params: Record<string, unknown>) => [...stnKeys.all, "list", params] as const,
  detail: (id: string) => [...stnKeys.all, "detail", id] as const,
};

export async function getStnsRequest(params: { status?: StnListItem["status"]; search?: string; branchId?: string } = {}) {
  const sp = new URLSearchParams();
  if (params.status) sp.set("status", params.status);
  if (params.search) sp.set("search", params.search);
  if (params.branchId) sp.set("branchId", params.branchId);
  const qs = sp.toString() ? `?${sp}` : "";
  return (await apiGet<{ stns: StnListItem[] }>(`${BASE}${qs}`)).stns;
}

export async function getStnRequest(id: string) {
  return (await apiGet<{ stn: StnDetail }>(`${BASE}/${id}`)).stn;
}

/** One STN for the picked indents of one branch. */
export async function dispatchStnRequest(payload: DispatchStnPayload) {
  return (await apiPost<{ stn: StnDetail }>(`${BASE}/dispatch`, payload)).stn;
}

/** Free stock sent without an indent. */
export async function directStnRequest(payload: DirectStnPayload) {
  return (await apiPost<{ stn: StnDetail }>(`${BASE}/direct`, payload)).stn;
}

/** Before any SRN: stock goes back to the sender, indent lines back on back order. */
export async function cancelStnRequest(id: string, reason: string) {
  return (await apiPatch<{ stn: StnDetail }>(`${BASE}/${id}/cancel`, { reason })).stn;
}

/** Before any SRN: issued quantities and the tax form (legacy STN edit). */
export async function editStnRequest(id: string, payload: EditStnPayload) {
  return (await apiPatch<{ stn: StnDetail }>(`${BASE}/${id}/edit`, payload)).stn;
}

export async function receiveStnRequest(id: string, payload: ReceiveIndentPayload) {
  return (await apiPost<{ stn: StnDetail }>(`${BASE}/${id}/receive`, payload)).stn;
}

/** Cancels an SRN: its stock comes back out and the STN reopens to be received again. Returns the STN, refreshed. */
export async function cancelSrnRequest(stnId: string, srnId: string, reason: string) {
  await apiPost(`/inventory/transfer-mrns/${srnId}/cancel`, { reason });
  return getStnRequest(stnId);
}
