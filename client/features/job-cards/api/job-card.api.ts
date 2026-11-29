import { apiGet, apiPost } from "@/lib/api/apiClient";
import { API_ROUTES } from "@/lib/constants/apiRoutes";
import type { JobCard, JobCardListResponse } from "../types/job-card.types";

export async function getJobCardsRequest(params?: {
  page?: number;
  limit?: number;
  branchId?: string;
  customerId?: string;
  search?: string;
  status?: string;
  unassignedTechnician?: boolean;
  /** SERVICE (server default), PDI, ALL, or HISTORY (PDI only when the PDI setting includes it). */
  jobType?: "SERVICE" | "PDI" | "ALL" | "HISTORY";
  dateFrom?: string;
  dateTo?: string;
  /** Workshop board, Table view (phase 10). */
  advisorId?: string;
  technicianId?: string;
  /** One step, or several separated by commas (for example BILLING,DELIVERY). */
  stage?: string;
}): Promise<JobCardListResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));
  if (params?.branchId) query.set("branchId", params.branchId);
  if (params?.customerId) query.set("customerId", params.customerId);
  if (params?.search) query.set("search", params.search);
  if (params?.status) query.set("status", params.status);
  if (params?.jobType) query.set("jobType", params.jobType);
  if (params?.unassignedTechnician) query.set("unassignedTechnician", "true");
  if (params?.dateFrom) query.set("dateFrom", params.dateFrom);
  if (params?.dateTo) query.set("dateTo", params.dateTo);
  if (params?.advisorId) query.set("advisorId", params.advisorId);
  if (params?.technicianId) query.set("technicianId", params.technicianId);
  if (params?.stage) query.set("stage", params.stage);
  const qs = query.toString();
  return apiGet<JobCardListResponse>(
    `${API_ROUTES.service.jobCards.base}${qs ? `?${qs}` : ""}`,
  );
}

export async function getJobCardRequest(id: string): Promise<JobCard> {
  const data = await apiGet<{ jobCard: JobCard }>(
    API_ROUTES.service.jobCards.detail(id),
  );
  return data.jobCard;
}

/** Opening a job card: only what is needed to create it (job card revamp phase 2). */
export interface CreateJobCardPayload {
  branchName: string;
  serviceId?: string;
  serviceTypeId: string;
  serviceAdvisorId: string;
  mileage: number;
  /** Left out when a booking is checked in: the check-in Details step sets it. */
  promisedAt?: string;
  complaints: {
    complaintCodeId?: string;
    defectCode?: string;
    description?: string;
    spare?: number;
    oil?: number;
    labour?: number;
  }[];
  isRepeat?: boolean;
  previousJobId?: string;
  repeatReason?: string;
  description: string;
  appointmentId?: string;
  customerId?: string;
  vehicleId?: string;
  acFitted?: boolean;
  odometerReplaced?: boolean;
  odometerReplacedReason?: string;
  /** The adviser informed the customer of the warranty coverage. */
  warrantyAcknowledged?: boolean;
  /** Open campaigns the adviser acknowledged. */
  acknowledgedCampaignIds?: string[];
}

export type CreatedJobCard = JobCard & {
  warrantyCase: { id: string; caseNumber: string } | null;
}

export async function createJobCardRequest(
  data: CreateJobCardPayload,
): Promise<CreatedJobCard> {
  const result = await apiPost<{ jobCard: CreatedJobCard }>(
    data.appointmentId ? `/service/appointments/${data.appointmentId}/convert` : API_ROUTES.service.jobCards.base,
    {
      ...data,
      serviceId: data.serviceId || undefined,
      appointmentId: data.appointmentId || undefined,
      customerId: data.customerId || undefined,
      vehicleId: data.vehicleId || undefined,
    },
  );
  return result.jobCard;
}
