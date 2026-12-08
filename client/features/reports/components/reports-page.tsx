"use client";

import { FinanceReportNav } from "./finance-report-nav";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { PageHeader } from "@/components/headers/page-header";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { downloadExcel } from "@/lib/table-actions";
import Link from "next/link";
import {
  getBanksRequest,
  getReceiptRegisterRequest,
  type ReceiptRegisterMode,
  type ReceiptRegisterSummary,
} from "@/features/invoices/api/invoice.api";
import { ReceiptManageModal } from "@/features/invoices/components/ReceiptManageModal";
import type { ReceiptRegisterRow } from "@/features/invoices/api/invoice.api";
import { useBranchStore } from "@/store/branch.store";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { formatDate } from "@/lib/format";

const COLUMNS = [
  { key: "receiptNumber", label: "Receipt #" },
  { key: "date", label: "Date" },
  { key: "customer", label: "Customer" },
  { key: "mode", label: "Mode" },
  { key: "bank", label: "Bank" },
  { key: "invoices", label: "Invoices" },
  { key: "advance", label: "Advance" },
  { key: "amount", label: "Total received (NGN)" },
];

const currency = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
});

/** A summary period: 2026-03-01 → 01/03/2026, 2026-03 → Mar 2026. */
function formatPeriod(period: string) {
  const [year, month, day] = period.split("-");
  if (day) return `${day}/${month}/${year}`;
  return new Date(Number(year), Number(month) - 1, 1).toLocaleDateString("en-NG", { month: "short", year: "numeric" });
}

export function ReportsPage() {
  const branchId = useBranchStore((state) => state.activeBranch?.id);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [category, setCategory] = useState<
    "ALL" | "SERVICE_PARTS" | "SALES_ENQUIRY"
  >("ALL");
  // Legacy Cash/Bank Flow (date-wise / month-wise): mode, receiving bank, and day or month totals.
  const [mode, setMode] = useState<ReceiptRegisterMode>("ALL");
  const [bankId, setBankId] = useState("");
  const [summary, setSummary] = useState<ReceiptRegisterSummary>("NONE");
  const banks = useQuery({ queryKey: ["finance", "banks", "all"], queryFn: () => getBanksRequest({ includeInactive: true }) });
  const [managedReceipt, setManagedReceipt] =
    useState<ReceiptRegisterRow | null>(null);
  const { hasPermission } = useAuth();
  const canReadReceipts =
    hasPermission("report:receipt-register") ||
    hasPermission("financereport:read");
  const canManageReceipts =
    hasPermission("receipt:update") || hasPermission("receipt:cancel");
  const canEditReceipts = hasPermission("receipt:update");
  const canCancelReceipts = hasPermission("receipt:cancel");
  const report = useQuery({
    enabled: canReadReceipts,
    queryKey: ["receipt-register", branchId, from, to, category, mode, bankId, summary],
    queryFn: () =>
      getReceiptRegisterRequest({
        branchId,
        from: from || undefined,
        to: to || undefined,
        category,
        mode,
        bankId: bankId || undefined,
        summary,
      }),
  });
  const receipts = report.data?.receipts ?? [];

  function exportRows() {
    downloadExcel(
      `dana-motors-receipt-register-${new Date().toISOString().slice(0, 10)}`,
      receipts.map((receipt) => ({
        receiptNumber: receipt.receiptNumber,
        date: formatDate(receipt.issuedAt),
        customer:
          receipt.customer.companyName ||
          `${receipt.customer.firstName} ${receipt.customer.lastName}`,
        mode: receipt.mode,
        bank: receipt.bank?.name ?? "",
        invoices: receipt.allocations
          .map(
            (allocation) =>
              allocation.invoice?.invoiceNumber ??
              allocation.debitNote?.number ??
              "",
          )
          .join(", "),
        advance: receipt.advanceAmount,
        amount: receipt.amount,
      })),
      COLUMNS,
    );
  }

  if (!canReadReceipts)
    return (
      <div className="flex flex-col gap-5 p-4 lg:p-6">
        <FinanceReportNav />
        <PageHeader
          title="Finance Reports"
          description="Choose a report to review party balances."
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-5 p-4 lg:p-6">
      <FinanceReportNav />
      <PageHeader
        title="Receipt Register"
        description="Receipts, allocations, and totals by payment mode."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={exportRows}
            disabled={receipts.length === 0}
          >
            <FileSpreadsheet className="size-4" />
            <Download className="size-4" />
            Export Excel
          </Button>
        }
      />

      <section
        className="grid gap-4 border-y py-4 sm:grid-cols-3"
        aria-label="Receipt register filters"
      >
        <Field label="From date">
          <input
            type="date"
            className={inputCls}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </Field>
        <Field label="To date">
          <input
            type="date"
            className={inputCls}
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
          />
        </Field>
        <Field label="Category">
          <select
            className={inputCls}
            value={category}
            onChange={(event) =>
              setCategory(event.target.value as typeof category)
            }
          >
            <option value="ALL">All</option>
            <option value="SERVICE_PARTS">Service and parts</option>
            <option value="SALES_ENQUIRY">Sales and enquiry</option>
          </select>
        </Field>
        <Field label="Mode">
          <select className={inputCls} value={mode} onChange={(event) => setMode(event.target.value as ReceiptRegisterMode)}>
            <option value="ALL">All</option>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank (all except cash)</option>
            <option value="CHEQUE">Cheque</option>
            <option value="POS">POS</option>
            <option value="BANK_TRANSFER">Bank transfer</option>
          </select>
        </Field>
        <Field label="Receiving bank">
          <select className={inputCls} value={bankId} onChange={(event) => setBankId(event.target.value)}>
            <option value="">All banks</option>
            {banks.data?.banks.map((bank) => (
              <option key={bank.id} value={bank.id}>
                {bank.name}
                {bank.accountNumber ? ` · ${bank.accountNumber}` : ""}
                {bank.active === false ? " (inactive)" : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Totals by">
          <select className={inputCls} value={summary} onChange={(event) => setSummary(event.target.value as ReceiptRegisterSummary)}>
            <option value="NONE">No summary</option>
            <option value="DAY">Day</option>
            <option value="MONTH">Month</option>
          </select>
        </Field>
      </section>

      <div
        className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm"
        aria-live="polite"
      >
        {Object.entries(report.data?.totalsByMode ?? {}).map(
          ([mode, total]) => (
            <span key={mode}>
              <span className="text-muted-foreground">
                {mode.replaceAll("_", " ")}
              </span>{" "}
              <strong>{currency.format(total)}</strong>
            </span>
          ),
        )}
        <span className="ml-auto font-semibold">
          Grand total {currency.format(report.data?.grandTotal ?? 0)}
        </span>
      </div>

      {report.data?.summary && report.data.summary.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm" aria-label={summary === "DAY" ? "Receipts by day" : "Receipts by month"}>
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-medium">{summary === "DAY" ? "Date" : "Month"}</th>
                <th className="px-3 py-3 text-right font-medium">Receipts</th>
                <th className="px-3 py-3 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {report.data.summary.map((row) => (
                <tr key={row.period} className="border-b last:border-0">
                  <td className="px-3 py-2">{formatPeriod(row.period)}</td>
                  <td className="px-3 py-2 text-right">{row.count}</td>
                  <td className="px-3 py-2 text-right">{currency.format(row.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t font-semibold">
              <tr>
                <td className="px-3 py-2">Total</td>
                <td className="px-3 py-2 text-right">{receipts.length}</td>
                <td className="px-3 py-2 text-right">{currency.format(report.data.grandTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {report.isLoading ? (
        <div
          className="py-12 text-center text-sm text-muted-foreground"
          aria-busy="true"
        >
          Loading receipts...
        </div>
      ) : report.isError ? (
        <div className="py-12 text-center">
          <p role="alert" className="text-sm text-destructive">
            Receipt register could not be loaded.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => report.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : receipts.length === 0 ? (
        <div className="border-y py-12 text-center text-sm text-muted-foreground">
          No receipts match these filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column.key} className="px-3 py-3 font-medium">
                    {column.label}
                  </th>
                ))}
                {canManageReceipts && (
                  <th className="px-3 py-3 font-medium">Actions</th>
                )}
              </tr>
            </thead>
            <tbody>
              {receipts.map((receipt) => (
                <tr
                  key={receipt.id}
                  className="border-b last:border-0 hover:bg-muted/30"
                >
                  <td className="px-3 py-3 font-medium">
                    <Link href={`/finance/receipts/${receipt.id}/print`} className="text-primary hover:underline">
                      {receipt.receiptNumber}
                    </Link>
                  </td>
                  <td className="px-3 py-3">
                    {formatDate(receipt.issuedAt)}
                  </td>
                  <td className="px-3 py-3">
                    {receipt.customer.companyName ||
                      `${receipt.customer.firstName} ${receipt.customer.lastName}`}
                  </td>
                  <td className="px-3 py-3">
                    {receipt.mode.replaceAll("_", " ")}
                  </td>
                  <td className="px-3 py-3">{receipt.bank?.name ?? "-"}</td>
                  <td className="px-3 py-3">
                    {receipt.allocations
                      .map(
                        (allocation) =>
                          allocation.invoice?.invoiceNumber ??
                          allocation.debitNote?.number ??
                          "",
                      )
                      .join(", ") || "Advance"}
                  </td>
                  <td className="px-3 py-3 text-right">
                    {currency.format(receipt.advanceAmount)}
                  </td>
                  <td className="px-3 py-3 text-right font-medium">
                    {currency.format(receipt.amount)}
                  </td>
                  {canManageReceipts && (
                    <td className="px-3 py-3 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={Boolean(
                          receipt.status && receipt.status !== "ACTIVE",
                        )}
                        onClick={() => setManagedReceipt(receipt)}
                      >
                        Manage
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ReceiptManageModal
        receipt={managedReceipt}
        onClose={() => setManagedReceipt(null)}
        canEdit={canEditReceipts}
        canCancel={canCancelReceipts}
      />
    </div>
  );
}
