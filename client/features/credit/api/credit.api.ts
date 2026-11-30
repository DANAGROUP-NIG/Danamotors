import { apiGet, apiPost } from "@/lib/api/apiClient";
import { API_ROUTES } from "@/lib/constants/apiRoutes";
import type { CreateCreditApplicationPayload, CreditApplication } from "../types/credit.types";

export async function getCreditApplicationsRequest(params?: {
  status?: string;
  branchId?: string;
}): Promise<CreditApplication[]> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.branchId) query.set("branchId", params.branchId);
  const qs = query.toString();
  const result = await apiGet<{ applications: CreditApplication[] }>(
    `${API_ROUTES.credit.applications.base}${qs ? `?${qs}` : ""}`,
  );
  return result.applications;
}

export async function createCreditApplicationRequest(
  payload: CreateCreditApplicationPayload,
): Promise<CreditApplication> {
  const result = await apiPost<{ application: CreditApplication }>(
    API_ROUTES.credit.applications.base,
    payload,
  );
  return result.application;
}
