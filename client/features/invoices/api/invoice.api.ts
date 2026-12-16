import { apiGet, apiPatch, apiPost, apiPut } from "@/lib/api/apiClient";
import { API_ROUTES } from "@/lib/constants/apiRoutes";
import type { Invoice, InvoiceListResponse } from "../types/invoice.types";

export async function getInvoicesRequest(params?: {
  branchId?: string;
  customerId?: string;
}): Promise<InvoiceListResponse> {
  const query = new URLSearchParams();
  if (params?.branchId) query.set("branchId", params.branchId);
  if (params?.customerId) query.set("customerId", params.customerId);
  const qs = query.toString();
  return apiGet<InvoiceListResponse>(
    `${API_ROUTES.finance.invoices.base}${qs ? `?${qs}` : ""}`,
  );
}

export async function getInvoiceRequest(id: string): Promise<Invoice> {
  const result = await apiGet<{ invoice: Invoice }>(API_ROUTES.finance.invoices.detail(id));
  return result.invoice;
}

export type UpdateInvoicePayload = {
  dueDate?: string;
  notes?: string;
};

export type BillableJobCard = {
  serviceAdvisorId?: string | null;
  id: string;
  jobNumber: string;
  status: string;
  description: string;
  customer?: { id: string; firstName: string; lastName: string; companyName?: string | null } | null;
  vehicle?: { make?: string | null; model?: string | null; registrationNumber?: string | null } | null;
  branch: { id: string; name: string };
};

/** Terms clause 3: storage after the free period, proposed at billing for the advisor to accept or remove. */
export type StorageProposal = {
  notifiedAt: string;
  freeUntil: string;
  freeHours: number;
  dailyRate: string;
  days: number;
  proposedAmount: string;
};
export type StorageDecision = { decision: "ACCEPT" } | { decision: "REMOVE"; reason: string };

export type JobBillPreview = {
  /** Null when no storage charge is due. */
  storage?: StorageProposal | null;
  jobCards?: { id: string; jobNumber: string }[];
  vatBreakdown?: {category:string;rate:number;saleAmount:number;discount:number;taxableAmount:number;vat:number}[];
  review: { estimateId: string | null; status: string; canBill: boolean; issues: string[]; approvedSubtotal: number; actualSubtotal: number; rows: { type: string; referenceId?: string | null; description: string; approvedQuantity: number; actualQuantity: number; approvedAmount: number; actualAmount: number; difference: number; included: boolean; reason: string | null }[] };
  jobCard: BillableJobCard;
  lines: Array<{ id?: string; type: "PART" | "LABOUR" | "SERVICE"; description: string; quantity: number; rate: number; amount: number }>;
  totals: {
    partsTotal: number;
    labourTotal: number;
    serviceTotal: number;
    partsDiscountAmount: number;
    labourDiscountAmount: number;
    vatRate: number;
    vatAmount: number;
    roundOff: number;
    subtotal: number;
    total: number;
  };
};

export type ServiceAdvisor = { id: string; firstName: string; lastName: string; email: string };
export type ReceivingBank = { id: string; code: string; name: string; accountNumber?: string | null; active?: boolean };
export type CreateReceiptPayload = {
  advanceJobCardId?: string;
  branchId?: string;
  idempotencyKey?: string;
  issuedAt?: string;
  chequeNumber?: string;
  chequeDate?: string;
  customerId: string;
  mode: "POS" | "BANK_TRANSFER" | "CHEQUE" | "CASH";
  category: "SERVICE_PARTS" | "SALES_ENQUIRY";
  bankId?: string;
  amount: number;
  reference?: string;
  narration?: string;
  allocations: Array<{ invoiceId: string; amount: number }>;
};
export type ReceiptRegisterRow = {
  id: string;
  receiptNumber: string;
  issuedAt: string;
  mode: string;
  category: "SERVICE_PARTS" | "SALES_ENQUIRY";
  amount: number;
  advanceAmount: number;
  notes?: string | null;
  status: string;
  customer: { id: string; firstName: string; lastName: string; companyName?: string | null };
  bank?: { id: string; name: string } | null;
  allocations: Array<{ invoice: { invoiceNumber: string } | null; debitNote?: { number: string } | null }>;
};
/** One Lagos day (YYYY-MM-DD) or month (YYYY-MM) of the register's summary. */
export type ReceiptRegisterPeriod = { period: string; count: number; amount: number; byMode: Record<string, number> };
export type ReceiptRegisterMode = "ALL" | "CASH" | "BANK" | "CHEQUE" | "POS" | "BANK_TRANSFER";
export type ReceiptRegisterSummary = "NONE" | "DAY" | "MONTH";
export type ReceiptRegisterResponse = {
  receipts: ReceiptRegisterRow[];
  totalsByMode: Record<string, number>;
  grandTotal: number;
  summary: ReceiptRegisterPeriod[] | null;
};
export type CreateJobBillPayload = {
  jobCardId: string;
  consolidateVehicle?: boolean;
  partsDiscountPercent: number;
  labourDiscountPercent: number;
  serviceAdvisorId: string;
  notes?: string;
  /** A repeated request returns the bill it already created. */
  requestId?: string;
  /** Required when the preview proposes a storage charge. */
  storageCharge?: StorageDecision;
};

export async function getBillableJobCardsRequest(branchId?: string): Promise<{ jobCards: BillableJobCard[] }> {
  return apiGet(`${API_ROUTES.finance.jobCardsBillable}${branchId ? `?branchId=${branchId}` : ""}`);
}

export async function getServiceAdvisorsRequest(branchId?: string): Promise<{ advisors: ServiceAdvisor[] }> {
  return apiGet(`${API_ROUTES.finance.serviceAdvisors}${branchId ? `?branchId=${branchId}` : ""}`);
}

export async function previewJobBillRequest(input: {
  jobCardId: string;
  consolidateVehicle?: boolean;
  partsDiscountPercent: number;
  labourDiscountPercent: number;
}): Promise<{ preview: JobBillPreview }> {
  return apiPost(API_ROUTES.finance.jobBillPreview, input);
}

export async function createJobBillRequest(payload: CreateJobBillPayload): Promise<Invoice> {
  const result = await apiPost<{ invoice: Invoice }>(API_ROUTES.finance.jobBills, payload);
  return result.invoice;
}

/** Active banks for receipts; includeInactive adds deactivated ones (the Receipt Register filter, for old receipts). */
export async function getBanksRequest(options: { includeInactive?: boolean } = {}): Promise<{ banks: ReceivingBank[] }> {
  return apiGet(options.includeInactive ? `${API_ROUTES.finance.banks}?includeInactive=true` : API_ROUTES.finance.banks);
}

export async function createReceiptRequest(payload: CreateReceiptPayload) {
  return apiPost<{ receipt: { id: string; receiptNumber: string } }>(API_ROUTES.finance.receipts, payload);
}

export async function cancelInvoiceRequest(id: string, remark: string): Promise<Invoice> {
  const result = await apiPatch<{ invoice: Invoice }>(`${API_ROUTES.finance.invoices.detail(id)}/cancel`, { remark });
  return result.invoice;
}

export async function getReceiptRegisterRequest(params: {
  branchId?: string;
  from?: string;
  to?: string;
  category: "ALL" | "SERVICE_PARTS" | "SALES_ENQUIRY";
  mode?: ReceiptRegisterMode;
  bankId?: string;
  summary?: ReceiptRegisterSummary;
}): Promise<ReceiptRegisterResponse> {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  query.set("category", params.category);
  if (params.branchId) query.set("branchId", params.branchId);
  if (params.mode && params.mode !== "ALL") query.set("mode", params.mode);
  if (params.bankId) query.set("bankId", params.bankId);
  if (params.summary && params.summary !== "NONE") query.set("summary", params.summary);
  return apiGet(`${API_ROUTES.finance.receiptRegister}?${query.toString()}`);
}

export async function updateReceiptRequest(id: string, payload: { amount?: number; narration?: string }) {
  return apiPatch(`${API_ROUTES.finance.receipts}/${id}`, payload);
}

export async function cancelReceiptRequest(id: string, remark: string) {
  return apiPatch(`${API_ROUTES.finance.receipts}/${id}/cancel`, { remark });
}

export async function updateInvoiceRequest(
  id: string,
  payload: UpdateInvoicePayload,
): Promise<Invoice> {
  const result = await apiPut<{ invoice: Invoice }>(
    API_ROUTES.finance.invoices.detail(id),
    payload,
  );
  return result.invoice;
}
