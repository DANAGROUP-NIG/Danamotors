"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Ban, Loader2, Pencil, Printer, Tags, Undo2 } from "lucide-react";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { INVENTORY_PERMISSIONS } from "@/features/auth/roles";
import { fmtDate, fmtNaira } from "@/features/mobis-receipts/lib/mobis-labels";
import { MRN_TAX_FORM_LABELS } from "../lib/mrn-calc";
import { useCancelVendorReceipt, useVendorReceipt } from "../hooks/use-vendor-receipts";
import type { VendorReceipt, VendorReceiptLine } from "../types/vendor-receipt.types";
import { PartSourceBadge } from "@/features/inventory/components/PartNumber";

type LabelMode = "unit" | "line";

/** Shelf labels for received parts: part number (the record's own code), name, source and bin. Staff-only. */
function ReceiptLabels({ receipt, mode }: { receipt: VendorReceipt; mode: LabelMode }) {
  const labels: VendorReceiptLine[] = receipt.lines.flatMap((line) =>
    mode === "unit" ? Array.from({ length: line.receivedQuantity }, () => line) : [line],
  );
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 print:grid-cols-3 print:gap-1">
      {labels.map((line, index) => (
        <div key={`${line.id}-${index}`} className="break-inside-avoid rounded border border-slate-400 p-2 print:rounded-none">
          <p className="font-mono text-base font-bold leading-tight">{line.part.partNumber}</p>
          <p className="truncate text-xs">{line.part.name}</p>
          <p className="mt-1 flex justify-between gap-2 text-xs">
            <span className="font-semibold">{line.sourceLabel}</span>
            <span>Bin {line.bin ?? "—"}</span>
          </p>
          <p className="text-[10px] text-slate-500">
            MRN {receipt.mrnNumber}
            {mode === "line" ? ` · Qty ${line.receivedQuantity}` : ""}
          </p>
        </div>
      ))}
    </div>
  );
}

export function VendorReceiptDetail({ id }: { id: string }) {
  const { data: receipt, isLoading, isError } = useVendorReceipt(id);
  const { hasPermission } = useAuth();
  const cancelled = !!receipt?.cancelledAt;
  const canChange = hasPermission(INVENTORY_PERMISSIONS.STOCK_UPDATE) && !cancelled;
  // Cancelling needs its own permission, and only while nothing was returned to the vendor.
  const canCancel =
    hasPermission(INVENTORY_PERMISSIONS.MRN_CANCEL) && !cancelled && !!receipt && receipt.returns.length === 0 && receipt.lines.every((l) => !l.returnedQuantity);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const cancelMrn = useCancelVendorReceipt(id);
  const [labels, setLabels] = useState<LabelMode | null>(null);
  const [printing, setPrinting] = useState(false);

  // Print once the chosen view has rendered.
  useEffect(() => {
    if (!printing) return;
    window.print();
    setPrinting(false);
  }, [printing]);

  if (isLoading)
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-400" />
      </div>
    );
  if (isError || !receipt) return <p className="px-4 py-10 text-sm text-red-500 lg:px-6">Vendor receipt not found.</p>;

  return (
    <div className="grid gap-5 px-4 py-6 lg:px-6 print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href="/inventory/mrn" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="size-4" /> Back to MRNs
        </Link>
        <div className="flex flex-wrap gap-2">
          {canChange && (
            <>
              <Button asChild size="sm" variant="outline" className="gap-1.5">
                <Link href={`/inventory/mrn/${receipt.id}/edit`}>
                  <Pencil className="size-4" /> Correct MRN
                </Link>
              </Button>
              {receipt.lines.some((l) => l.receivedQuantity > l.returnedQuantity) && (
                <Button asChild size="sm" variant="outline" className="gap-1.5">
                  <Link href={`/inventory/mrn/${receipt.id}/return`}>
                    <Undo2 className="size-4" /> Return to vendor
                  </Link>
                </Button>
              )}
            </>
          )}
          {canCancel && (
            <Button size="sm" variant="outline" className="gap-1.5 text-red-600 hover:text-red-700" onClick={() => setCancelOpen(true)}>
              <Ban className="size-4" /> Cancel MRN
            </Button>
          )}
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setLabels(null); setPrinting(true); }}>
            <Printer className="size-4" /> Print MRN
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setLabels("unit"); setPrinting(true); }}>
            <Tags className="size-4" /> Labels (one per unit)
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setLabels("line"); setPrinting(true); }}>
            <Tags className="size-4" /> Labels (one per line)
          </Button>
        </div>
      </div>

      <div className={labels ? "print:hidden" : undefined}>
        <div className="grid gap-4 rounded-xl border bg-white p-5 print:border-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold">
                MRN {receipt.mrnNumber}
                {cancelled && <span className="ml-2 rounded bg-red-50 px-2 py-0.5 align-middle text-sm font-medium text-red-700">Cancelled</span>}
              </h1>
              <p className="text-sm text-muted-foreground">Vendor receipt · {receipt.receivingBranch.name}</p>
            </div>
            <p className="text-right text-sm">
              <span className="block font-semibold">{fmtNaira(receipt.netAmount)}</span>
              <span className="text-muted-foreground">{receipt.totalReceived} unit(s)</span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
            <p>
              <span className="block text-xs uppercase text-slate-400">Vendor</span>
              {receipt.vendor}
              {receipt.vendorParty?.code && <span className="ml-1 font-mono text-xs text-muted-foreground">{receipt.vendorParty.code}</span>}
            </p>
            <p>
              <span className="block text-xs uppercase text-slate-400">Vendor invoice</span>
              <span className="font-mono">{receipt.invoiceNumber}</span> · {fmtDate(receipt.invoiceDate)}
            </p>
            <p>
              <span className="block text-xs uppercase text-slate-400">Received</span>
              {fmtDate(receipt.receiptDate)}
            </p>
            <p>
              <span className="block text-xs uppercase text-slate-400">Received by</span>
              {receipt.receivedBy ? `${receipt.receivedBy.firstName} ${receipt.receivedBy.lastName}` : "—"}
            </p>
            <p>
              <span className="block text-xs uppercase text-slate-400">Tax form</span>
              {receipt.taxForm ? MRN_TAX_FORM_LABELS[receipt.taxForm] : "—"}
            </p>
            {receipt.conversionRate !== 1 && (
              <p>
                <span className="block text-xs uppercase text-slate-400">Conversion rate</span>
                {receipt.conversionRate}
              </p>
            )}
          </div>
          {cancelled && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              Cancelled {fmtDate(receipt.cancelledAt)}
              {receipt.cancelledBy ? ` by ${receipt.cancelledBy.firstName} ${receipt.cancelledBy.lastName}` : ""}: {receipt.cancelReason}. This MRN is
              left out of the registers and totals.
            </p>
          )}
          {receipt.remarks && <p className="text-sm text-slate-600">{receipt.remarks}</p>}
          {receipt.duplicateReason && (
            <p className="text-sm text-amber-700">Invoice received again: {receipt.duplicateReason}</p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr className="text-left text-xs font-medium uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-2">Part</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Bin</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Returned</th>
                  {receipt.conversionRate !== 1 && <th className="px-3 py-2 text-right">Invoice price</th>}
                  <th className="px-3 py-2 text-right">Unit cost</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-right">VAT</th>
                </tr>
              </thead>
              <tbody>
                {receipt.lines.map((line) => (
                  <tr key={line.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <Link href={`/part-master/${line.part.id}`} className="font-mono font-medium text-primary hover:underline print:text-inherit">
                        {line.part.partNumber}<PartSourceBadge flag={line.part.partFlag} />
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {line.part.name}
                        {line.part.sourceOfPart ? ` · source of ${line.part.sourceOfPart.partNumber}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{line.sourceLabel}</td>
                    <td className="px-3 py-2 font-mono text-slate-600">{line.bin ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{line.receivedQuantity}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{line.returnedQuantity || "—"}</td>
                    {receipt.conversionRate !== 1 && <td className="px-3 py-2 text-right tabular-nums">{line.unitPrice?.toFixed(2) ?? "—"}</td>}
                    <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(line.unitCost)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(line.amount)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{line.taxAmount ? fmtNaira(line.taxAmount) : "—"}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="tabular-nums">
                {[
                  ["Goods value", fmtNaira(receipt.totalValue)],
                  ["VAT", fmtNaira(receipt.taxAmount)],
                  ...(receipt.roundOff ? [["Round off", receipt.roundOff.toFixed(2)]] : []),
                  ["Net purchase amount", fmtNaira(receipt.netAmount)],
                ].map(([label, value], i, rows) => (
                  <tr key={label} className={i === 0 || i === rows.length - 1 ? "border-t" : undefined}>
                    <td colSpan={receipt.conversionRate !== 1 ? 7 : 6} className={`px-3 py-1.5 text-right ${i === rows.length - 1 ? "font-semibold" : ""}`}>
                      {label}
                    </td>
                    <td className={`px-3 py-1.5 text-right ${i === rows.length - 1 ? "font-semibold" : ""}`}>{value}</td>
                  </tr>
                ))}
              </tfoot>
            </table>
          </div>
        </div>

        {receipt.returns.length > 0 && (
          <div className="mt-5 grid gap-2 rounded-xl border bg-white p-5 print:border-0">
            <h2 className="font-semibold">Returned to vendor</h2>
            <ul className="text-sm">
              {receipt.returns.map((r) => (
                <li key={r.id} className="flex flex-wrap justify-between gap-2 border-t py-1.5 first:border-0">
                  <Link href={`/inventory/mrn-returns/${r.id}`} className="font-mono text-primary hover:underline print:text-inherit">
                    {r.returnNumber}
                  </Link>
                  <span className="text-muted-foreground">
                    {fmtDate(r.returnDate)} · {r.totalQuantity} unit(s){r.fullReturn ? " · full return" : ""} · {fmtNaira(r.netAmount)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {receipt.edits.length > 0 && (
          <div className="mt-5 grid gap-2 rounded-xl border bg-white p-5 print:hidden">
            <h2 className="font-semibold">Corrections</h2>
            <ul className="text-sm">
              {receipt.edits.map((e) => (
                <li key={e.id} className="border-t py-1.5 first:border-0">
                  <span className="font-medium">
                    {e.partNumber ? `${e.partNumber} ` : ""}
                    {e.field}
                  </span>
                  : {e.oldValue ?? "—"} → {e.newValue ?? "—"}
                  <span className="block text-xs text-muted-foreground">
                    {fmtDate(e.createdAt)} · {e.editedBy ? `${e.editedBy.firstName} ${e.editedBy.lastName}` : "—"} · {e.reason}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <ModalFame
        isOpen={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={`Cancel MRN ${receipt.mrnNumber}?`}
        description="Use this when the receipt should never have been posted. The MRN keeps its number and is marked cancelled; every part on it is taken back out of stock. Part prices it set are not rolled back."
        preventAccidentalClose={cancelMrn.isPending}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            cancelMrn.mutate(cancelReason.trim(), { onSuccess: () => { setCancelOpen(false); setCancelReason(""); } });
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Reason</span>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              maxLength={300}
              required
              minLength={3}
              placeholder="e.g. Posted against the wrong vendor"
              className="rounded-md border px-3 py-2"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)} disabled={cancelMrn.isPending}>
              Keep MRN
            </Button>
            <Button type="submit" variant="destructive" disabled={cancelMrn.isPending || cancelReason.trim().length < 3} className="gap-1.5">
              {cancelMrn.isPending && <Loader2 className="size-4 animate-spin" />} Cancel MRN
            </Button>
          </div>
        </form>
      </ModalFame>

      <div className={labels ? "grid gap-2" : "hidden"}>
        <p className="text-sm text-muted-foreground print:hidden">Label preview ({labels === "unit" ? "one per unit" : "one per line"}).</p>
        {labels && <ReceiptLabels receipt={receipt} mode={labels} />}
      </div>
    </div>
  );
}
