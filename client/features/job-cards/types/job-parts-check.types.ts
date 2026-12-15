/** The store's parts check and the advisor's parts queries (GET /service/job-cards/:id/parts-check). */

export type StockAnswer = "IN_STOCK" | "PARTLY_IN_STOCK" | "ORDER_REQUIRED" | "NOT_AVAILABLE";
export type PartChangeReason = "ALTERNATE" | "PART_NUMBER" | "CHEAPER_OPTION";
export type StoreChangeReason = Exclude<PartChangeReason, "CHEAPER_OPTION">;

export interface StockFigures {
  onHand: number;
  reserved: number;
  available: number;
  rack: string | null;
}

export interface PartOption {
  id: string;
  partNumber: string;
  name: string;
  uom: string;
  /** Source of the part: O original, A authorised, L local, U used, R repaired, F free of charge. */
  partFlag: string;
  relation: "ALTERNATE" | "SOURCE" | "SEARCH";
  /** Customer price per unit, two decimals, or null when the store has not set it. */
  retailRate: string | null;
  available: number;
  rack: string | null;
}

export interface PartsCheckItem {
  id: string;
  findingId: string;
  request: string | null;
  finding: string | null;
  kind: "PART" | "OIL";
  sparePartId: string;
  partNumber: string | null;
  /** Source of the part (internal): a source record shares its main part's number. */
  partFlag?: string | null;
  description: string;
  quantity: string;
  uom: string | null;
  retailRate: string | null;
  stock: StockFigures;
  suggested: StockAnswer;
  answer: {
    stockAnswer: StockAnswer;
    available: string | null;
    expectedOn: string | null;
    note: string | null;
    by: string | null;
    at: string | null;
  } | null;
  change: { reason: PartChangeReason | null; partNumber: string | null; partFlag?: string | null; description: string; quantity: string } | null;
  related: PartOption[];
}

export interface JobPartsCheck {
  jobCardId: string;
  jobNumber: string;
  stage: string;
  subStep: "STORE_CHECK" | "PARTS_REVIEW" | null;
  check: {
    sentAt: string;
    sentBy: string | null;
    answeredAt: string | null;
    answeredBy: string | null;
    storeNote: string | null;
    returnedAt: string | null;
    returnedBy: string | null;
    returnedNote: string | null;
    confirmedAt: string | null;
  } | null;
  access: { canAnswer: boolean; canReview: boolean };
  problems: string[];
  summary: string | null;
  /** Today in Lagos, YYYY-MM-DD: the earliest expected arrival date. */
  today: string;
  items: PartsCheckItem[];
}

export interface PartAnswerPayload {
  answer: StockAnswer;
  expectedOn?: string | null;
  note?: string;
  quantity?: number;
  replacement?: { sparePartId: string; reason: StoreChangeReason } | null;
  restoreRequested?: boolean;
}

export interface QueryOption extends PartOption {
  note?: string | null;
  /** Per unit, two decimals: positive is cheaper for the customer. */
  savingPerUnit: string | null;
}

export interface PartsQueryLine {
  id: string;
  sparePartId: string;
  partNumber: string | null;
  partFlag?: string | null;
  description: string;
  quantity: string;
  rate: string;
  available: number;
  noOption: boolean;
  storeNote: string | null;
  appliedPartId: string | null;
  appliedAt: string | null;
  options: QueryOption[];
}

export interface PartsQuery {
  id: string;
  status: "OPEN" | "ANSWERED" | "WITHDRAWN";
  note: string;
  askedBy: string | null;
  askedAt: string;
  answeredBy: string | null;
  answeredAt: string | null;
  answerNote: string | null;
  lines: PartsQueryLine[];
}

export interface JobPartsQueries {
  jobCardId: string;
  estimateId: string | null;
  access: { canAsk: boolean; canAnswer: boolean; canApply: boolean };
  queries: PartsQuery[];
}

export interface AskQueryPayload {
  estimateId: string;
  lineIds: string[];
  note: string;
  requestId: string;
}

export interface AnswerQueryPayload {
  lines: { lineId: string; optionPartIds: string[]; noOption: boolean; note?: string }[];
  note?: string;
  requestId: string;
}
