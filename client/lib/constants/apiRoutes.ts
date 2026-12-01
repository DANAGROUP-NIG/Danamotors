export const API_ROUTES = {
  auth: {
    me: "/auth/me",
    updateMe: "/auth/me",
    login: "/auth/login",
    register: "/auth/register",
    customerRegister: "/auth/customer/register",
    logout: "/auth/logout",
    refresh: "/auth/refresh",
    logoutAll: "/auth/logout-all",
    forgotPassword: "/auth/forgot-password",
    resetPassword: "/auth/reset-password",
  },
  customers: {
    base: "/customers",
    detail: (id: string) => `/customers/${id}`,
    account: (id: string) => `/customers/${id}/account`,
    tallyLedger: (id: string) => `/customers/${id}/tally-ledger`,
  },
  portal: {
    me: "/portal/me",
    changePassword: "/portal/me/password",
    dashboard: "/portal/dashboard",
    vehicles: {
      base: "/portal/vehicles",
      detail: (id: string) => `/portal/vehicles/${id}`,
    },
    jobCards: {
      base: "/portal/job-cards",
      detail: (id: string) => `/portal/job-cards/${id}`,
    },
    appointments: {
      base: "/portal/appointments",
    },
    services: {
      base: "/portal/services",
    },
    invoices: {
      base: "/portal/invoices",
      detail: (id: string) => `/portal/invoices/${id}`,
    },
    estimateApproval: (estimateId: string) => `/portal/estimates/${estimateId}/approval`,
    credit: "/portal/credit",
    creditApplications: "/portal/credit/applications",
    creditDecision: (id: string) => `/portal/credit/applications/${id}/decision`,
  },
  credit: {
    applications: {
      base: "/credit/applications",
      detail: (id: string) => `/credit/applications/${id}`,
    },
    customerCredit: (customerId: string) =>
      `/credit/customers/${customerId}/credit`,
  },
  branches: {
    base: "/branches",
    detail: (id: string) => `/branches/${id}`,
  },
  vehicles: {
    base: "/vehicles",
    detail: (id: string) => `/vehicles/${id}`,
  },
  appointments: {
    base: "/service/appointments",
    detail: (id: string) => `/service/appointments/${id}`,
  },
  enquiries: {
    base: "/enquiries",
    detail: (id: string) => `/enquiries/${id}`,
    review: (id: string) => `/enquiries/${id}/review`,
  },
  service: {
    jobCards: {
      base: "/service/job-cards",
      multiJobVehicles: "/service/job-cards/multi-job-vehicles",
      detail: (id: string) => `/service/job-cards/${id}`,
      requestParts: (id: string) => `/service/job-cards/${id}/request-parts`,
    },
    labourItems: "/service/labour-items",
    jobCardLabour: (jobCardId: string) => `/service/job-cards/${jobCardId}/labour`,
    jobCardLabourLine: (lineId: string) => `/service/job-card-labour/${lineId}`,
  },
  services: {
    base: "/services",
    detail: (id: string) => `/services/${id}`,
  },
  inventory: {
    base: "/inventory",
    detail: (id: string) => `/inventory/${id}`,
    stock: {
      base: "/inventory/stock",
      byBranch: (branchId: string) => `/inventory/stock/${branchId}`,
      adjust: "/inventory/stock/adjust",
      location: (branchId: string, partId: string) => `/inventory/stock/${branchId}/${partId}`,
    },
    parts: {
      base: "/inventory/parts",
      detail: (id: string) => `/inventory/parts/${id}`,
      alternates: (id: string) => `/inventory/parts/${id}/alternates`,
      sources: (id: string) => `/inventory/parts/${id}/sources`,
      query: "/inventory/parts/query",
      similar: "/inventory/parts/similar",
      categories: "/inventory/part-categories",
    },
    catalogue: {
      base: "/inventory/part-catalogue",
      import: "/inventory/part-catalogue/import",
      createPart: (partNumber: string) => `/inventory/part-catalogue/${encodeURIComponent(partNumber)}/part`,
    },
  },
  finance: {
    quotations: {
      base: "/finance/quotations",
      detail: (id: string) => `/finance/quotations/${id}`,
    },
    invoices: {
      base: "/finance/invoices",
      detail: (id: string) => `/finance/invoices/${id}`,
    },
    payments: {
      base: "/finance/payments",
      detail: (id: string) => `/finance/payments/${id}`,
    },
    jobCardsBillable: "/finance/job-cards/billable",
    jobBillPreview: "/finance/job-bills/preview",
    jobBills: "/finance/job-bills",
    serviceAdvisors: "/finance/service-advisors",
    receipts: "/finance/receipts",
    partyAccount: (id: string) => `/finance/parties/${id}/account`,
    partyDocuments: (id: string) => `/finance/parties/${id}/documents`,
    partyAdjustments: (id: string) => `/finance/parties/${id}/adjustments`,
    adjustments: "/finance/adjustments",
    fifoPreview: "/finance/adjustments/fifo-preview",
    openingBalances: "/finance/opening-balances",
    banks: "/finance/banks",
    receiptRegister: "/finance/reports/receipt-register",
    tally: {
      ledgers: "/finance/tally/ledgers",
      importLedgers: "/finance/tally/ledgers/import",
      documents: "/finance/tally/documents",
      export: "/finance/tally/post",
      confirm: "/finance/tally/post/confirm",
      accountMappings: "/finance/tally/account-mappings",
    },
  },
  administration: {
    users: {
      base: "/admin/users",
      detail: (id: string) => `/admin/users/${id}`,
      resetPassword: (id: string) => `/admin/users/${id}/reset-password`,
      permissions: (id: string) => `/admin/users/${id}/permissions`,
    },
    roles: {
      base: "/admin/roles",
      detail: (id: string) => `/admin/roles/${id}`,
    },
    permissions: {
      base: "/admin/permissions",
    },
  },
  audit: {
    logs: "/audit/logs",
    detail: (id: string) => `/audit/logs/${id}`,
    stats: "/audit/stats",
    changes: "/audit/changes",
    change: (id: string) => `/audit/changes/${id}`,
    changeSummary: "/audit/changes/summary",
    changeEntities: "/audit/changes/entities",
    recordHistory: (entity: string, recordId: string) =>
      `/audit/changes/${encodeURIComponent(entity)}/${encodeURIComponent(recordId)}`,
  },
  search: {
    base: "/search",
  },
  notifications: {
    base: "/notifications",
    unreadCount: "/notifications/unread-count",
    markRead: (id: string) => `/notifications/${id}/read`,
    markAllRead: "/notifications/read-all",
  },
} as const;
