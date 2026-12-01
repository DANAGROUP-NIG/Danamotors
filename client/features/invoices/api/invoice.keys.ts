export const invoiceKeys = {
  all: ["invoices"] as const,
  lists: () => [...invoiceKeys.all, "list"] as const,
  list: (params?: Record<string, unknown>) =>
    [...invoiceKeys.lists(), params] as const,
  details: () => [...invoiceKeys.all, "detail"] as const,
  detail: (id: string) => [...invoiceKeys.details(), id] as const,
  billableJobCards: () => [...invoiceKeys.all, "billable-job-cards"] as const,
  jobBillPreview: (jobCardId?: string, partsDiscount?: number, labourDiscount?: number) =>
    [...invoiceKeys.all, "job-bill-preview", jobCardId, partsDiscount, labourDiscount] as const,
};

/**
 * A job bill preview's key. After a job is billed, refreshing the invoice queries leaves these out: the
 * Create invoice dialog is still open while it closes, and a preview of a billed job is refused.
 */
export function isJobBillPreviewKey(key: readonly unknown[]): boolean {
  return key[0] === invoiceKeys.all[0] && key[1] === "job-bill-preview";
}
