import type { JobCard } from "../types/job-card.types";

export interface DocumentPrintItem {
  label: string;
  href: string;
}

const active = (status: string) => !["CANCELLED", "CANCELED", "VOID"].includes(status.toUpperCase());

/**
 * The money documents of a job for the Print menu: each active bill, the advance receipts and the
 * receipts taken against the bill. Each opens its own page and prints at once (?print=1).
 */
export function jobDocumentPrintItems(
  job: Pick<JobCard, "invoices" | "consolidatedInvoices" | "advanceReceipts">,
  can: { invoices: boolean; receipts: boolean },
): DocumentPrintItem[] {
  const bills = [...(job.invoices ?? []), ...(job.consolidatedInvoices ?? [])].filter(
    (bill, index, all) => active(bill.status) && all.findIndex((other) => other.id === bill.id) === index,
  );
  const items: DocumentPrintItem[] = [];
  if (can.invoices)
    for (const bill of bills) items.push({ label: `Print invoice ${bill.invoiceNumber}`, href: `/invoices/${bill.id}?print=1` });
  if (can.receipts) {
    const seen = new Set<string>();
    for (const receipt of job.advanceReceipts ?? []) {
      if (!active(receipt.status) || seen.has(receipt.id)) continue;
      seen.add(receipt.id);
      items.push({ label: `Print advance receipt ${receipt.receiptNumber}`, href: `/finance/receipts/${receipt.id}/print?print=1` });
    }
    for (const receipt of bills.flatMap((bill) => bill.receipts ?? [])) {
      if (!active(receipt.status) || seen.has(receipt.id)) continue;
      seen.add(receipt.id);
      items.push({ label: `Print payment receipt ${receipt.receiptNumber}`, href: `/finance/receipts/${receipt.id}/print?print=1` });
    }
  }
  return items;
}
