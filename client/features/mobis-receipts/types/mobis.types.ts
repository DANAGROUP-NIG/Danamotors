import type { DiscrepancyFields } from "@/features/stock-discrepancy/types";

export type ReceivedMode = "COURIER" | "AIR" | "SEA" | "ROAD";
export type MitStatus = "IN_TRANSIT" | "VERIFIED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";

type PersonRef = { id: string; firstName: string; lastName: string };
type BranchRef = { id: string; name: string; code: string | null };

export type MobisMitLine = {
  id: string;
  partId: string;
  part: { id: string; partNumber: string; name: string; partStatus: "ACTIVE" | "BLOCKED"; unitPrice: number; uom: string };
  filePartNumber: string | null;
  filePartName: string | null;
  orderNumber: string | null;
  lineNumber: number | null;
  caseNumbers: string | null;
  intRef: string | null;
  weight: number | null;
  hsCode: string | null;
  quantity: number;
  unitPrice: number;
  amount: number;
  newPart: boolean;
  receivedQuantity: number;
  damagedQuantity: number;
  shortQuantity: number;
};

export type Mrn = {
  id: string;
  mrnNumber: string;
  taxForm: string;
  conversionRate: number;
  receiptDate: string;
  remarks: string | null;
  totalReceived: number;
  totalDamaged: number;
  totalShort: number;
  /** Absent for users without sparepart:cost:read. */
  totalValue: number;
  receivedBy: PersonRef | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  cancelledBy?: PersonRef | null;
} & DiscrepancyFields;

export type MobisMit = {
  id: string;
  mitNumber: string;
  status: MitStatus;
  vendor: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  conversionRate: number;
  receivedMode: ReceivedMode | null;
  physicalReceiptDate: string | null;
  sourceFileName: string | null;
  remarks: string | null;
  totalCases: number;
  totalQuantity: number;
  totalAmount: number;
  cancelledAt: string | null;
  createdAt: string;
  destinationBranchId: string;
  destinationBranch: BranchRef;
  createdBy: PersonRef | null;
  lines: MobisMitLine[];
  /** Live MRNs, oldest first. Usually one; a legacy MIT part-received on one MRN takes its other lines on a later one. */
  mrns: Mrn[];
  /** MRNs raised on this MIT and cancelled; each sent the MIT back in transit to be received again. */
  cancelledMrns?: Mrn[];
};

export type MobisMitListItem = Omit<MobisMit, "lines" | "mrns" | "cancelledMrns"> & {
  mrns: { id: string; mrnNumber: string; receiptDate: string; totalValue: number }[];
  _count: { lines: number };
};

/** A vendor an MIT can come from (import vendors listed first). */
export type MitVendor = { id: string; code: string | null; name: string; vendorType: string | null; isMobis: boolean };

export type ImportMitPayload = {
  destinationBranchId: string;
  invoiceNumber: string;
  invoiceDate?: string;
  /** Left out for Mobis. */
  vendorId?: string;
  // No conversionRate: the server uses the rate Finance set (Finance → Mobis pricing).
  physicalReceiptDate?: string;
  receivedMode: ReceivedMode;
  remarks?: string;
  sourceFileName?: string;
  ignoreMissingParts: boolean;
  lines: {
    orderNumber?: string;
    lineNumber?: string;
    partNumber: string;
    partName?: string;
    quantity: number;
    unitPrice: number;
    amount?: number;
    caseNumber?: string;
    intRef?: string;
    weight?: number;
    hsCode?: string;
  }[];
};

export type CreateMrnPayload = {
  taxForm?: string;
  receiptDate?: string;
  remarks?: string;
  lines?: { mitLineId: string; receivedQuantity: number; damagedQuantity?: number }[];
};

export type PartMatch = {
  partNumber: string;
  part: { id: string; partNumber: string; name: string; partStatus: "ACTIVE" | "BLOCKED"; unitPrice: number } | null;
};
