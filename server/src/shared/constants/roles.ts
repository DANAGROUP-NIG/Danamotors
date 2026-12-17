export const ROLES = {
  SUPER_ADMIN: "SuperAdmin",
  ADMIN: "Admin",
  GENERAL_STORE_MANAGER: "GeneralStoreManager",
  BRANCH_STORE_MANAGER: "StoreOfficer",
  WORKSHOP_MANAGER: "WorkshopManager",
  GENERAL_WORKSHOP_MANAGER: "GeneralWorkshopManager",
  ACCOUNTANT: "Accountant",
  ACCOUNT_OFFICER: "AccountOfficer",
  ACCOUNT_MANAGER: "AccountManager",
  CREDIT_CONTROL: "CreditControl",
  CREDIT_MANAGER: "Credit Manager",
  COO: "COO",
  GENERAL_ACCOUNT_MANAGER: "GeneralAccountManager",
  BILLING_OFFICER: "BillingOfficer",
  BILLING_MANAGER: "BillingManager",
  GENERAL_BILLING_MANAGER: "GeneralBillingManager",
  SERVICE_ADVISOR: "ServiceAdviser",
  TECHNICIAN: "Technician",
  ENGINEER: "Engineer",
  WARRANTY_OFFICER: "WarrantyOfficer",
  CCU_MANAGER: "CCUManager",
  GENERAL_CCU_MANAGER: "GeneralCCUManager",
  CCU_OFFICER: "CCUOfficer",
  SERVICE_MANAGER: "ServiceManager",
  /** Read-only: every module and report, no writes (legacy Auditormast). */
  AUDITOR: "Auditor",
  AUDIT_OFFICER: "AuditOfficer",
  AUDIT_MANAGER: "AuditManager",
  GENERAL_AUDIT_MANAGER: "GeneralAuditManager",
} as const;

export type RoleType = (typeof ROLES)[keyof typeof ROLES];

/**
 * Store staff: the only roles told about minimum-stock (low stock) levels. `BranchStoreManager` is the
 * older branch store role, still assigned to users; `ROLES.BRANCH_STORE_MANAGER` is the StoreOfficer role.
 */
export const STORE_ROLES: string[] = [ROLES.GENERAL_STORE_MANAGER, ROLES.BRANCH_STORE_MANAGER, "BranchStoreManager"];

export const GENERAL_DEPARTMENT_ROLES = new Set<string>([
  ROLES.GENERAL_WORKSHOP_MANAGER,
  ROLES.GENERAL_ACCOUNT_MANAGER,
  ROLES.GENERAL_BILLING_MANAGER,
  ROLES.GENERAL_CCU_MANAGER,
  ROLES.GENERAL_AUDIT_MANAGER,
]);

export const OWN_BRANCH_DEPARTMENT_ROLES = new Set<string>([
  ROLES.WORKSHOP_MANAGER,
  ROLES.ACCOUNT_OFFICER,
  ROLES.ACCOUNT_MANAGER,
  ROLES.CREDIT_CONTROL,
  ROLES.CREDIT_MANAGER,
  ROLES.BILLING_OFFICER,
  ROLES.BILLING_MANAGER,
  ROLES.CCU_MANAGER,
  ROLES.AUDIT_OFFICER,
  ROLES.AUDIT_MANAGER,
]);

export const PERMISSIONS = {
  REQUISITION_READ: "requisition:read",
  REQUISITION_CREATE: "requisition:create",
  REQUISITION_CANCEL: "requisition:cancel",
  REQUISITION_GOODWILL: "requisition:goodwill",
  PDI_READ: "pdi:read",
  PDI_CREATE: "pdi:create",
  PDI_UPDATE: "pdi:update",
  PDI_BILL: "pdi:bill",
  PDI_SETTINGS: "pdi:settings",
  TAX_REGISTER_READ: "report:tax-register",
  BOOKED_VS_AVAILED_READ: "report:booked-vs-availed",
  ESTIMATE_VS_JOB_READ: "report:estimate-vs-job",
  UNBILLED_PARTS_READ: "report:unbilled-parts",
  CORPORATE_BILLS_READ: "report:corporate-bills",
  DELIVERED_MODEL_READ: "report:delivered-model",
  DELIVERED_SERVICE_READ: "report:delivered-service",
  WARRANTY_ATTENDED_READ: "report:warranty-attended",
  WARRANTY_PARTS_READ: "report:warranty-parts",
  VEHICLE_HISTORY_CARD_READ: "report:vehicle-history-card",
  CORPORATE_MANAGE: "corporate:manage",

  DEBIT_NOTE_READ: "debitnote:read",
  DEBIT_NOTE_CREATE: "debitnote:create",
  DEBIT_NOTE_CANCEL: "debitnote:cancel",
  CREDIT_NOTE_READ: "creditnote:read",
  CREDIT_NOTE_CREATE: "creditnote:create",
  CREDIT_NOTE_CANCEL: "creditnote:cancel",
  DEBIT_NOTE_REGISTER_READ: "report:debit-note-register",
  CREDIT_NOTE_REGISTER_READ: "report:credit-note-register",
  // ── Dashboard ───────────────────────────────────────────────────────────────
  DASHBOARD_READ: "dashboard:read",

  // ── Notifications ───────────────────────────────────────────────────────────
  NOTIFICATION_READ: "notification:read",
  NOTIFICATION_UPDATE: "notification:update",

  // ── Global Search ───────────────────────────────────────────────────────────
  SEARCH_READ: "search:read",

  // ── Administration — Users ─────────────────────────────────────────────────
  USER_READ: "user:read",
  USER_CREATE: "user:create",
  USER_UPDATE: "user:update",
  USER_DELETE: "user:delete",

  // ── Administration — Roles ────────────────────────────────────────────────
  ROLE_READ: "role:read",
  ROLE_CREATE: "role:create",
  ROLE_UPDATE: "role:update",
  ROLE_DELETE: "role:delete",
  ROLE_PERMISSION_UPDATE: "role:permission:update",

  // ── Branch Management ─────────────────────────────────────────────────────
  BRANCH_ALL: "branch:all",
  BRANCH_READ: "branch:read",
  BRANCH_CREATE: "branch:create",
  BRANCH_UPDATE: "branch:update",
  BRANCH_DELETE: "branch:delete",

  // ── Customer Management ───────────────────────────────────────────────────
  CUSTOMER_READ: "customer:read",
  CUSTOMER_CREATE: "customer:create",
  CUSTOMER_UPDATE: "customer:update",
  CUSTOMER_DELETE: "customer:delete",
  CUSTOMER_DOCUMENT_CREATE: "customer:document:create",
  CUSTOMER_HISTORY_CREATE: "customer:history:create",
  CUSTOMER_ACCOUNT_MANAGE: "customer:account:manage",

  // ── Vehicle Management ────────────────────────────────────────────────────
  VEHICLE_READ: "vehicle:read",
  VEHICLE_CREATE: "vehicle:create",
  VEHICLE_UPDATE: "vehicle:update",
  VEHICLE_DELETE: "vehicle:delete",
  VEHICLE_IMAGE_CREATE: "vehicle:image:create",
  VEHICLE_OWNERSHIP_CREATE: "vehicle:ownership:create",
  /** Change VIN, registration, engine number, model or sale date (replaces legacy VehicleUpdatePassword). */
  VEHICLE_IDENTITY_UPDATE: "vehicle:identity:update",

  // ── Service — Appointments ────────────────────────────────────────────────
  APPOINTMENT_READ: "appointment:read",
  APPOINTMENT_CREATE: "appointment:create",
  APPOINTMENT_UPDATE: "appointment:update",
  APPOINTMENT_DELETE: "appointment:delete",

  // ── Enquiries — Appointment Inquiries ─────────────────────────────────────
  ENQUIRY_READ: "enquiry:read",
  ENQUIRY_CREATE: "enquiry:create",
  ENQUIRY_UPDATE: "enquiry:update",
  ENQUIRY_DELETE: "enquiry:delete",

  // ── Service — Job Cards ───────────────────────────────────────────────────
  JOBCARD_READ: "jobcard:read",
  JOBCARD_MULTI_VEHICLE_READ: "jobcard:multi-vehicle:read",
  JOBCARD_CREATE: "jobcard:create",
  JOBCARD_UPDATE: "jobcard:update",
  JOBCARD_REMARKS_UPDATE: "jobcard:remarks:update",
  JOBCARD_PICKING_LIST_PRINT: "jobcard:picking-list:print",
  JOBLABOUR_UPDATE: "jobcard:labour:update",
  LABOUR_ITEM_READ: "labour-item:read",
  LABOUR_ITEM_CREATE: "labour-item:create",
  LABOUR_ITEM_UPDATE: "labour-item:update",
  /** Edit model labour rates, one at a time or in bulk (legacy Labour Rate Update Utility). */
  LABOUR_RATE_UPDATE: "labour-rate:update",

  // ── Employee Master ───────────────────────────────────────────────────────
  EMPLOYEE_READ: "employee:read",
  EMPLOYEE_MANAGE: "employee:manage",

  // ── Service — Inspections ─────────────────────────────────────────────────
  INSPECTION_READ: "inspection:read",
  INSPECTION_CREATE: "inspection:create",

  // ── Service — Estimates ───────────────────────────────────────────────────
  ESTIMATE_READ: "estimate:read",
  ESTIMATE_CREATE: "estimate:create",
  ESTIMATE_APPROVE: "estimate:approve",
  ESTIMATE_REVISE: "estimate:revise",
  ESTIMATE_PRINT: "estimate:print",
  ESTIMATE_SIGN: "estimate:sign",

  // ── Services Catalog ──────────────────────────────────────────────────────
  SERVICES_READ: "services:read",
  SERVICES_CREATE: "services:create",
  SERVICES_UPDATE: "services:update",
  SERVICES_DELETE: "services:delete",

  // ── Workshop — Assignments ────────────────────────────────────────────────
  ASSIGNMENT_CREATE: "assignment:create",

  // ── Workshop — Job Progress ───────────────────────────────────────────────
  JOBPROGRESS_UPDATE: "jobprogress:update",

  // ── Workshop — Quality Control ────────────────────────────────────────────
  QCSTATUS_UPDATE: "qcstatus:update",

  // ── Workshop — Read ───────────────────────────────────────────────────────
  WORKSHOP_READ: "workshop:read",

  // ── Inventory — Spare Parts ───────────────────────────────────────────────
  SPAREPART_READ: "sparepart:read",
  SPAREPART_CREATE: "sparepart:create",
  SPAREPART_UPDATE: "sparepart:update",
  SPAREPART_DELETE: "sparepart:delete",
  /** See dealer rates, purchase prices and stock values (legacy "Can View Dealer Rate"). */
  SPAREPART_COST_READ: "sparepart:cost:read",
  /** Approve the shortage/excess on an MIT or STN receipt (legacy "Can Approve Shortage/Excess in MIT/BIT"). */
  STOCK_DISCREPANCY_APPROVE: "stock:discrepancy:approve",
  // Cancel a vendor MRN posted in error (stock reversed, record kept).
  MRN_CANCEL: "stock:mrn:cancel",

  // ── Inventory — Stock ─────────────────────────────────────────────────────
  STOCK_READ: "stock:read",
  STOCK_UPDATE: "stock:update",
  INVENTORY_CROSS_BRANCH: "inventory:cross-branch",

  // ── Inventory — Purchase Requests ─────────────────────────────────────────
  PURCHASEREQUEST_READ: "purchaserequest:read",
  PURCHASEREQUEST_CREATE: "purchaserequest:create",
  PURCHASEREQUEST_UPDATE: "purchaserequest:update",

  // ── Inventory — Part Issuances ────────────────────────────────────────────
  PARTISSUANCE_READ: "partissuance:read",
  PARTISSUANCE_CREATE: "partissuance:create",

  // ── Inventory — Part Returns ──────────────────────────────────────────────
  PARTRETURN_READ: "partreturn:read",
  PARTRETURN_CREATE: "partreturn:create",

  // ── Inventory — Transfers ─────────────────────────────────────────────────
  TRANSFER_READ: "transfer:read",
  TRANSFER_CREATE: "transfer:create",
  TRANSFER_UPDATE: "transfer:update",
  TRANSFER_APPROVE: "transfer:approve",
  TRANSFER_REJECT: "transfer:reject",
  TRANSFER_CANCEL: "transfer:cancel",
  TRANSFER_DISPATCH: "transfer:dispatch",
  TRANSFER_RECEIVE: "transfer:receive",

  // ── Finance — Invoices ────────────────────────────────────────────────────
  INVOICE_READ: "invoice:read",
  INVOICE_CREATE: "invoice:create",
  INVOICE_UPDATE: "invoice:update",
  INVOICE_DELETE: "invoice:delete",
  JOB_BILL_CREATE: "invoice:job-bill:create",
  INVOICE_CANCEL: "invoice:cancel",

  // ── Part sale (CPD customer purchase orders, counter sales, returns) ────────
  PART_SALE_READ: "partsale:read",
  PART_SALE_ORDER: "partsale:order",
  PART_SALE_BILL: "partsale:bill",
  PART_SALE_RETURN: "partsale:return",

  // ── Dispatch challans (unbilled issues of fuel and consumables to cost centres) ──
  CHALLAN_READ: "challan:read",
  CHALLAN_ISSUE: "challan:issue",
  CHALLAN_RETURN: "challan:return",

  // ── Physical stock taking ─────────────────────────────────────────────────
  STOCK_TAKE_READ: "stocktake:read",
  STOCK_TAKE_MANAGE: "stocktake:manage",
  STOCK_TAKE_CONFIRM: "stocktake:confirm",

  // ── Stock audit (report only; kept apart so a branch store cannot audit itself) ──
  STOCK_AUDIT_READ: "stockaudit:read",
  STOCK_AUDIT_MANAGE: "stockaudit:manage",
  // Register store PCs as handheld stations and issue their keys.
  HANDHELD_STATIONS: "handheld:stations",
  LABELS_PRINT: "labels:print",

  // ── Finance — Payments ────────────────────────────────────────────────────
  PAYMENT_READ: "payment:read",
  PAYMENT_CREATE: "payment:create",

  // ── Finance — Receipts ────────────────────────────────────────────────────
  RECEIPT_READ: "receipt:read",
  RECEIPT_CREATE: "receipt:create",
  RECEIPT_UPDATE: "receipt:update",
  RECEIPT_CANCEL: "receipt:cancel",
  OUTSTANDING_RECALCULATE: "outstanding:recalculate",
  OUTSTANDING_LETTER: "letter:outstanding",
  PARTY_LEDGER_READ: "report:party-ledger",
  PARTY_OUTSTANDING_READ: "report:party-outstanding",
  PARTY_OUTSTANDING_AGE_READ: "report:party-outstanding-age",
  PARTY_OUTSTANDING_BILL_READ: "report:party-outstanding-bill",
  RECEIPT_ADJUST: "receipt:adjust",
  RECEIPT_ADJUST_REVERSE: "receipt:adjust:reverse",
  PARTY_OPENING_CREATE: "party:opening:create",

  // ── Finance — Mobis pricing (conversion rate, dealer factor, price bulletins) ──
  MOBIS_PRICING_MANAGE: "mobispricing:manage",

  // ── Finance — Banks (legacy Bank Master: receiving banks on receipts) ──────
  BANK_MANAGE: "bank:manage",

  // ── Finance — Reports ─────────────────────────────────────────────────────
  FINANCE_REPORT_READ: "financereport:read",
  RECEIPT_REGISTER_READ: "report:receipt-register",

  // ── Tally ─────────────────────────────────────────────────────────────────
  TALLY_POST: "tally:post",
  TALLY_IMPORT: "tally:import",
  CUSTOMER_TALLY_MAPPING: "customer:tally-mapping",

  // ── Credit ────────────────────────────────────────────────────────────────
  CREDIT_CONTROL_REQUEST_RAISE: "creditcontrol:request:raise",
  CREDIT_CONTROL_REQUEST_APPROVE: "creditcontrol:request:approve",
  CREDIT_CONTROL_VIEW: "creditcontrol:view",
  CREDIT_CONTROL_EXPORT: "creditcontrol:export",
  CREDIT_CONTROL_ONBOARD: "creditcontrol:onboard",
  CREDIT_CONTROL_RECOMMEND: "creditcontrol:request:recommend",
  CREDIT_CONTROL_CHECK_DECIDE: "creditcontrol:check:decide",
  CREDIT_APPLICATION_CREATE: "credit:application:create",
  CREDIT_ADJUST: "credit:adjust",

  // ── Audit ─────────────────────────────────────────────────────────────────
  AUDIT_READ: "audit:read",

  // ── Books closed (period lock; legacy Year End freeze). SuperAdmin only. ──
  BOOKS_CLOSE: "books:close",

  // ── Mobis catalogue (Settings → Mobis Catalogue): bulk upload of the Mobis price list. Admin and SuperAdmin only. ──
  PART_CATALOGUE_MANAGE: "partcatalogue:manage",

  // ── Service — Job card lines (parts/labour and who pays) ──────────────────
  JOBCARD_LINE_UPDATE: "jobcard:line:update",

  // ── Warranty ──────────────────────────────────────────────────────────────
  WARRANTY_READ: "warranty:read",
  // Edit cases and their lines, vehicle warranty start date, goodwill charges.
  WARRANTY_UPDATE: "warranty:update",
  // Open cases and move them through the manufacturer claim workflow.
  WARRANTY_CLAIM: "warranty:claim",
  // Model warranty policies, claim codes, extended warranty and goodwill overrides.
  WARRANTY_SETTINGS: "warranty:settings",

  // ── Campaigns (recall / field fix / service campaign) ─────────────────────
  CAMPAIGN_READ: "campaign:read",
  // View campaigns, download their manuals and the affected VIN list (no customer contacts).
  // Granted to every role.
  CAMPAIGN_MANUAL_READ: "campaign:manual:read",
  CAMPAIGN_CREATE: "campaign:create",
  CAMPAIGN_UPDATE: "campaign:update",
  CAMPAIGN_VEHICLE_UPDATE: "campaign:vehicle:update",

  // ── Reports — FPC bulletins and report settings ───────────────────────────
  // TODO(confirm): #98 grants report:fpc-vehicles to Receptionist and ReceptionManager, which
  // are not roles here; ServiceAdviser, ServiceManager, CCUManager and CCUOfficer get it instead.
  FPC_VEHICLES_READ: "report:fpc-vehicles",
  FPC_ANALYSIS_READ: "report:fpc-analysis",
  // Report settings such as the FPC letter template.
  REPORT_SETTINGS: "report:settings",

  // ── Reports — Service MIS (#97) ───────────────────────────────────────────
  MIS_MONTHLY_READ: "report:mis-monthly",
  BUSINESS_PRODUCT_MIX_READ: "report:business-product-mix",
  JOB_ANALYSIS_READ: "report:job-analysis",
  GROUP_PRODUCTIVITY_READ: "report:group-productivity",
  ENGINEER_PERFORMANCE_READ: "report:engineer-performance",
  ENGINEER_PART_CONSUMPTION_READ: "report:engineer-part-consumption",
  REQUISITION_RETURN_REGISTER_READ: "report:requisition-return-register",
  MAJOR_PROBLEMS_READ: "report:major-problems",
  NEW_CUSTOMERS_READ: "report:new-customers",
  REGULAR_CUSTOMERS_READ: "report:regular-customers",
  BIRTHDAY_ANNIVERSARY_READ: "report:birthday-anniversary",
  VEHICLE_RESALE_READ: "report:vehicle-resale",
  SKIPPED_FREE_SERVICE_READ: "report:skipped-free-service",
  VEHICLE_LIST_READ: "report:vehicle-list",
  MANAGEMENT_INFORMATION_READ: "report:management-information",

  // ── Repeat jobs (legacy Service → Repeat Job) ─────────────────────────────
  REPEAT_JOB_READ: "repeatjob:read",
  REPEAT_JOB_REVIEW: "repeatjob:review",
  REPEAT_LIST_READ: "report:repeat-list",
  REPEAT_ANALYSIS_READ: "report:repeat-analysis",
  REPEAT_SUMMARY_READ: "report:repeat-summary",

  // ── CSC: service due reminders and follow-up (legacy Service → CSC) ──────
  CSC_MASTER_READ: "csc:master:read",
  CSI_MASTER_READ: "csi:master:read",
  CSI_MASTER_UPDATE: "csi:master:update",
  CSI_CARD_GENERATE: "csi:card:generate",
  CSI_RESPONSE_READ: "csi:response:read",
  CSI_RESPONSE_UPDATE: "csi:response:update",
  CSI_REPORT: "report:csi",
  CSI_ATTRIBUTE_REPORT: "report:csi-attribute",
  CSI_CHECKLIST_REPORT: "report:csi-checklist",
  CSC_MASTER_UPDATE: "csc:master:update",
  CSC_CASE_READ: "csc:case:read",
  CSC_CASE_GENERATE: "csc:case:generate",
  CSC_FOLLOWUP_UPDATE: "csc:followup:update",
  CSC_FOLLOWUP_REPORT_READ: "report:csc-followup",
  CSC_NOT_VISITED_REPORT_READ: "report:csc-not-visited",
  CSC_NO_SHOW_REPORT_READ: "report:csc-no-show",

  // ── Late deliveries: promised date / time discrepancy (legacy Service menu) ──
  LATE_REASON_UPDATE: "jobcard:late-reason:update",
  PROMISE_DATE_DISCREPANCY_READ: "report:promise-date-discrepancy",
  PROMISE_TIME_DISCREPANCY_READ: "report:promise-time-discrepancy",
  PROMISE_DATE_ANALYSIS_READ: "report:promise-date-analysis",
  PROMISE_TIME_ANALYSIS_READ: "report:promise-time-analysis",
  DELAYED_DELIVERIES_READ: "report:delayed-deliveries",

  // ── PSF: post-service follow-up (legacy Service → Follow-up) ──────────────
  PSF_READ: "psf:read",
  PSF_UPDATE: "psf:update",
  PSF_LETTER: "psf:letter",
  PSF_ANALYSIS_READ: "report:psf-analysis",
  PSF_ANALYSIS_MODEL_READ: "report:psf-analysis-model",
  PSF_DISSATISFIED_READ: "report:psf-dissatisfied",
  PSF_CLOSED_READ: "report:psf-closed",
  PSF_HISTORY_READ: "report:psf-history",
} as const;

export type PermissionType = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/** Customer and vehicle MIS lists for the front office. */
const MIS_FRONT_OFFICE_REPORTS: PermissionType[] = [
  PERMISSIONS.NEW_CUSTOMERS_READ,
  PERMISSIONS.REGULAR_CUSTOMERS_READ,
  PERMISSIONS.BIRTHDAY_ANNIVERSARY_READ,
  PERMISSIONS.SKIPPED_FREE_SERVICE_READ,
  PERMISSIONS.VEHICLE_LIST_READ,
  PERMISSIONS.VEHICLE_RESALE_READ,
];

/** MIS reports that read part issues and returns, for the stores. */
const MIS_STORE_REPORTS: PermissionType[] = [
  PERMISSIONS.REQUISITION_RETURN_REGISTER_READ,
  PERMISSIONS.ENGINEER_PART_CONSUMPTION_READ,
];

/** Every MIS report except the management information report. */
const MIS_WORKSHOP_REPORTS: PermissionType[] = [
  PERMISSIONS.MIS_MONTHLY_READ,
  PERMISSIONS.BUSINESS_PRODUCT_MIX_READ,
  PERMISSIONS.JOB_ANALYSIS_READ,
  PERMISSIONS.GROUP_PRODUCTIVITY_READ,
  PERMISSIONS.ENGINEER_PERFORMANCE_READ,
  PERMISSIONS.MAJOR_PROBLEMS_READ,
  ...MIS_STORE_REPORTS,
  ...MIS_FRONT_OFFICE_REPORTS,
];

/** The Auditor role: every read permission and every report, never a write (report settings are a write). */
export const AUDITOR_PERMISSIONS: PermissionType[] = Object.values(
  PERMISSIONS,
).filter(
  (name) =>
    (name.endsWith(":read") || name.startsWith("report:")) &&
    name !== PERMISSIONS.REPORT_SETTINGS,
);

// Repeat jobs: everyone who follows the workshop's quality sees them; the workshop manager reviews them.
const REPEAT_JOB_READ_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.REPEAT_JOB_READ,
  PERMISSIONS.REPEAT_LIST_READ,
  PERMISSIONS.REPEAT_ANALYSIS_READ,
  PERMISSIONS.REPEAT_SUMMARY_READ,
];
const REPEAT_JOB_PERMISSIONS: PermissionType[] = [
  ...REPEAT_JOB_READ_PERMISSIONS,
  PERMISSIONS.REPEAT_JOB_REVIEW,
];

// CSC: the CCU makes the calls; the service manager owns the master. TODO(confirm) grants with the business.
const CSC_REPORT_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.CSC_FOLLOWUP_REPORT_READ,
  PERMISSIONS.CSC_NOT_VISITED_REPORT_READ,
  PERMISSIONS.CSC_NO_SHOW_REPORT_READ,
];
const CSC_CALLER_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.CSC_MASTER_READ,
  PERMISSIONS.CSC_CASE_READ,
  PERMISSIONS.CSC_FOLLOWUP_UPDATE,
];
const CSC_SUPERVISOR_PERMISSIONS: PermissionType[] = [
  ...CSC_CALLER_PERMISSIONS,
  PERMISSIONS.CSC_CASE_GENERATE,
  ...CSC_REPORT_PERMISSIONS,
];
const CSC_PERMISSIONS: PermissionType[] = [
  ...CSC_SUPERVISOR_PERMISSIONS,
  PERMISSIONS.CSC_MASTER_UPDATE,
];

// CSI is branch-scoped; these grants never add cross-branch access.
const CSI_REPORT_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.CSI_REPORT,
  PERMISSIONS.CSI_ATTRIBUTE_REPORT,
  PERMISSIONS.CSI_CHECKLIST_REPORT,
];
const CSI_READ_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.CSI_MASTER_READ,
  PERMISSIONS.CSI_RESPONSE_READ,
  ...CSI_REPORT_PERMISSIONS,
];
const CSI_OPERATOR_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.CSI_CARD_GENERATE,
  PERMISSIONS.CSI_RESPONSE_READ,
  PERMISSIONS.CSI_RESPONSE_UPDATE,
];
const CSI_PERMISSIONS: PermissionType[] = [
  ...CSI_READ_PERMISSIONS,
  PERMISSIONS.CSI_MASTER_UPDATE,
  PERMISSIONS.CSI_CARD_GENERATE,
  PERMISSIONS.CSI_RESPONSE_UPDATE,
];

// Late deliveries: the service and workshop managers correct reasons and run the reports.
// TODO(confirm): issue names ServiceManager and WorkshopManager; Admin added as for the other workshop reports.
const LATE_DELIVERY_REPORT_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.PROMISE_DATE_DISCREPANCY_READ,
  PERMISSIONS.PROMISE_TIME_DISCREPANCY_READ,
  PERMISSIONS.PROMISE_DATE_ANALYSIS_READ,
  PERMISSIONS.PROMISE_TIME_ANALYSIS_READ,
  PERMISSIONS.DELAYED_DELIVERIES_READ,
];
const LATE_DELIVERY_PERMISSIONS: PermissionType[] = [
  ...LATE_DELIVERY_REPORT_PERMISSIONS,
  PERMISSIONS.LATE_REASON_UPDATE,
];

// PSF: the CCU makes the calls; the service manager owns the module; the workshop manager reads and reports.
// TODO(confirm) grants with the business (#111 open question 2).
const PSF_REPORT_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.PSF_ANALYSIS_READ,
  PERMISSIONS.PSF_ANALYSIS_MODEL_READ,
  PERMISSIONS.PSF_DISSATISFIED_READ,
  PERMISSIONS.PSF_CLOSED_READ,
  PERMISSIONS.PSF_HISTORY_READ,
];
const PSF_READ_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.PSF_READ,
  ...PSF_REPORT_PERMISSIONS,
];
const PSF_CALLER_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.PSF_READ,
  PERMISSIONS.PSF_UPDATE,
  PERMISSIONS.PSF_LETTER,
  PERMISSIONS.PSF_DISSATISFIED_READ,
  PERMISSIONS.PSF_HISTORY_READ,
];
const PSF_PERMISSIONS: PermissionType[] = [
  ...PSF_READ_PERMISSIONS,
  PERMISSIONS.PSF_UPDATE,
  PERMISSIONS.PSF_LETTER,
];

// PDI: advisers and the workshop open and work PDI jobs; the billing officer bills them.
const PDI_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.PDI_READ,
  PERMISSIONS.PDI_CREATE,
  PERMISSIONS.PDI_UPDATE,
  PERMISSIONS.PDI_BILL,
  PERMISSIONS.PDI_SETTINGS,
];
const PDI_WORKSHOP_PERMISSIONS: PermissionType[] = [
  PERMISSIONS.PDI_READ,
  PERMISSIONS.PDI_CREATE,
  PERMISSIONS.PDI_UPDATE,
];

// Mapping roles to their default initial permissions for seeding
const existingRolePermissions = {
  [ROLES.ENGINEER]: [
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.JOBCARD_UPDATE,
    PERMISSIONS.WORKSHOP_READ,
    PERMISSIONS.PDI_READ,
    PERMISSIONS.PDI_UPDATE,
  ],
  // Full access
  [ROLES.SUPER_ADMIN]: Object.values(PERMISSIONS),

  [ROLES.AUDITOR]: AUDITOR_PERMISSIONS,

  // Branch/user/system admin
  [ROLES.ADMIN]: [
    PERMISSIONS.CREDIT_CONTROL_VIEW,
    ...CSI_PERMISSIONS,
    PERMISSIONS.PART_CATALOGUE_MANAGE,
    PERMISSIONS.SPAREPART_COST_READ,
    PERMISSIONS.STOCK_DISCREPANCY_APPROVE,
    PERMISSIONS.MRN_CANCEL,
    ...MIS_WORKSHOP_REPORTS,
    PERMISSIONS.MANAGEMENT_INFORMATION_READ,
    PERMISSIONS.JOBCARD_PICKING_LIST_PRINT,
    PERMISSIONS.JOBCARD_REMARKS_UPDATE,
    PERMISSIONS.REQUISITION_READ,
    PERMISSIONS.REQUISITION_CREATE,
    PERMISSIONS.REQUISITION_CANCEL,
    PERMISSIONS.REQUISITION_GOODWILL,
    ...PDI_PERMISSIONS,
    ...REPEAT_JOB_PERMISSIONS,
    ...LATE_DELIVERY_PERMISSIONS,
    ...CSC_PERMISSIONS,
    ...PSF_PERMISSIONS,
    PERMISSIONS.TAX_REGISTER_READ,
    PERMISSIONS.BOOKED_VS_AVAILED_READ,
    PERMISSIONS.ESTIMATE_VS_JOB_READ,
    PERMISSIONS.UNBILLED_PARTS_READ,
    PERMISSIONS.CORPORATE_BILLS_READ,
    PERMISSIONS.DELIVERED_MODEL_READ,
    PERMISSIONS.DELIVERED_SERVICE_READ,
    PERMISSIONS.WARRANTY_ATTENDED_READ,
    PERMISSIONS.WARRANTY_PARTS_READ,
    PERMISSIONS.VEHICLE_HISTORY_CARD_READ,
    PERMISSIONS.CORPORATE_MANAGE,
    PERMISSIONS.EMPLOYEE_READ,
    PERMISSIONS.EMPLOYEE_MANAGE,
    PERMISSIONS.OUTSTANDING_RECALCULATE,
    PERMISSIONS.OUTSTANDING_LETTER,
    PERMISSIONS.PARTY_LEDGER_READ,
    PERMISSIONS.PARTY_OUTSTANDING_READ,
    PERMISSIONS.PARTY_OUTSTANDING_AGE_READ,
    PERMISSIONS.PARTY_OUTSTANDING_BILL_READ,
    PERMISSIONS.RECEIPT_ADJUST,
    PERMISSIONS.RECEIPT_ADJUST_REVERSE,
    PERMISSIONS.PARTY_OPENING_CREATE,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.USER_READ,
    PERMISSIONS.USER_CREATE,
    PERMISSIONS.USER_UPDATE,
    PERMISSIONS.ROLE_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.CUSTOMER_CREATE,
    PERMISSIONS.CUSTOMER_UPDATE,
    PERMISSIONS.CUSTOMER_DOCUMENT_CREATE,
    PERMISSIONS.CUSTOMER_HISTORY_CREATE,
    PERMISSIONS.CUSTOMER_ACCOUNT_MANAGE,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.VEHICLE_CREATE,
    PERMISSIONS.VEHICLE_UPDATE,
    PERMISSIONS.VEHICLE_IDENTITY_UPDATE,
    PERMISSIONS.VEHICLE_IMAGE_CREATE,
    PERMISSIONS.VEHICLE_OWNERSHIP_CREATE,
    PERMISSIONS.APPOINTMENT_READ,
    PERMISSIONS.APPOINTMENT_CREATE,
    PERMISSIONS.APPOINTMENT_UPDATE,
    PERMISSIONS.ENQUIRY_READ,
    PERMISSIONS.ENQUIRY_CREATE,
    PERMISSIONS.ENQUIRY_UPDATE,
    PERMISSIONS.ENQUIRY_DELETE,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.JOBCARD_CREATE,
    PERMISSIONS.JOBCARD_UPDATE,
    PERMISSIONS.JOBLABOUR_UPDATE,
    PERMISSIONS.LABOUR_ITEM_READ,
    PERMISSIONS.LABOUR_ITEM_CREATE,
    PERMISSIONS.LABOUR_ITEM_UPDATE,
    PERMISSIONS.LABOUR_RATE_UPDATE,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.INSPECTION_CREATE,
    PERMISSIONS.ESTIMATE_READ,
    PERMISSIONS.ESTIMATE_CREATE,
    PERMISSIONS.ESTIMATE_APPROVE,
    PERMISSIONS.WORKSHOP_READ,
    PERMISSIONS.ASSIGNMENT_CREATE,
    PERMISSIONS.JOBPROGRESS_UPDATE,
    PERMISSIONS.QCSTATUS_UPDATE,
    PERMISSIONS.SPAREPART_READ,
    PERMISSIONS.SPAREPART_CREATE,
    PERMISSIONS.SPAREPART_UPDATE,
    PERMISSIONS.STOCK_READ,
    PERMISSIONS.STOCK_UPDATE,
    PERMISSIONS.LABELS_PRINT,
    PERMISSIONS.PURCHASEREQUEST_READ,
    PERMISSIONS.PURCHASEREQUEST_CREATE,
    PERMISSIONS.PURCHASEREQUEST_UPDATE,
    PERMISSIONS.PARTISSUANCE_READ,
    PERMISSIONS.PARTISSUANCE_CREATE,
    PERMISSIONS.PARTRETURN_READ,
    PERMISSIONS.PARTRETURN_CREATE,
    PERMISSIONS.TRANSFER_READ,
    PERMISSIONS.TRANSFER_CREATE,
    PERMISSIONS.TRANSFER_UPDATE,
    PERMISSIONS.TRANSFER_APPROVE,
    PERMISSIONS.TRANSFER_REJECT,
    PERMISSIONS.TRANSFER_CANCEL,
    PERMISSIONS.TRANSFER_DISPATCH,
    PERMISSIONS.TRANSFER_RECEIVE,
    PERMISSIONS.PART_SALE_READ,
    PERMISSIONS.PART_SALE_ORDER,
    PERMISSIONS.PART_SALE_BILL,
    PERMISSIONS.PART_SALE_RETURN,
    PERMISSIONS.CHALLAN_READ,
    PERMISSIONS.CHALLAN_ISSUE,
    PERMISSIONS.CHALLAN_RETURN,
    PERMISSIONS.STOCK_TAKE_READ,
    PERMISSIONS.STOCK_TAKE_MANAGE,
    PERMISSIONS.STOCK_TAKE_CONFIRM,
    PERMISSIONS.STOCK_AUDIT_READ,
    PERMISSIONS.STOCK_AUDIT_MANAGE,
    PERMISSIONS.HANDHELD_STATIONS,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.PAYMENT_READ,
    PERMISSIONS.INVOICE_CREATE,
    PERMISSIONS.INVOICE_UPDATE,
    PERMISSIONS.PAYMENT_CREATE,
    PERMISSIONS.RECEIPT_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.SERVICES_CREATE,
    PERMISSIONS.SERVICES_UPDATE,
    PERMISSIONS.AUDIT_READ,
    PERMISSIONS.JOBCARD_LINE_UPDATE,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.WARRANTY_UPDATE,
    PERMISSIONS.WARRANTY_CLAIM,
    PERMISSIONS.WARRANTY_SETTINGS,
    PERMISSIONS.CAMPAIGN_READ,
    PERMISSIONS.CAMPAIGN_CREATE,
    PERMISSIONS.CAMPAIGN_UPDATE,
    PERMISSIONS.CAMPAIGN_VEHICLE_UPDATE,
    PERMISSIONS.DEBIT_NOTE_READ,
    PERMISSIONS.DEBIT_NOTE_CREATE,
    PERMISSIONS.DEBIT_NOTE_CANCEL,
    PERMISSIONS.CREDIT_NOTE_READ,
    PERMISSIONS.CREDIT_NOTE_CREATE,
    PERMISSIONS.CREDIT_NOTE_CANCEL,
    PERMISSIONS.DEBIT_NOTE_REGISTER_READ,
    PERMISSIONS.CREDIT_NOTE_REGISTER_READ,
    PERMISSIONS.ESTIMATE_REVISE,
    PERMISSIONS.ESTIMATE_PRINT,
    PERMISSIONS.ESTIMATE_SIGN,
    PERMISSIONS.FPC_VEHICLES_READ,
    PERMISSIONS.FPC_ANALYSIS_READ,
    PERMISSIONS.REPORT_SETTINGS,
  ],

  // Cross-branch inventory manager: manages stock across ALL branches
  [ROLES.GENERAL_STORE_MANAGER]: [
    PERMISSIONS.SPAREPART_COST_READ,
    PERMISSIONS.STOCK_DISCREPANCY_APPROVE,
    PERMISSIONS.MRN_CANCEL,
    ...MIS_STORE_REPORTS,
    PERMISSIONS.JOBCARD_PICKING_LIST_PRINT,
    PERMISSIONS.REQUISITION_READ,
    PERMISSIONS.REQUISITION_CREATE,
    PERMISSIONS.REQUISITION_CANCEL,
    PERMISSIONS.BRANCH_ALL,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.SPAREPART_READ,
    PERMISSIONS.SPAREPART_CREATE,
    PERMISSIONS.SPAREPART_UPDATE,
    PERMISSIONS.SPAREPART_DELETE,
    PERMISSIONS.STOCK_READ,
    PERMISSIONS.STOCK_UPDATE,
    PERMISSIONS.LABELS_PRINT,
    PERMISSIONS.INVENTORY_CROSS_BRANCH,
    PERMISSIONS.PURCHASEREQUEST_READ,
    PERMISSIONS.PURCHASEREQUEST_CREATE,
    PERMISSIONS.PURCHASEREQUEST_UPDATE,
    PERMISSIONS.PARTISSUANCE_READ,
    PERMISSIONS.PARTISSUANCE_CREATE,
    PERMISSIONS.PARTRETURN_READ,
    PERMISSIONS.PARTRETURN_CREATE,
    PERMISSIONS.TRANSFER_READ,
    PERMISSIONS.TRANSFER_CREATE,
    PERMISSIONS.TRANSFER_UPDATE,
    PERMISSIONS.TRANSFER_APPROVE,
    PERMISSIONS.TRANSFER_REJECT,
    PERMISSIONS.TRANSFER_CANCEL,
    PERMISSIONS.TRANSFER_DISPATCH,
    PERMISSIONS.TRANSFER_RECEIVE,
    PERMISSIONS.PART_SALE_READ,
    PERMISSIONS.PART_SALE_ORDER,
    PERMISSIONS.PART_SALE_BILL,
    PERMISSIONS.PART_SALE_RETURN,
    PERMISSIONS.CHALLAN_READ,
    PERMISSIONS.CHALLAN_ISSUE,
    PERMISSIONS.CHALLAN_RETURN,
    PERMISSIONS.STOCK_TAKE_READ,
    PERMISSIONS.STOCK_TAKE_MANAGE,
    PERMISSIONS.STOCK_TAKE_CONFIRM,
    PERMISSIONS.STOCK_AUDIT_READ,
    PERMISSIONS.STOCK_AUDIT_MANAGE,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.CUSTOMER_READ,
  ],

  // Branch-scoped inventory manager: manages stock for their assigned branch only
  [ROLES.BRANCH_STORE_MANAGER]: [
    PERMISSIONS.SPAREPART_COST_READ,
    ...MIS_STORE_REPORTS,
    PERMISSIONS.JOBCARD_PICKING_LIST_PRINT,
    PERMISSIONS.REQUISITION_READ,
    PERMISSIONS.REQUISITION_CREATE,
    PERMISSIONS.REQUISITION_CANCEL,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.SPAREPART_READ,
    PERMISSIONS.SPAREPART_CREATE,
    PERMISSIONS.SPAREPART_UPDATE,
    PERMISSIONS.STOCK_READ,
    PERMISSIONS.STOCK_UPDATE,
    PERMISSIONS.LABELS_PRINT,
    PERMISSIONS.PURCHASEREQUEST_READ,
    PERMISSIONS.PURCHASEREQUEST_CREATE,
    PERMISSIONS.PARTISSUANCE_READ,
    PERMISSIONS.PARTISSUANCE_CREATE,
    PERMISSIONS.PARTRETURN_READ,
    PERMISSIONS.PARTRETURN_CREATE,
    PERMISSIONS.TRANSFER_READ,
    PERMISSIONS.TRANSFER_CREATE,
    PERMISSIONS.TRANSFER_RECEIVE,
    PERMISSIONS.PART_SALE_READ,
    PERMISSIONS.PART_SALE_ORDER,
    PERMISSIONS.PART_SALE_BILL,
    PERMISSIONS.PART_SALE_RETURN,
    PERMISSIONS.CHALLAN_READ,
    PERMISSIONS.CHALLAN_ISSUE,
    PERMISSIONS.CHALLAN_RETURN,
    PERMISSIONS.STOCK_TAKE_READ,
    PERMISSIONS.STOCK_TAKE_MANAGE,
    PERMISSIONS.STOCK_AUDIT_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.CUSTOMER_READ,
  ],

  // Oversees workshop floor: job cards, technician assignments, QC, inventory
  //TODo: verify this role permissions
  [ROLES.WORKSHOP_MANAGER]: [
    ...CSI_READ_PERMISSIONS,
    ...PSF_READ_PERMISSIONS,
    ...PDI_WORKSHOP_PERMISSIONS,
    ...REPEAT_JOB_PERMISSIONS,
    ...LATE_DELIVERY_PERMISSIONS,
    ...MIS_WORKSHOP_REPORTS,
    PERMISSIONS.JOBCARD_PICKING_LIST_PRINT,
    PERMISSIONS.JOBCARD_REMARKS_UPDATE,
    PERMISSIONS.REQUISITION_READ,
    PERMISSIONS.TAX_REGISTER_READ,
    PERMISSIONS.BOOKED_VS_AVAILED_READ,
    PERMISSIONS.ESTIMATE_VS_JOB_READ,
    PERMISSIONS.UNBILLED_PARTS_READ,
    PERMISSIONS.CORPORATE_BILLS_READ,
    PERMISSIONS.DELIVERED_MODEL_READ,
    PERMISSIONS.DELIVERED_SERVICE_READ,
    PERMISSIONS.WARRANTY_ATTENDED_READ,
    PERMISSIONS.WARRANTY_PARTS_READ,
    PERMISSIONS.VEHICLE_HISTORY_CARD_READ,
    PERMISSIONS.CORPORATE_MANAGE,

    PERMISSIONS.EMPLOYEE_READ,
    PERMISSIONS.EMPLOYEE_MANAGE,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.JOBCARD_MULTI_VEHICLE_READ,
    PERMISSIONS.JOBCARD_CREATE,
    PERMISSIONS.JOBCARD_UPDATE,
    PERMISSIONS.ESTIMATE_CREATE,
    PERMISSIONS.ESTIMATE_READ,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.VEHICLE_CREATE,
    PERMISSIONS.VEHICLE_UPDATE,
    PERMISSIONS.VEHICLE_DELETE,
    PERMISSIONS.VEHICLE_IMAGE_CREATE,
    PERMISSIONS.VEHICLE_OWNERSHIP_CREATE,
    // PERMISSIONS.APPOINTMENT_READ,
    // PERMISSIONS.APPOINTMENT_CREATE,
    // PERMISSIONS.APPOINTMENT_UPDATE,
    // PERMISSIONS.APPOINTMENT_DELETE,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.INSPECTION_CREATE,
    PERMISSIONS.WORKSHOP_READ,
    PERMISSIONS.ASSIGNMENT_CREATE,
    PERMISSIONS.JOBPROGRESS_UPDATE,
    PERMISSIONS.QCSTATUS_UPDATE,
    PERMISSIONS.SPAREPART_READ,
    PERMISSIONS.STOCK_READ,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.VEHICLE_UPDATE,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.PAYMENT_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.SERVICES_CREATE,
    PERMISSIONS.SERVICES_UPDATE,
    PERMISSIONS.SERVICES_DELETE,
    PERMISSIONS.JOBLABOUR_UPDATE,
    PERMISSIONS.LABOUR_ITEM_READ,
    PERMISSIONS.LABOUR_ITEM_CREATE,
    PERMISSIONS.LABOUR_ITEM_UPDATE,
    PERMISSIONS.JOBCARD_LINE_UPDATE,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.CAMPAIGN_READ,
    PERMISSIONS.ESTIMATE_PRINT,
    PERMISSIONS.FPC_VEHICLES_READ,
    PERMISSIONS.FPC_ANALYSIS_READ,
    PERMISSIONS.REPORT_SETTINGS,
  ],

  // Oversees accounting: finance, invoices, payments, receipts
  [ROLES.ACCOUNTANT]: [
    PERMISSIONS.SPAREPART_COST_READ,
    PERMISSIONS.MOBIS_PRICING_MANAGE,
    PERMISSIONS.BANK_MANAGE,
    PERMISSIONS.TAX_REGISTER_READ,
    PERMISSIONS.UNBILLED_PARTS_READ,
    PERMISSIONS.CORPORATE_BILLS_READ,

    PERMISSIONS.OUTSTANDING_LETTER,
    PERMISSIONS.PARTY_LEDGER_READ,
    PERMISSIONS.PARTY_OUTSTANDING_READ,
    PERMISSIONS.PARTY_OUTSTANDING_AGE_READ,
    PERMISSIONS.PARTY_OUTSTANDING_BILL_READ,
    PERMISSIONS.RECEIPT_ADJUST,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.PART_SALE_READ,
    PERMISSIONS.PART_SALE_BILL,
    PERMISSIONS.PART_SALE_RETURN,
    PERMISSIONS.CHALLAN_READ,
    PERMISSIONS.STOCK_TAKE_READ,
    PERMISSIONS.STOCK_AUDIT_READ,
    PERMISSIONS.STOCK_AUDIT_MANAGE,
    PERMISSIONS.INVOICE_CREATE,
    PERMISSIONS.INVOICE_UPDATE,
    PERMISSIONS.PAYMENT_READ,
    PERMISSIONS.PAYMENT_CREATE,
    PERMISSIONS.RECEIPT_READ,
    PERMISSIONS.FINANCE_REPORT_READ,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.DEBIT_NOTE_READ,
    PERMISSIONS.DEBIT_NOTE_CREATE,
    PERMISSIONS.DEBIT_NOTE_CANCEL,
    PERMISSIONS.CREDIT_NOTE_READ,
    PERMISSIONS.CREDIT_NOTE_CREATE,
    PERMISSIONS.CREDIT_NOTE_CANCEL,
    PERMISSIONS.DEBIT_NOTE_REGISTER_READ,
    PERMISSIONS.CREDIT_NOTE_REGISTER_READ,
  ],

  [ROLES.BILLING_OFFICER]: [
    PERMISSIONS.PDI_READ,
    PERMISSIONS.PDI_BILL,
    PERMISSIONS.TAX_REGISTER_READ,
    PERMISSIONS.UNBILLED_PARTS_READ,
    PERMISSIONS.CORPORATE_BILLS_READ,

    PERMISSIONS.OUTSTANDING_LETTER,
    PERMISSIONS.PARTY_LEDGER_READ,
    PERMISSIONS.PARTY_OUTSTANDING_READ,
    PERMISSIONS.PARTY_OUTSTANDING_AGE_READ,
    PERMISSIONS.PARTY_OUTSTANDING_BILL_READ,
    PERMISSIONS.RECEIPT_ADJUST,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.PART_SALE_READ,
    PERMISSIONS.PART_SALE_BILL,
    PERMISSIONS.PART_SALE_RETURN,
    PERMISSIONS.JOB_BILL_CREATE,
    PERMISSIONS.INVOICE_CANCEL,
    PERMISSIONS.RECEIPT_READ,
    PERMISSIONS.RECEIPT_CREATE,
    PERMISSIONS.RECEIPT_UPDATE,
    PERMISSIONS.RECEIPT_CANCEL,
    PERMISSIONS.RECEIPT_REGISTER_READ,
    PERMISSIONS.TALLY_POST,
    PERMISSIONS.TALLY_IMPORT,
    PERMISSIONS.CUSTOMER_TALLY_MAPPING,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.JOBCARD_MULTI_VEHICLE_READ,
  ],

  // Handles estimates, approvals, customer liaison during service
  [ROLES.SERVICE_ADVISOR]: [
    ...PDI_WORKSHOP_PERMISSIONS,
    ...REPEAT_JOB_READ_PERMISSIONS,
    ...MIS_FRONT_OFFICE_REPORTS,
    PERMISSIONS.JOBCARD_PICKING_LIST_PRINT,
    PERMISSIONS.JOBCARD_REMARKS_UPDATE,
    PERMISSIONS.REQUISITION_READ,
    PERMISSIONS.DELIVERED_MODEL_READ,
    PERMISSIONS.DELIVERED_SERVICE_READ,
    PERMISSIONS.VEHICLE_HISTORY_CARD_READ,

    PERMISSIONS.EMPLOYEE_READ,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.CUSTOMER_CREATE,
    PERMISSIONS.CUSTOMER_UPDATE,
    PERMISSIONS.CUSTOMER_DOCUMENT_CREATE,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.VEHICLE_CREATE,
    PERMISSIONS.VEHICLE_UPDATE,
    PERMISSIONS.APPOINTMENT_READ,
    PERMISSIONS.APPOINTMENT_CREATE,
    PERMISSIONS.APPOINTMENT_UPDATE,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.JOBCARD_CREATE,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.ESTIMATE_READ,
    PERMISSIONS.WORKSHOP_READ,
    PERMISSIONS.SPAREPART_READ,
    PERMISSIONS.STOCK_READ,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.INVOICE_CREATE,
    PERMISSIONS.JOBLABOUR_UPDATE,
    PERMISSIONS.LABOUR_ITEM_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.JOBCARD_LINE_UPDATE,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.CAMPAIGN_READ,
    PERMISSIONS.ESTIMATE_REVISE,
    PERMISSIONS.ESTIMATE_PRINT,
    PERMISSIONS.ESTIMATE_SIGN,
    // The advisor prepares and edits the staged estimate (job card revamp phase 5).
    PERMISSIONS.ESTIMATE_CREATE,
    PERMISSIONS.JOBCARD_UPDATE,
    PERMISSIONS.FPC_VEHICLES_READ,
  ],

  // Manages service operations, oversees service advisors and technicians
  [ROLES.SERVICE_MANAGER]: [
    ...CSI_PERMISSIONS,
    ...CSC_PERMISSIONS,
    ...PSF_PERMISSIONS,
    ...PDI_WORKSHOP_PERMISSIONS,
    // TODO(confirm): the repeat job issue names WorkshopManager for review; the service manager reads and reports.
    ...REPEAT_JOB_READ_PERMISSIONS,
    ...LATE_DELIVERY_PERMISSIONS,
    // TODO(confirm): #97 names WorkshopManager; the service manager also runs the MIS.
    ...MIS_WORKSHOP_REPORTS,
    PERMISSIONS.JOBCARD_PICKING_LIST_PRINT,
    PERMISSIONS.JOBCARD_REMARKS_UPDATE,
    PERMISSIONS.REQUISITION_READ,
    PERMISSIONS.EMPLOYEE_READ,
    PERMISSIONS.EMPLOYEE_MANAGE,
    PERMISSIONS.BRANCH_ALL,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.CUSTOMER_CREATE,
    PERMISSIONS.CUSTOMER_UPDATE,
    PERMISSIONS.CUSTOMER_DOCUMENT_CREATE,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.VEHICLE_CREATE,
    PERMISSIONS.VEHICLE_UPDATE,
    PERMISSIONS.APPOINTMENT_READ,
    PERMISSIONS.APPOINTMENT_CREATE,
    PERMISSIONS.APPOINTMENT_UPDATE,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.JOBCARD_MULTI_VEHICLE_READ,
    PERMISSIONS.JOBCARD_CREATE,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.ESTIMATE_READ,
    PERMISSIONS.WORKSHOP_READ,
    PERMISSIONS.SPAREPART_READ,
    PERMISSIONS.STOCK_READ,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.INVOICE_CREATE,
    PERMISSIONS.JOBLABOUR_UPDATE,
    PERMISSIONS.LABOUR_ITEM_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.JOBCARD_LINE_UPDATE,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.CAMPAIGN_READ,
    PERMISSIONS.ESTIMATE_REVISE,
    PERMISSIONS.ESTIMATE_PRINT,
    PERMISSIONS.ESTIMATE_SIGN,
    // The advisor prepares and edits the staged estimate (job card revamp phase 5).
    PERMISSIONS.ESTIMATE_CREATE,
    PERMISSIONS.FPC_VEHICLES_READ,
    PERMISSIONS.FPC_ANALYSIS_READ,
    // Job card revamp phase 7: the quality check is done by the supervisor or the service manager.
    PERMISSIONS.QCSTATUS_UPDATE,
  ],

  // Executes repairs, updates job card progress
  [ROLES.TECHNICIAN]: [
    PERMISSIONS.PDI_READ,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.JOBCARD_UPDATE,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.INSPECTION_CREATE,
    PERMISSIONS.ESTIMATE_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.WORKSHOP_READ,
    PERMISSIONS.JOBPROGRESS_UPDATE,
    PERMISSIONS.SPAREPART_READ,
  ],

  // Front-desk: registers customers, books appointments, manages vehicles
  [ROLES.CCU_OFFICER]: [
    ...CSI_OPERATOR_PERMISSIONS,
    ...CSC_CALLER_PERMISSIONS,
    ...PSF_CALLER_PERMISSIONS,
    PERMISSIONS.CSC_FOLLOWUP_REPORT_READ,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.CUSTOMER_CREATE,
    PERMISSIONS.CUSTOMER_DOCUMENT_CREATE,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.VEHICLE_CREATE,
    PERMISSIONS.APPOINTMENT_READ,
    PERMISSIONS.APPOINTMENT_CREATE,
    PERMISSIONS.ENQUIRY_READ,
    PERMISSIONS.ENQUIRY_CREATE,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.CAMPAIGN_READ,
    PERMISSIONS.CAMPAIGN_VEHICLE_UPDATE,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.FPC_VEHICLES_READ,
  ],

  // Manages receptionists across all branches; full CRUD on customers, vehicles, appointments
  [ROLES.CCU_MANAGER]: [
    ...CSI_OPERATOR_PERMISSIONS,
    ...CSC_SUPERVISOR_PERMISSIONS,
    ...PSF_PERMISSIONS,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.CUSTOMER_CREATE,
    PERMISSIONS.CUSTOMER_UPDATE,
    PERMISSIONS.CUSTOMER_DELETE,
    PERMISSIONS.CUSTOMER_DOCUMENT_CREATE,
    PERMISSIONS.CUSTOMER_HISTORY_CREATE,
    PERMISSIONS.CUSTOMER_ACCOUNT_MANAGE,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.VEHICLE_CREATE,
    PERMISSIONS.VEHICLE_UPDATE,
    PERMISSIONS.VEHICLE_DELETE,
    PERMISSIONS.VEHICLE_IMAGE_CREATE,
    PERMISSIONS.VEHICLE_OWNERSHIP_CREATE,
    PERMISSIONS.APPOINTMENT_READ,
    PERMISSIONS.APPOINTMENT_CREATE,
    PERMISSIONS.APPOINTMENT_UPDATE,
    PERMISSIONS.APPOINTMENT_DELETE,
    PERMISSIONS.ENQUIRY_READ,
    PERMISSIONS.ENQUIRY_CREATE,
    PERMISSIONS.ENQUIRY_UPDATE,
    PERMISSIONS.ENQUIRY_DELETE,
    PERMISSIONS.JOBCARD_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.CAMPAIGN_READ,
    PERMISSIONS.CAMPAIGN_VEHICLE_UPDATE,
    PERMISSIONS.FPC_VEHICLES_READ,
  ],

  // Handles warranty claims with the manufacturer and runs recall / field fix campaigns
  [ROLES.WARRANTY_OFFICER]: [
    PERMISSIONS.REQUISITION_READ,
    PERMISSIONS.REQUISITION_GOODWILL,
    PERMISSIONS.WARRANTY_ATTENDED_READ,
    PERMISSIONS.WARRANTY_PARTS_READ,

    PERMISSIONS.BRANCH_ALL,
    PERMISSIONS.DASHBOARD_READ,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.NOTIFICATION_UPDATE,
    PERMISSIONS.SEARCH_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.VEHICLE_READ,
    PERMISSIONS.JOBCARD_READ,
    // Returns the job to the advisor from the warranty check (stage action, job card revamp phase 4).
    PERMISSIONS.JOBCARD_UPDATE,
    PERMISSIONS.JOBCARD_LINE_UPDATE,
    PERMISSIONS.SPAREPART_READ,
    PERMISSIONS.LABOUR_ITEM_READ,
    PERMISSIONS.INVOICE_READ,
    PERMISSIONS.SERVICES_READ,
    PERMISSIONS.WARRANTY_READ,
    PERMISSIONS.WARRANTY_UPDATE,
    PERMISSIONS.WARRANTY_CLAIM,
    PERMISSIONS.WARRANTY_SETTINGS,
    PERMISSIONS.CAMPAIGN_READ,
    PERMISSIONS.CAMPAIGN_CREATE,
    PERMISSIONS.CAMPAIGN_UPDATE,
    PERMISSIONS.CAMPAIGN_VEHICLE_UPDATE,
    PERMISSIONS.FPC_VEHICLES_READ,
    PERMISSIONS.FPC_ANALYSIS_READ,
    PERMISSIONS.REPORT_SETTINGS,
  ],
} satisfies Partial<Record<RoleType, PermissionType[]>>;

export const NEW_DEPARTMENT_ROLE_BASES = {
  [ROLES.GENERAL_WORKSHOP_MANAGER]: ROLES.WORKSHOP_MANAGER,
  [ROLES.ACCOUNT_OFFICER]: ROLES.ACCOUNTANT,
  [ROLES.ACCOUNT_MANAGER]: ROLES.ACCOUNTANT,
  [ROLES.GENERAL_ACCOUNT_MANAGER]: ROLES.ACCOUNTANT,
  [ROLES.BILLING_MANAGER]: ROLES.BILLING_OFFICER,
  [ROLES.GENERAL_BILLING_MANAGER]: ROLES.BILLING_OFFICER,
  [ROLES.GENERAL_CCU_MANAGER]: ROLES.CCU_MANAGER,
  [ROLES.AUDIT_OFFICER]: ROLES.AUDITOR,
  [ROLES.AUDIT_MANAGER]: ROLES.AUDITOR,
  [ROLES.GENERAL_AUDIT_MANAGER]: ROLES.AUDITOR,
} as const;

const newRolePermissions = Object.fromEntries(
  Object.entries(NEW_DEPARTMENT_ROLE_BASES).map(([role, base]) => [
    role,
    [
      ...existingRolePermissions[base],
      ...(GENERAL_DEPARTMENT_ROLES.has(role) ? [PERMISSIONS.BRANCH_ALL] : []),
    ],
  ]),
) as Record<keyof typeof NEW_DEPARTMENT_ROLE_BASES, PermissionType[]>;

const creditReviewerPermissions: PermissionType[] = [
  PERMISSIONS.CREDIT_CONTROL_VIEW,
  PERMISSIONS.CREDIT_CONTROL_EXPORT,
  PERMISSIONS.CREDIT_CONTROL_ONBOARD,
  PERMISSIONS.CREDIT_CONTROL_RECOMMEND,
  PERMISSIONS.CREDIT_CONTROL_CHECK_DECIDE,
  PERMISSIONS.CUSTOMER_READ,
];

/**
 * Permissions every role holds, whatever its department. Deployed to every existing role by
 * migration 20261126130000_campaign_manual_read_permission.
 */
export const EVERY_ROLE_PERMISSIONS: PermissionType[] = [PERMISSIONS.CAMPAIGN_MANUAL_READ];

export const ROLE_PERMISSIONS: Record<RoleType, PermissionType[]> = Object.fromEntries(
  Object.entries<PermissionType[]>({
    ...existingRolePermissions,
    ...newRolePermissions,
    [ROLES.CREDIT_CONTROL]: creditReviewerPermissions,
    [ROLES.CREDIT_MANAGER]: creditReviewerPermissions,
    [ROLES.COO]: [PERMISSIONS.CREDIT_CONTROL_REQUEST_APPROVE],
    [ROLES.CCU_MANAGER]: [...existingRolePermissions[ROLES.CCU_MANAGER], PERMISSIONS.CREDIT_CONTROL_REQUEST_RAISE],
    [ROLES.GENERAL_CCU_MANAGER]: [...newRolePermissions[ROLES.GENERAL_CCU_MANAGER], PERMISSIONS.CREDIT_CONTROL_REQUEST_RAISE],
    [ROLES.CCU_OFFICER]: [...existingRolePermissions[ROLES.CCU_OFFICER], PERMISSIONS.CREDIT_CONTROL_REQUEST_RAISE],
    [ROLES.SERVICE_MANAGER]: [...existingRolePermissions[ROLES.SERVICE_MANAGER], PERMISSIONS.CREDIT_CONTROL_REQUEST_RAISE],
    [ROLES.SERVICE_ADVISOR]: [...existingRolePermissions[ROLES.SERVICE_ADVISOR], PERMISSIONS.CREDIT_CONTROL_REQUEST_RAISE],
    [ROLES.ACCOUNT_MANAGER]: [
      ...newRolePermissions[ROLES.ACCOUNT_MANAGER],
      PERMISSIONS.CREDIT_CONTROL_VIEW,
      PERMISSIONS.CREDIT_CONTROL_EXPORT,
      PERMISSIONS.CREDIT_CONTROL_ONBOARD,
      PERMISSIONS.CREDIT_CONTROL_RECOMMEND,
      PERMISSIONS.CREDIT_CONTROL_CHECK_DECIDE,
    ],
    [ROLES.GENERAL_ACCOUNT_MANAGER]: [
      ...newRolePermissions[ROLES.GENERAL_ACCOUNT_MANAGER],
      PERMISSIONS.CREDIT_CONTROL_VIEW,
      PERMISSIONS.CREDIT_CONTROL_EXPORT,
      PERMISSIONS.CREDIT_CONTROL_ONBOARD,
      PERMISSIONS.CREDIT_CONTROL_RECOMMEND,
      PERMISSIONS.CREDIT_CONTROL_CHECK_DECIDE,
    ],
  }).map(([role, permissions]) => [
    role,
    EVERY_ROLE_PERMISSIONS.every((p) => permissions.includes(p))
      ? permissions
      : [...permissions, ...EVERY_ROLE_PERMISSIONS.filter((p) => !permissions.includes(p))],
  ]),
) as Record<RoleType, PermissionType[]>;
