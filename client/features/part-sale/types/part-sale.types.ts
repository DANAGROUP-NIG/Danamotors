// Mirrors server/src/modules/part-sale (CPD customer purchase orders, counter sales, sale returns).

export type CustomerOrderStatus = "OPEN" | "PARTLY_BILLED" | "BILLED" | "CANCELLED";
export type TransportMode = "ROAD" | "AIR" | "SEA" | "COURIER" | "HAND_DELIVERY" | "DOOR_DELIVERY";
/** Legacy tax form: L (VAT sale) or X "TRNSFR WO/V" (transfer without VAT). */
export type SaleTaxForm = "VAT_SALE" | "TRANSFER_WITHOUT_VAT";

type UserRef = { id: string; firstName: string; lastName: string } | null;
type BranchRef = {
  id: string;
  name: string;
  code?: string | null;
  // Printed in the document header.
  address?: string | null;
  city?: string | null;
  state?: string | null;
  phoneNumber?: string | null;
};

export type SaleCustomer = {
  id: string;
  code: string | null;
  firstName: string;
  lastName: string;
  companyName: string | null;
  house: string | null;
  street: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  phoneNumber: string | null;
  creditDays: number | null;
};

export type CustomerSearchResult = SaleCustomer & { name: string; outstanding: number };

export type SalePart = {
  id: string;
  partNumber: string;
  name: string;
  uom: string;
  partFlag: string;
  taxable: boolean;
  priceCategoryCode?: string | null;
};

export type OrderLineCounts = {
  orderedQuantity: number;
  pickedQuantity: number;
  /** Picked units a posted handheld pick confirmed; only the rest can be sent to a handheld. */
  handheldCheckedQuantity?: number;
  billedQuantity: number;
  cancelledQuantity: number;
};

export type CustomerOrderListItem = {
  id: string;
  cpoNumber: string;
  branchId: string;
  branch: BranchRef;
  customerId: string;
  customer: SaleCustomer;
  customerRefNo: string | null;
  orderDate: string;
  validTill: string | null;
  status: CustomerOrderStatus;
  totalQuantity: number;
  totalAmount: number;
  createdBy: UserRef;
  lines: OrderLineCounts[];
};

export type CustomerOrderLine = OrderLineCounts & {
  id: string;
  partId: string;
  part: SalePart;
  retailRate: number;
  amount: number;
  freeStock: number;
  /** Where the order's branch keeps the part (its rack location). */
  bin: string | null;
  /** Latest cancellation of the line (legacy CancelDate, CancelBy, CancelRemark). */
  cancelledAt: string | null;
  cancelRemark: string | null;
  cancelledBy: UserRef;
  invoiceLines: {
    quantity: number;
    invoice: { id: string; invoiceNumber: string; issuedDate: string; status: string; counterSale: { id: string } | null };
  }[];
};

export type CustomerOrder = Omit<CustomerOrderListItem, "lines"> & {
  customerRefDate: string | null;
  remarks: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelRemark: string | null;
  createdAt: string;
  lines: CustomerOrderLine[];
};

export type CreateOrderPayload = {
  branchId: string;
  customerId: string;
  customerRefNo?: string;
  customerRefDate?: string;
  validTill?: string;
  remarks?: string;
  pick?: boolean;
  lines: { partId: string; quantity: number }[];
};

export type SaleInvoiceLine = {
  id: string;
  partId: string | null;
  part: SalePart | null;
  description: string;
  quantity: number;
  rate: number;
  amount: number;
  vatPercent: number | null;
  tradeDiscountPercent: number | null;
  handlingPercent: number | null;
  returnedQuantity: number;
  customerOrderLine: { order: { id: string; cpoNumber: string; customerRefNo: string | null } } | null;
};

export type SaleReturn = {
  id: string;
  returnNumber: string;
  returnDate: string;
  reason: string | null;
  grossAmount: number;
  discountAmount: number;
  tradeDiscountAmount: number;
  handlingAmount: number;
  vatAmount: number;
  roundOff: number;
  total: number;
  createdBy: UserRef;
  creditNote: { id: string; number: string; remainingAmount: number } | null;
  lines: { id: string; invoiceLineId: string; quantity: number; rate: number; amount: number; part: SalePart }[];
};

/** Legacy Case Creation for Counter Sale (CaseHeader CC): what one case holds of the bill lines. */
export type SaleCase = {
  id: string;
  caseNumber: string;
  status: "PACKED" | "DISPATCHED" | "RECEIVED" | "CANCELLED";
  packerName: string | null;
  weight: number | null;
  totalQuantity: number;
  lines: { id: string; invoiceLineId: string; quantity: number }[];
};

/** Legacy Packing List Cum Gate Pass for Counter Sale (CaseHeader PC): one per bill, its own gate pass. */
export type SalePackingList = {
  id: string;
  packingNumber: string;
  status: "PACKED" | "DISPATCHED" | "CANCELLED";
  dispatchMode: TransportMode | null;
  gatePassNumber: string | null;
  waybillNumber: string | null;
  courierName: string | null;
  consignmentWeight: number | null;
  courierDate: string | null;
  packingDate: string;
  remarks: string | null;
  createdBy: UserRef;
};

export type CounterSale = {
  id: string;
  branchId: string;
  branch: BranchRef;
  salesExecutive: UserRef;
  transportMode: TransportMode | null;
  transporter: string | null;
  grNumber: string | null;
  grDate: string | null;
  numberOfCases: number | null;
  gatePassNumber: string | null;
  taxForm: SaleTaxForm;
  createdAt: string;
  invoice: {
    id: string;
    invoiceNumber: string;
    issuedDate: string;
    dueDate: string | null;
    customer: SaleCustomer;
    partsTotal: number;
    kiaSpareTotal?: string | null;
    nonKiaSpareTotal?: string | null;
    partsDiscountPercent: number;
    partsDiscountAmount: number;
    tradeDiscountAmount: number;
    handlingAmount: number;
    vatRate: number;
    vatAmount: number;
    roundOff: number;
    total: number;
    outstandingAmount: number;
    status: string;
    notes: string | null;
    cancelledAt: string | null;
    cancelRemark: string | null;
    cancelledBy: UserRef;
    lines: SaleInvoiceLine[];
  };
  returns: SaleReturn[];
  packingList: SalePackingList | null;
  cases: SaleCase[];
};

export type CounterSaleListItem = {
  id: string;
  branch: BranchRef;
  salesExecutive: UserRef;
  createdAt: string;
  invoice: {
    id: string;
    invoiceNumber: string;
    issuedDate: string;
    total: number;
    outstandingAmount: number;
    status: string;
    customer: SaleCustomer;
    _count: { lines: number };
  };
  _count: { returns: number };
};

/** Legacy line trade discount % and handling % on a counter-sale line. */
export type LineCharges = { tradeDiscountPercent?: number; handlingPercent?: number };

export type SalesExecutive = { id: string; firstName: string; lastName: string };

export type CreateCounterSalePayload = {
  branchId: string;
  customerId: string;
  salesExecutiveId?: string;
  cashDiscountPercent?: number;
  cashDiscountAmount?: number;
  transportMode?: TransportMode;
  transporter?: string;
  grNumber?: string;
  grDate?: string;
  numberOfCases?: number;
  notes?: string;
  taxForm?: SaleTaxForm;
  /** Lines from the customer's open CPOs. */
  lines?: ({ orderLineId: string; quantity: number } & LineCharges)[];
  /** Parts billed without a CPO, at the Part Master retail rate. */
  parts?: ({ partId: string; quantity: number } & LineCharges)[];
};

export type CreateReturnPayload = {
  reason?: string;
  lines: { invoiceLineId: string; quantity: number }[];
};

export type PackCounterSalePayload = {
  transportMode?: TransportMode;
  waybillNumber?: string;
  courierName?: string;
  consignmentWeight?: number;
  courierDate?: string;
  packerName?: string;
  remarks?: string;
  /** Left out: everything in one case. */
  cases?: { weight?: number; lines: { invoiceLineId: string; quantity: number }[] }[];
};

export type SaleReturnListItem = Omit<SaleReturn, "lines" | "creditNote"> & {
  branch: BranchRef;
  customer: SaleCustomer;
  counterSale: { id: string; invoice: { invoiceNumber: string } };
  creditNote: { id: string; number: string } | null;
  _count: { lines: number };
};
