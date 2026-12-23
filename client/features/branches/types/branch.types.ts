export type Branch = {
  id: string;
  name: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  phoneNumber?: string;
  phone2?: string;
  fax?: string;
  email?: string;
  isActive: boolean;
  usersCount: number;
  /** Legacy store-location code, e.g. A, QS, DH. */
  code?: string | null;
  /** Legacy store-location short name, e.g. VI-2. */
  shortName?: string | null;
  /** Set when this is a sub-location (store, godown) at another branch's premises. */
  parentBranchId?: string | null;
  parentBranch?: { id: string; name: string; code: string | null } | null;
  /** Vendor MRN and MRN return totals are rounded to the naira (legacy control1.roundmrn). */
  roundMrnTotal?: boolean;
  /** SRN (transfer receipt) totals are rounded to the naira (legacy Control4.RoundSRN; on by default). */
  roundSrnTotal?: boolean;
  /** The Central Parts Department (legacy DH); only one branch is marked. */
  isCentralStore?: boolean;
  /** Listed in the sidebar branch switcher. */
  showInSwitcher?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type BranchDetail = Branch & {
  jobCardsCount: number;
  appointmentsCount: number;
  subLocations?: { id: string; name: string; code: string | null }[];
};

export type CreateBranchPayload = {
  name: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  phoneNumber?: string;
  phone2?: string;
  fax?: string;
  email?: string;
  code?: string;
  shortName?: string;
  parentBranchId?: string;
};

/** Contact fields an edit can clear by sending null. */
type ClearableContact = "address" | "city" | "state" | "country" | "phoneNumber" | "phone2" | "fax" | "email";

export type UpdateBranchPayload = Partial<
  Omit<CreateBranchPayload, "code" | "shortName" | "parentBranchId" | ClearableContact> & { [K in ClearableContact]: string | null } & {
    /** null clears the short name. */
    shortName: string | null;
    isActive?: boolean;
    roundMrnTotal?: boolean;
    roundSrnTotal?: boolean;
    isCentralStore?: boolean;
    showInSwitcher?: boolean;
    /** null clears the code. */
    code: string | null;
    /** null makes the branch top-level again. */
    parentBranchId: string | null;
  }
>;

export type BranchListResponse = {
  branches: Branch[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
};
