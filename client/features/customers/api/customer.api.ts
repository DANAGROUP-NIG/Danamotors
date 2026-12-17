import { apiDelete, apiGet, apiPut, apiPost } from "@/lib/api/apiClient";
import { API_ROUTES } from "@/lib/constants/apiRoutes";
import type { CustomerCategory } from "../lib/customer-category";
import type {
  CreateCustomerPayload,
  Customer,
  CustomerListResponse,
  UpdateCustomerPayload,
} from "../types/customer.types";

function customerPayload(payload: CreateCustomerPayload | UpdateCustomerPayload) {
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => [key,
    ["anniversaryDate", "preferredFollowupDay", "preferredFollowupTime"].includes(key) && value === "" ? null : value,
  ]));
}

export async function getCustomersRequest(params?: {
  page?: number;
  limit?: number;
  search?: string;
  category?: CustomerCategory;
  branchId?: string;
  deleted?: boolean;
}): Promise<CustomerListResponse> {
  const query = new URLSearchParams();
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));
  if (params?.search) query.set("search", params.search);
  if (params?.category) query.set("category", params.category);
  if (params?.branchId) query.set("branchId", params.branchId);
  if (params?.deleted) query.set("deleted", "true");
  const qs = query.toString();
  return apiGet<CustomerListResponse>(
    `${API_ROUTES.customers.base}${qs ? `?${qs}` : ""}`,
  );
}

export async function getCustomerRequest(id: string): Promise<Customer> {
  const data = await apiGet<{ customer: Customer }>(
    API_ROUTES.customers.detail(id),
  );
  return data.customer;
}

export async function createCustomerRequest(
  payload: CreateCustomerPayload,
): Promise<Customer> {
  const result = await apiPost<{ customer: Customer }>(
    API_ROUTES.customers.base,
    customerPayload(payload),
  );
  return result.customer;
}

export async function updateCustomerRequest(
  id: string,
  payload: UpdateCustomerPayload,
): Promise<Customer> {
  const result = await apiPut<{ customer: Customer }>(
    API_ROUTES.customers.detail(id),
    customerPayload(payload),
  );
  return result.customer;
}

export async function deleteCustomerRequest(id: string): Promise<void> {
  return apiDelete<void>(API_ROUTES.customers.detail(id));
}

export async function manageCustomerAccountRequest(
  id: string,
  payload: { password: string; isActive?: boolean },
): Promise<{ account: NonNullable<Customer["account"]> }> {
  const result = await apiPost<{ account: NonNullable<Customer["account"]> }>(
    API_ROUTES.customers.account(id),
    { password: payload.password, isActive: payload.isActive },
  );
  return result;
}

export async function updateCustomerTallyLedgerRequest(id: string, tallyLedgerCode: string | null) {
  const result = await apiPut<{ customer: Customer }, { tallyLedgerCode: string | null }>(
    API_ROUTES.customers.tallyLedger(id),
    { tallyLedgerCode },
  );
  return result.customer;
}
