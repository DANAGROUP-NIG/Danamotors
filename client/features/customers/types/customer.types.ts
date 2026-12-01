import type { CreditSummary } from "@/features/credit-control/use-credit-control";
import type { CustomerCategory } from "../lib/customer-category";

export type Customer = {
  creditControl?: CreditSummary | null;
  residencePhone?: string | null;
  fax?: string | null;
  stdCode?: string | null;
  vip?: boolean;
  anniversaryDate?: string | null;
  preferredFollowupDay?: string | null;
  preferredFollowupTime?: string | null;
  code?: string | null;
  creditDays?: number | null;
  partyStatus?: "CUSTOMER" | "DEALER" | "FA_PARTY" | "VENDOR";
  type?: CustomerCategory;
  salutation?: string | null;
  companyName?: string | null;
  contactPerson?: string | null;
  registeredName?: string | null;
  mobile2?: string | null;
  office1?: string | null;
  office2?: string | null;
  house?: string | null;
  street?: string | null;
  zone?: string | null;
  tallyPartyCode?: string | null;
  segment?: string | null;
  district?: string | null;
  companyType?: string | null;
  vendorType?: string | null;
  mrnRateType?: "D" | "R" | null;
  governmentVehicle?: boolean;
  ownCompanyVehicle?: boolean;
  creditLimit?: number | null;
  organizationId?: string | null;
  vehicles?: { id: string; vin: string; registrationNumber?: string | null }[];
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phoneNumber?: string;
  dateOfBirth?: string;
  driverLicenseNumber?: string;
  address?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  tin?: string | null;
  nin?: string | null;
  country?: string;
  preferredContactMethod?: string;
  branchId: string;
  tallyLedgerId?: string | null;
  tallyLedger?: { id: string; code: string; name: string; active: boolean } | null;
  createdBy?: { id: string; firstName: string; lastName: string } | null;
  hasAccount?: boolean;
  account?: {
    id: string;
    isActive: boolean;
    lastLoginAt?: string | null;
    createdAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateCustomerPayload = {
  creditDays?: number | null;
  partyStatus?: Customer["partyStatus"];
  type?: CustomerCategory;
  firstName: string;
  lastName: string;
  email?: string;
  phoneNumber?: string;
  dateOfBirth?: string;
  driverLicenseNumber?: string;
  address?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  tin?: string | null;
  nin?: string | null;
  country?: string;
  preferredContactMethod?: string;
  branchId: string;
};

export type UpdateCustomerPayload = Partial<CreateCustomerPayload>;

export type CustomerListResponse = {
  customers: Customer[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
};
