import type { DiscrepancyFields } from "@/features/stock-discrepancy/types";

export type IndentStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "PICKING"
  | "PICKED"
  | "PARTLY_DISPATCHED"
  | "STN_CREATED"
  | "PACKED"
  | "DISPATCHED"
  | "IN_TRANSIT"
  | "MRN_CREATED"
  | "PARTIALLY_RECEIVED"
  | "RECEIVED"
  | "COMPLETED"
  | "REJECTED"
  | "CANCELLED";

export type TransportMode = "ROAD" | "AIR" | "SEA" | "COURIER" | "HAND_DELIVERY" | "DOOR_DELIVERY";
export type MobisOrderMode = "AIR" | "COURIER";

export type PersonRef = { id: string; firstName: string; lastName: string };
export type BranchRef = {
  id: string;
  name: string;
  /** On indent and STN detail, for the printed documents. */
  address?: string | null;
  city?: string | null;
  state?: string | null;
  phoneNumber?: string | null;
};

export type PartRef = {
  id: string;
  partNumber: string;
  name: string;
  uom: string;
  unitPrice: number;
  role: "MAIN" | "ALTERNATE";
  mainPartId?: string | null;
  partStatus: "ACTIVE" | "BLOCKED";
  partFlag?: string;
  priceCategoryCode?: string | null;
  retailRate?: number | null;
  taxable?: boolean;
};

export type LineSummary = {
  requested: number;
  approved: number | null;
  rejected: number;
  /** No longer to be supplied (legacy cancelled qty). */
  cancelled: number;
  picked: number;
  backOrder: number;
  dispatched: number;
  received: number;
  damaged: number;
  short: number;
  inTransit: number;
  suppliedWithAlternate: boolean;
};

export type IndentLine = {
  id: string;
  lineNumber: number;
  partId: string;
  part: PartRef;
  partFlag?: string | null;
  /** Legacy "Urgent required for Vehicle". */
  urgentQuantity: number;
  /** Legacy "Urgent required for Stock". */
  stockQuantity: number;
  /** Legacy "Stock Order (15 days consumption)". */
  stockOrderQuantity: number;
  requestedQuantity: number;
  mobisOrderMode?: MobisOrderMode | null;
  /** Legacy supply code: EP = exact part, APN = alternate part supplied. */
  supplyCode: "EP" | "APN";
  approvedQuantity: number | null;
  backOrderQuantity: number;
  /** Shipped so far, across every STN for this indent. */
  dispatchedQuantity: number;
  cancelledQuantity: number;
  cancelledAt?: string | null;
  cancelRemark?: string | null;
  unitRate: number;
  amount: number;
  currentStock: number | null;
  jobCardId?: string | null;
  // Who authorised this line (legacy per-line authorisation, e.g. SM on an urgent line).
  authorisedBy?: string | null;
  authorisedAt?: string | null;
  jobCard?: { id: string; jobNumber: string } | null;
  jobNumber?: string | null;
  jobDate?: string | null;
  vin?: string | null;
  registrationNumber?: string | null;
  vehicleModel?: string | null;
  remarks?: string | null;
  summary: LineSummary;
};

export type StatusHistoryEntry = {
  id: string;
  fromStatus: IndentStatus | null;
  toStatus: IndentStatus;
  remarks: string | null;
  createdAt: string;
  actor: PersonRef | null;
};

export type ProgressStep = {
  key: string;
  label: string;
  completed: boolean;
  at: string | null;
  by: PersonRef | null;
  remarks: string | null;
};

export type PickingLine = {
  id: string;
  indentLineId: string;
  requestedPartId: string;
  requestedPart: PartRef;
  partId: string;
  part: PartRef;
  isAlternate: boolean;
  availableQuantity: number;
  pickedQuantity: number;
  binLocation?: string | null;
};

export type PickingList = {
  id: string;
  pickingNumber: string;
  status: "OPEN" | "COMPLETED" | "CANCELLED";
  /** Who physically picked (legacy HHDC picker). */
  pickerName?: string | null;
  /** The STN this pick shipped on. */
  stnId?: string | null;
  createdAt: string;
  completedAt?: string | null;
  completedBy?: PersonRef | null;
  lines: PickingLine[];
};

export type StnLine = {
  id: string;
  /** Empty on a direct STN (stock sent without an indent). */
  indentLineId: string | null;
  pickingLineId: string | null;
  requestedPartId: string;
  requestedPart: PartRef;
  partId: string;
  part: PartRef;
  isAlternate: boolean;
  quantity: number;
  unitRate: number;
  amount: number;
  /** VAT under a VAT tax form (L, Z) on taxable parts. */
  vatPercent: number;
  taxAmount: number;
  // Running totals from the SRN posted against this line.
  receivedQuantity: number;
  damagedQuantity: number;
  shortQuantity: number;
};

export type TransferCase = {
  id: string;
  caseNumber: string;
  status: "PACKED" | "DISPATCHED" | "RECEIVED" | "CANCELLED";
  packerName?: string | null;
  weight?: number | null;
  totalQuantity: number;
  lines: { id: string; stnLineId: string; quantity: number }[];
};

export type PackingList = {
  id: string;
  packingNumber: string;
  /** Legacy "Packing List cum Gate Pass". */
  gatePassNumber?: string | null;
  status: "PACKED" | "DISPATCHED" | "CANCELLED";
  dispatchMode?: TransportMode | null;
  waybillNumber?: string | null;
  courierName?: string | null;
  consignmentWeight?: number | null;
  courierDate?: string | null;
  packingDate: string;
  dispatchedAt?: string | null;
  remarks?: string | null;
};

export type MrnLine = {
  id: string;
  stnLineId: string | null;
  partId: string;
  part: PartRef;
  receivedQuantity: number;
  damagedQuantity: number;
  shortQuantity: number;
  unitCost: number;
  amount: number;
  remarks?: string | null;
};

/**
 * Stock receipt note (SRN) generated by the receiving branch; one per receipt. Stored with vendor and
 * Mobis MRNs, but numbered in its own series.
 */
export type Mrn = {
  id: string;
  mrnNumber: string;
  source?: "BRANCH_TRANSFER";
  receiptDate: string;
  taxForm?: string | null;
  remarks?: string | null;
  totalReceived: number;
  totalDamaged: number;
  totalShort: number;
  /** Absent for users without sparepart:cost:read. */
  totalValue: number;
  /** Rounding to the naira (branch setting roundSrnTotal) and the amount booked; absent without cost rights. */
  roundOff?: number;
  netAmount?: number;
  receivedBy?: PersonRef | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  cancelledBy?: PersonRef | null;
  lines: MrnLine[];
} & DiscrepancyFields;

export type Stn = {
  id: string;
  stnNumber: string;
  status: "CREATED" | "DISPATCHED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";
  documentDate: string;
  taxForm?: string | null;
  transportMode?: TransportMode | null;
  remarks?: string | null;
  /** Migrated STNs only: the gate pass legacy issued with the STN itself (the packing list's is on packingList). */
  legacyGatePassNumber?: string | null;
  stockDeducted: boolean;
  totalQuantity: number;
  /** Goods at the dealer rate, without VAT. */
  totalValue: number;
  /** VAT on the sender's STN (forms L and Z); the receiving branch books the goods without it. */
  taxAmount: number;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  dispatchedAt?: string | null;
  dispatchedBy?: PersonRef | null;
  /** Indents shipped on this STN; empty for a direct STN. */
  indents: { id: string; indentNumber: string }[];
  lines: StnLine[];
  cases: TransferCase[];
  packingList: PackingList | null;
  mrns: Mrn[];
};

/** STN register row. */
export type StnListItem = Pick<
  Stn,
  "id" | "stnNumber" | "status" | "documentDate" | "transportMode" | "remarks" | "legacyGatePassNumber" | "totalQuantity" | "totalValue" | "indents"
> & {
  sourceBranchId: string;
  destinationBranchId: string;
  sourceBranch: BranchRef;
  destinationBranch: BranchRef;
  packingList: { id: string; packingNumber: string; gatePassNumber: string | null } | null;
  _count: { lines: number; cases: number; mrns: number };
};

/** STN detail: lines also say which indent they belong to. */
export type StnDetail = Omit<Stn, "lines"> & {
  sourceBranchId: string;
  destinationBranchId: string;
  sourceBranch: BranchRef;
  destinationBranch: BranchRef;
  createdBy?: PersonRef | null;
  cancelledBy?: PersonRef | null;
  edits: StnEdit[];
  lines: (StnLine & {
    indentLine: { id: string; lineNumber: number; indent: { id: string; indentNumber: string } } | null;
  })[];
};

/** A change to a dispatched STN before any SRN (legacy CSSTNEditLog). */
export type StnEdit = {
  id: string;
  partId?: string | null;
  partNumber?: string | null;
  oldQuantity?: number | null;
  newQuantity?: number | null;
  oldTaxForm?: string | null;
  newTaxForm?: string | null;
  oldRemarks?: string | null;
  newRemarks?: string | null;
  oldTransportMode?: TransportMode | null;
  newTransportMode?: TransportMode | null;
  reason: string;
  editedBy?: PersonRef | null;
  createdAt: string;
};

export type EditStnPayload = {
  reason: string;
  taxForm?: string;
  /** Empty clears the remarks. */
  remarks?: string;
  transportMode?: TransportMode;
  lines?: { stnLineId: string; quantity: number }[];
};

export type Indent = {
  id: string;
  indentNumber: string;
  status: IndentStatus;
  orderDate: string;
  remarks?: string | null;
  authorisedBy?: string | null;
  authorisedAt?: string | null;
  requestingBranchId: string;
  requestingBranch: BranchRef;
  sourceBranchId: string;
  sourceBranch: BranchRef;
  requestedBy: PersonRef;
  approvedBy?: PersonRef | null;
  approvedAt?: string | null;
  approvalRemarks?: string | null;
  rejectedBy?: PersonRef | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  cancelledBy?: PersonRef | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  lines: IndentLine[];
  statusHistory: StatusHistoryEntry[];
  progress: ProgressStep[];
  /** One picking list per pick round; the back order can be picked again after a dispatch. */
  pickingLists: PickingList[];
  openPickingList: PickingList | null;
  /** An indent can ship over several STNs, and one STN can carry several indents. */
  stns: Stn[];
  /** STNs still waiting for the requesting branch's SRN. */
  stnsInTransit: Stn[];
};

export type IndentListItem = {
  id: string;
  indentNumber: string;
  status: IndentStatus;
  orderDate: string;
  createdAt: string;
  submittedAt: string | null;
  requestingBranchId: string;
  sourceBranchId: string;
  requestingBranch: BranchRef;
  sourceBranch: BranchRef;
  requestedBy: PersonRef;
  stns: { id: string; stnNumber: string; status: Stn["status"] }[];
  _count: { lines: number };
};

export type IndentListResponse = {
  items: IndentListItem[];
  total: number;
  /** Submitted indents (waiting for approval) matching every filter except status. */
  pendingCount: number;
  page: number;
  limit: number;
};

export type PartSearchResult = PartRef & {
  unitRate: number;
  sourceAvailable: number;
  requestingStock: number;
};
export type PartLookup = {
  part: PartRef & { unitRate: number };
  requestingBranchStock: { quantity: number; reserved: number; available: number } | null;
  sourceBranchStock: { quantity: number; reserved: number; available: number } | null;
  alternates: {
    part: PartRef & { unitRate: number };
    sourceBranchStock: { quantity: number; reserved: number; available: number } | null;
  }[];
};

// ── Payloads ────────────────────────────────────────────────────────────────

export type CreateIndentPayload = {
  requestingBranchId: string;
  sourceBranchId: string;
  remarks?: string;
  authorisedBy?: string;
  submit?: boolean;
  lines: {
    partId: string;
    partFlag?: string;
    urgentQuantity?: number;
    stockQuantity?: number;
    stockOrderQuantity?: number;
    mobisOrderMode?: MobisOrderMode;
    jobCardId?: string;
    jobNumber?: string;
    vin?: string;
    registrationNumber?: string;
    vehicleModel?: string;
    remarks?: string;
  }[];
};

export type ApproveIndentPayload = {
  remarks?: string;
  pickerName?: string;
  lines?: { lineId: string; approvedQuantity?: number; supplyPartId?: string }[];
};

export type DispatchIndentPayload = {
  taxForm?: string;
  transportMode?: TransportMode;
  remarks?: string;
  waybillNumber?: string;
  courierName?: string;
  consignmentWeight?: number;
  packerName?: string;
  /** YYYY-MM-DD; the dispatch date when left out. */
  courierDate?: string;
  lines?: { pickingLineId: string; quantity: number }[];
  cases?: {
    packerName?: string;
    weight?: number;
    lines: { pickingLineId: string; quantity: number }[];
  }[];
};

/** Several picked indents of one branch on one STN. */
export type DispatchStnPayload = Omit<DispatchIndentPayload, "lines"> & { indentIds: string[] };

/** Free stock sent without an indent. */
export type DirectStnPayload = Omit<DispatchIndentPayload, "lines" | "cases"> & {
  sourceBranchId: string;
  destinationBranchId: string;
  remarks: string;
  lines: { partId: string; quantity: number }[];
  cases?: { packerName?: string; weight?: number; lines: { partId: string; quantity: number }[] }[];
};

export type ReceiveIndentPayload = {
  remarks?: string;
  closeShort?: boolean;
  lines?: { stnLineId: string; receivedQuantity: number; damagedQuantity?: number; remarks?: string }[];
};
