export type BranchStockItem = {
  id: string;
  branchId: string;
  partId: string;
  quantity: number;
  reservedQuantity: number;
  minimumStock: number;
  rackLocation: string | null;
  binCard?: string | null;
  maximumStock: number | null;
  /** Raw Part Master row as returned by the stock endpoints (price is `unitPrice`). */
  part: Omit<PartMaster, "unitRate"> & { unitPrice: number };
};

export type BranchStockListResponse = {
  stockItems: BranchStockItem[];
};

// ── Part Master (backend contract: /inventory/parts) ─────────────────────────

export type PartStatus = "ACTIVE" | "BLOCKED";
export type PartRole = "MAIN" | "ALTERNATE";

/**
 * A Part Master record. The list endpoint returns the price as `unitPrice`
 * and the detail endpoint as `unitRate`; the API layer normalises both to `unitRate`.
 */

/** Legacy partmast fields from the Part screen (classification and ordering). */
export type LegacyPartFields = {
  vehicleSystem: string | null;
  vehicleGroup: string | null;
  /** Model codes the part fits; empty = all models. */
  applicableModels: string[];
  /** Minimum order quantity. */
  moq: number | null;
  conversionFactor: number;
  /** Supplier base price in foreign currency (legacy basicrate). */
  basicRate: number | null;
  nspDate: string | null;
  nlaDate: string | null;
  blockReserve: boolean;
  includeInTopN: boolean;
  topMover: boolean;
  underAmc: boolean;
};

export type PartMaster = LegacyPartFields & {
  id: string;
  partCode: string;
  partNumber: string;
  name: string;
  uom: string;
  taxCategory: string | null;
  taxForm: string | null;
  minLevel: number | null;
  maxLevel: number | null;
  reorderQty: number | null;
  /** Dealer rate (legacy dlrrate). */
  unitRate: number;
  /** Retail (selling) rate (legacy rtlrate). */
  retailRate: number | null;
  /** Legacy tax status. */
  taxable: boolean;
  /** Legacy part flag = purchase source: O original part, A authorised source, F FOC item, L local, U used, R repaired. */
  partFlag: string;
  /** Legacy part type: S spare part, O oil, A accessory. */
  partType: string;
  /** Legacy pricing category (A, C, E…); its multiplier derives the retail rate. */
  priceCategoryCode: string | null;
  partStatus: PartStatus;
  /** Legacy partmast.WTYAPPLICABLE: only these parts can be claimed under warranty. */
  warrantyApplicable: boolean;
  /** Legacy warrrate: rate charged to the manufacturer on a warranty claim. */
  warrantyRate: number | null;
  role: PartRole;
  mainPartId: string | null;
  /** Source records (local, used, repaired…): the main part this record is a source of. */
  sourceOfPartId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One record of a part family by source: the main part or one of its source records. */
export type PartSourceRecord = {
  id: string;
  partNumber: string;
  name: string;
  partFlag: string;
  sourceLabel: string;
  isMain: boolean;
  partStatus: PartStatus;
  priceCategoryCode: string | null;
  dealerRate: number;
  retailRate: number | null;
  /** Stock at the branch asked for; null when no branch was given. */
  stock: { quantity: number; available: number; rackLocation: string | null } | null;
};

export type PartSources = { mainPartId: string; branchId: string | null; records: PartSourceRecord[] };

// A source record takes its main part's number; its source is its part flag.
export type SourceRecordPayload = {
  source: string;
  dealerRate: number;
  priceCategoryCode?: string | null;
};

/** A Part Master part whose number differs from another only by spaces, hyphens, case or hidden characters. */
export type SimilarPart = { id: string; partNumber: string; name: string; partFlag: string | null };

export type PartMasterPayload = {
  partNumber: string;
  name: string;
  uom: string;
  taxCategory?: string;
  taxForm?: string;
  minLevel?: number;
  maxLevel?: number;
  reorderQty?: number;
  unitRate: number;
  retailRate?: number;
  taxable?: boolean;
  partFlag?: string;
  partType?: string;
  priceCategoryCode?: string | null;
  partStatus?: PartStatus;
  warrantyApplicable?: boolean;
  warrantyRate?: number | null;
  /** The user confirmed a number like an existing part's (spacing, case) is a different part. */
  confirmDifferentPart?: boolean;
} & Partial<LegacyPartFields>;

export type PriceCategory = {
  code: string;
  description: string;
  markupMultiplier: number;
  isActive: boolean;
};

export type UpdatePartMasterPayload = Partial<PartMasterPayload>;

export type PartListParams = {
  search?: string;
  priceCategoryCode?: string;
  partStatus?: PartStatus;
  role?: PartRole;
  mainPartId?: string;
  page?: number;
  limit?: number;
};

export type PartListResponse = {
  items: PartMaster[];
  total: number;
  page: number;
  pageSize: number;
};

export type AlternatePartPayload = {
  partNumber: string;
  name: string;
  confirmDifferentPart?: boolean;
};

export type PartStockItem = {
  id: string;
  branchId: string;
  branch: { id: string; name: string };
  partId: string;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  minimumStock: number;
  maximumStock: number | null;
  rackLocation: string | null;
  binCard: string | null;
};

export type StockLocationPayload = {
  rackLocation?: string | null;
  binCard?: string | null;
  minimumStock?: number;
  maximumStock?: number | null;
};

// ── Part Query (legacy Master > Part Query) ───────────────────────────────────

export type PartQueryRow = {
  branchId: string;
  branchName: string;
  branchCode: string | null;
  partFlag: string;
  taxable: boolean;
  currentStock: number;
  qtyBlocked: number;
  available: number;
  location: string | null;
  binCard: string | null;
  dealerRate: number;
  retailRate: number | null;
  hasStockRecord: boolean;
};

export type PartQueryAlternateRow = PartQueryRow & {
  partId: string;
  partNumber: string;
  description: string;
  partStatus: PartStatus;
};

/** Legacy FullpartList: a Mobis catalogue part, which may not be in Part Master yet. */
export type PartCatalogueItem = {
  partNumber: string;
  name: string;
  partFlag: string;
  partType: string;
  uom: string;
  taxable: boolean;
  priceCategoryCode: string | null;
  dealerRate: number;
  retailRate: number | null;
  updatedAt: string;
};

export type PartCatalogueSummary = { count: number; lastUpdatedAt: string | null };

export type PriceListRow = {
  partNumber: string;
  name: string;
  partFlag?: string;
  priceCategoryCode?: string | null;
  dealerRate: number;
  retailRate?: number | null;
};

/** Part Query answers from Part Master, or from the Mobis catalogue when the part is not there yet. */
export type PartQueryResponse =
  | PartQueryResult
  | { source: "CATALOGUE"; catalogue: PartCatalogueItem; similar?: SimilarPart[] }
  // Not in Part Master as typed, but held in another form ("0K566 12121" for "0K56612121").
  | { source: "SIMILAR"; similar: SimilarPart[] };

export type PartQueryResult = {
  source: "PART_MASTER";
  part: {
    id: string;
    partNumber: string;
    name: string;
    uom: string;
    partFlag: string;
    taxable: boolean;
    dealerRate: number;
    retailRate: number | null;
    partStatus: PartStatus;
    role: PartRole;
    mainPartId: string | null;
    priceCategoryCode: string | null;
  };
  premises: { id: string; name: string; code: string | null }[];
  locations: PartQueryRow[];
  alternates: PartQueryAlternateRow[];
  otherBranches: PartQueryRow[];
  totals: { premisesStock: number; otherBranchesStock: number };
  // Every record carrying this number: the main part and its source records (local, used…), main first.
  sourceRecords?: { partId: string; partNumber: string; partFlag: string; sourceLabel: string; isMain: boolean; partStatus: PartStatus }[];
};
