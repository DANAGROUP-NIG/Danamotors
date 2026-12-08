/** Mirrors server/src/modules/finance/bank-master.* (mounted at /finance/banks). */
import { apiGet, apiPost, apiPut } from "@/lib/api/apiClient";
import { API_ROUTES } from "@/lib/constants/apiRoutes";

export const BANK_MANAGE = "bank:manage";

export type BankRow = {
  id: string;
  code: string;
  name: string;
  accountNumber: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  /** Receipts (not cancelled) that name this bank. */
  receiptCount: number;
  lastUsedAt: string | null;
};

export type BankInput = { name: string; accountNumber: string | null; active: boolean; confirmSimilar?: boolean };

export const getBankMasterRequest = () => apiGet<{ banks: BankRow[] }>(`${API_ROUTES.finance.banks}/master`);
export const createBankRequest = (input: BankInput) => apiPost<{ bank: BankRow }>(API_ROUTES.finance.banks, input);
export const updateBankRequest = (id: string, input: Partial<BankInput>) =>
  apiPut<{ bank: BankRow }>(`${API_ROUTES.finance.banks}/${id}`, input);
