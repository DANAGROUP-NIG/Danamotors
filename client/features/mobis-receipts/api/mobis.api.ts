import { apiGet, apiPatch, apiPost } from "@/lib/api/apiClient";
import type {
  CreateMrnPayload,
  ImportMitPayload,
  MitStatus,
  MobisMit,
  MitVendor,
  MobisMitListItem,
  PartMatch,
} from "../types/mobis.types";

const BASE = "/inventory/mobis/mit";

export const mobisKeys = {
  all: ["mobis-mit"] as const,
  list: (params: Record<string, unknown>) => [...mobisKeys.all, "list", params] as const,
  detail: (id: string) => [...mobisKeys.all, "detail", id] as const,
};

/** `branchId` narrows the list for cross-branch users; the server keeps everyone else to their own branch. */
export async function getMobisMitsRequest(params: { status?: MitStatus; search?: string; branchId?: string } = {}) {
  const q = new URLSearchParams();
  if (params.status) q.set("status", params.status);
  if (params.search) q.set("search", params.search);
  if (params.branchId) q.set("branchId", params.branchId);
  const qs = q.toString();
  const data = await apiGet<{ mits: MobisMitListItem[] }>(`${BASE}${qs ? `?${qs}` : ""}`);
  return data.mits;
}

export async function getMobisMitRequest(id: string) {
  const data = await apiGet<{ mit: MobisMit }>(`${BASE}/${id}`);
  return data.mit;
}

export async function searchMitVendorsRequest(search: string) {
  const data = await apiGet<{ vendors: MitVendor[] }>(`${BASE}/vendors?search=${encodeURIComponent(search)}`);
  return data.vendors;
}

export async function matchPartsRequest(partNumbers: string[]) {
  const data = await apiPost<{ matches: PartMatch[] }>(`${BASE}/match-parts`, { partNumbers });
  return data.matches;
}

export async function importMitRequest(payload: ImportMitPayload) {
  const data = await apiPost<{ mit: MobisMit }>(BASE, payload);
  return data.mit;
}

export async function createMrnRequest(id: string, payload: CreateMrnPayload) {
  const data = await apiPost<{ mit: MobisMit }>(`${BASE}/${id}/mrn`, payload);
  return data.mit;
}

export async function cancelMitRequest(id: string, reason?: string) {
  const data = await apiPatch<{ mit: MobisMit }>(`${BASE}/${id}/cancel`, { reason });
  return data.mit;
}

/** Cancels a Mobis MRN: its stock comes back out and the MIT goes back in transit. Returns the MIT. */
export async function cancelMobisMrnRequest(mrnId: string, reason: string) {
  const data = await apiPost<{ mit: MobisMit }>(`/inventory/mrn/${mrnId}/cancel`, { reason });
  return data.mit;
}
