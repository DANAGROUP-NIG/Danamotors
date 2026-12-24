"use client";
import { PartSourceBadge } from "@/features/inventory/components/PartNumber";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Ban, Boxes, PackageCheck, PencilLine, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import ModalFame from "@/components/modals/ModalFame";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { cn } from "@/lib/utils";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { INVENTORY_PERMISSIONS } from "@/features/auth/roles";
import { useCancelSrn, useStn } from "../hooks/use-stns";
import { CancelReceiptDialog } from "@/components/modals/CancelReceiptDialog";
import { ReceiveStnForm } from "./IndentDialogs";
import { CancelStnDialog, EditStnDialog } from "./StnChangeDialogs";
import { PackingListPrint, StnPrint, usePrintChoice } from "./TransferPrints";
import { DiscrepancyPanel } from "@/features/stock-discrepancy/components/DiscrepancyPanel";
import {
  STN_STATUS_LABELS,
  STN_STATUS_TONES,
  STN_TAX_FORMS,
  TRANSPORT_MODE_LABELS,
  fmtCurrency,
  fmtDate,
  fmtDateTime,
  personName,
} from "../lib/indent-status";
import type { StnEdit, TransportMode } from "../types/indent.types";

const thCls = "px-3 py-2 text-left text-sm font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap";
const tdCls = "px-3 py-2 whitespace-nowrap";

/** One line of the "Changed after dispatch" list. */
function stnEditText(e: StnEdit) {
  if (e.partNumber) return `${e.partNumber} ${e.oldQuantity} → ${e.newQuantity}`;
  if (e.oldTaxForm || e.newTaxForm) return `tax form ${e.oldTaxForm ?? "—"} → ${e.newTaxForm ?? "—"}`;
  if (e.oldTransportMode || e.newTransportMode) {
    const mode = (m?: TransportMode | null) => (m ? TRANSPORT_MODE_LABELS[m] : "not recorded");
    return `transport ${mode(e.oldTransportMode)} → ${mode(e.newTransportMode)}`;
  }
  return `remarks "${e.oldRemarks ?? ""}" → "${e.newRemarks ?? ""}"`;
}

function DetailField({ label, value, wide }: { label: string; value?: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2")}>
      <p className="text-xs font-medium uppercase tracking-wider text-slate-400">{label}</p>
      <div className="mt-0.5 break-words text-sm text-slate-700">{value ?? "—"}</div>
    </div>
  );
}

/** One STN with its indents, cases, packing list cum gate pass and SRN; the receiving branch posts SRN here. */
export function StnDetail({ id }: { id: string }) {
  const { data: stn, isLoading, error } = useStn(id);
  const { user, isSuperAdmin, hasPermission } = useAuth();
  const [receiving, setReceiving] = useState(false);
  const [changing, setChanging] = useState<"cancel" | "edit" | null>(null);
  const [cancellingSrn, setCancellingSrn] = useState<{ id: string; mrnNumber: string } | null>(null);
  const cancelSrn = useCancelSrn();
  const printing = usePrintChoice<"stn" | "packing">();

  if (isLoading) {
    return <LoadingSkeleton variant="detail" />;
  }
  if (error || !stn) {
    return (
      <div className="px-4 py-10 lg:px-6">
        <Link href="/transfers/stn" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="size-4" /> Back to STNs
        </Link>
        <p className="text-sm text-red-500">STN not found, or you do not have access to it.</p>
      </div>
    );
  }

  const crossBranch = isSuperAdmin || hasPermission(INVENTORY_PERMISSIONS.INVENTORY_CROSS_BRANCH);
  const canReceive =
    (stn.status === "DISPATCHED" || stn.status === "PARTIALLY_RECEIVED") &&
    (crossBranch || user?.branchId === stn.destinationBranchId) &&
    hasPermission(INVENTORY_PERMISSIONS.TRANSFER_RECEIVE);
  // Legacy STN cancel / edit: the sender, only before the receiving branch generates any SRN.
  // Legacy SRN cancel: the receiving branch, with stock:mrn:cancel.
  const canCancelSrn =
    (crossBranch || user?.branchId === stn.destinationBranchId) && hasPermission(INVENTORY_PERMISSIONS.MRN_CANCEL);
  const canChange =
    stn.status === "DISPATCHED" &&
    stn.mrns.every((m) => m.cancelledAt) &&
    (crossBranch || user?.branchId === stn.sourceBranchId) &&
    hasPermission(INVENTORY_PERMISSIONS.TRANSFER_DISPATCH);
  const caseOf = (lineId: string) => stn.cases.filter((c) => c.lines.some((l) => l.stnLineId === lineId)).map((c) => c.caseNumber);

  return (
    <div className="px-4 py-6 lg:px-6 print:px-0 print:py-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href="/transfers/stn" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="size-4" /> Back to STNs
        </Link>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => printing.print("stn")}>
            <Printer className="size-4" /> Print STN
          </Button>
          {stn.packingList && (
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => printing.print("packing")}>
              <Printer className="size-4" /> Print packing list cum gate pass
            </Button>
          )}
          {canChange && (
            <>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setChanging("edit")}>
                <PencilLine className="size-4" /> Change
              </Button>
              <Button size="sm" variant="outline" className="gap-1.5 text-red-600" onClick={() => setChanging("cancel")}>
                <Ban className="size-4" /> Cancel STN
              </Button>
            </>
          )}
          {canReceive && (
            <Button size="sm" className="gap-1.5" onClick={() => setReceiving(true)}>
              <PackageCheck className="size-4" /> Generate SRN
            </Button>
          )}
        </div>
      </div>

      {/* On paper the formal STN or packing list cum gate pass replaces the screen view. */}
      <div className="space-y-5 print:hidden">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium uppercase tracking-wider text-slate-400">
                Stock transfer note{stn.indents.length === 0 ? " · direct" : ""}
              </p>
              <h1 className="font-mono text-xl font-semibold text-slate-800">{stn.stnNumber}</h1>
              <p className="mt-1 text-sm text-slate-500">
                {stn.sourceBranch.name} → {stn.destinationBranch.name}
              </p>
            </div>
            <StatusBadge status={STN_STATUS_LABELS[stn.status]} tone={STN_STATUS_TONES[stn.status]} />
          </div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <DetailField label="STN date" value={fmtDate(stn.documentDate)} />
            <DetailField label="Dispatched by" value={personName(stn.dispatchedBy)} />
            <DetailField label="Mode of transport" value={stn.transportMode ? TRANSPORT_MODE_LABELS[stn.transportMode] : null} />
            <DetailField label="Tax form" value={stn.taxForm ? (STN_TAX_FORMS[stn.taxForm as keyof typeof STN_TAX_FORMS] ?? stn.taxForm) : null} />
            <DetailField
              label="Qty / value"
              value={
                stn.taxAmount > 0
                  ? `${stn.totalQuantity} · ${fmtCurrency(stn.totalValue)} + VAT ${fmtCurrency(stn.taxAmount)} = ${fmtCurrency(stn.totalValue + stn.taxAmount)}`
                  : `${stn.totalQuantity} · ${fmtCurrency(stn.totalValue)}`
              }
            />
            <DetailField label="Gate pass" value={stn.packingList?.gatePassNumber} />
            {stn.legacyGatePassNumber && <DetailField label="Gate pass (legacy STN)" value={stn.legacyGatePassNumber} />}
            <DetailField label="Packing list" value={stn.packingList?.packingNumber} />
            <DetailField label="Waybill / courier" value={[stn.packingList?.waybillNumber, stn.packingList?.courierName].filter(Boolean).join(" · ") || null} />
            <DetailField
              label="Courier date / weight"
              value={
                [
                  stn.packingList?.courierDate && fmtDate(stn.packingList.courierDate),
                  stn.packingList?.consignmentWeight != null && `${stn.packingList.consignmentWeight} kg`,
                ]
                  .filter(Boolean)
                  .join(" · ") || null
              }
            />
            <DetailField
              wide
              label="Indents"
              value={
                stn.indents.length ? (
                  stn.indents.map((i, index) => (
                    <span key={i.id}>
                      {index > 0 && ", "}
                      <Link href={`/transfers/indents/${i.id}`} className="font-mono text-primary hover:underline">
                        {i.indentNumber}
                      </Link>
                    </span>
                  ))
                ) : (
                  "None (direct STN)"
                )
              }
            />
            {stn.remarks && <DetailField wide label="Remarks" value={stn.remarks} />}
          </div>
          {stn.status === "CANCELLED" && (
            <p className="mt-5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
              Cancelled by {personName(stn.cancelledBy)} on {fmtDate(stn.cancelledAt)}: {stn.cancellationReason}. The stock went back to{" "}
              {stn.sourceBranch.name}; the cases, packing list and gate pass are void.
            </p>
          )}
          {stn.edits.length > 0 && (
            <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-medium">Changed after dispatch</p>
              <ul className="mt-1 space-y-0.5">
                {stn.edits.map((e) => (
                  <li key={e.id}>
                    {fmtDateTime(e.createdAt)} · {personName(e.editedBy)}:{" "}
                    {stnEditText(e)} ({e.reason})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <p className="mb-4 text-sm font-semibold text-slate-700">Parts</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className={thCls}>Indent</th>
                  <th className={thCls}>Part no.</th>
                  <th className={thCls}>Description</th>
                  <th className={thCls}>Case</th>
                  <th className={cn(thCls, "text-right")}>Qty</th>
                  <th className={cn(thCls, "text-right")}>Rate</th>
                  <th className={cn(thCls, "text-right")}>Amount</th>
                  <th className={cn(thCls, "text-right")}>Received</th>
                  <th className={cn(thCls, "text-right")}>Damaged</th>
                  <th className={cn(thCls, "text-right")}>Short</th>
                </tr>
              </thead>
              <tbody>
                {stn.lines.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100">
                    <td className={cn(tdCls, "font-mono")}>
                      {l.indentLine ? (
                        <Link href={`/transfers/indents/${l.indentLine.indent.id}`} className="hover:underline">
                          {l.indentLine.indent.indentNumber}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className={cn(tdCls, "font-mono font-medium")}>
                      {l.part.partNumber}<PartSourceBadge flag={l.part.partFlag} />
                      {l.isAlternate && <span className="block text-xs font-normal text-purple-700">alt. for {l.requestedPart.partNumber}</span>}
                    </td>
                    <td className={cn(tdCls, "max-w-64 truncate")}>{l.part.name}</td>
                    <td className={cn(tdCls, "font-mono text-slate-500")}>{caseOf(l.id).join(", ") || "—"}</td>
                    <td className={cn(tdCls, "text-right")}>{l.quantity}</td>
                    <td className={cn(tdCls, "text-right")}>{fmtCurrency(l.unitRate)}</td>
                    <td className={cn(tdCls, "text-right")}>{fmtCurrency(l.amount)}</td>
                    <td className={cn(tdCls, "text-right", l.receivedQuantity ? "font-medium text-emerald-700" : "text-slate-300")}>{l.receivedQuantity}</td>
                    <td className={cn(tdCls, "text-right", l.damagedQuantity ? "text-red-600" : "text-slate-300")}>{l.damagedQuantity}</td>
                    <td className={cn(tdCls, "text-right", l.shortQuantity ? "text-red-600" : "text-slate-300")}>{l.shortQuantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          {stn.cases.map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
              <p className="flex items-center justify-between gap-2 font-medium text-slate-700">
                <span className="inline-flex items-center gap-1.5">
                  <Boxes className="size-4" /> Case <span className="font-mono">{c.caseNumber}</span>
                </span>
                <span className="font-normal text-slate-500">
                  {c.totalQuantity} units{c.weight ? ` · ${c.weight} kg` : ""}
                  {c.packerName ? ` · ${c.packerName}` : ""}
                </span>
              </p>
            </div>
          ))}
          {stn.mrns.map((mrn) =>
            mrn.cancelledAt ? (
              <div key={mrn.id} className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                <p>
                  <span className="text-xs font-medium uppercase tracking-wider text-red-700">Cancelled SRN</span>{" "}
                  <span className="font-mono font-semibold line-through">{mrn.mrnNumber}</span> of {fmtDateTime(mrn.receiptDate)} (
                  {mrn.totalReceived} received)
                </p>
                <p className="mt-1">
                  Cancelled {fmtDateTime(mrn.cancelledAt)}
                  {mrn.cancelledBy ? ` by ${personName(mrn.cancelledBy)}` : ""}: {mrn.cancelReason}. Its stock was taken back out and
                  the STN reopened.
                </p>
              </div>
            ) : (
            <div key={mrn.id} className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span>
                  <span className="text-xs font-medium uppercase tracking-wider text-emerald-700">SRN</span>{" "}
                  <span className="font-mono font-semibold text-emerald-900">{mrn.mrnNumber}</span>
                </span>
                <span className="text-emerald-800">
                  {fmtDateTime(mrn.receiptDate)} · {personName(mrn.receivedBy)}
                </span>
              </p>
              <p className="mt-1 text-emerald-900">
                {mrn.totalReceived} received{mrn.totalDamaged ? `, ${mrn.totalDamaged} damaged` : ""}
                {mrn.totalShort ? `, ${mrn.totalShort} short` : ""}
                {mrn.totalValue != null ? ` · ${fmtCurrency(mrn.totalValue)}` : ""}
                {mrn.roundOff && mrn.netAmount != null ? ` · round-off ${fmtCurrency(mrn.roundOff)} = ${fmtCurrency(mrn.netAmount)}` : ""}
              </p>
              <DiscrepancyPanel mrn={mrn} />
              {canCancelSrn && (
                <div className="mt-2 flex justify-end print:hidden">
                  <Button size="sm" variant="outline" className="gap-1.5 text-red-600" onClick={() => setCancellingSrn(mrn)}>
                    <Ban className="size-4" /> Cancel SRN
                  </Button>
                </div>
              )}
            </div>
            ),
          )}
        </div>
      </div>

      {printing.doc === "stn" && <StnPrint stn={stn} />}
      {printing.doc === "packing" && <PackingListPrint stn={stn} />}
      {changing === "cancel" && <CancelStnDialog stn={stn} onClose={() => setChanging(null)} />}
      {changing === "edit" && <EditStnDialog stn={stn} onClose={() => setChanging(null)} />}
      <CancelReceiptDialog
        isOpen={!!cancellingSrn}
        onClose={() => setCancellingSrn(null)}
        documentLabel={`SRN ${cancellingSrn?.mrnNumber ?? ""}`}
        description={`Use this when the SRN should never have been posted (wrong store selected, recorded twice). The SRN keeps its number and is marked cancelled, its parts are taken back out of ${stn.destinationBranch.name} stock, and STN ${stn.stnNumber} reopens so it can be received again on a new SRN. Not possible once any of its parts have been used.`}
        pending={cancelSrn.isPending}
        onConfirm={(reason, done) =>
          cancellingSrn && cancelSrn.mutate({ stnId: stn.id, srnId: cancellingSrn.id, reason }, { onSuccess: done })
        }
      />

      {receiving && (
        <ModalFame isOpen onClose={() => setReceiving(false)} title={`Receive STN ${stn.stnNumber}`}>
          <ReceiveStnForm
            stn={stn}
            receivingBranchName={stn.destinationBranch.name}
            onDone={() => setReceiving(false)}
            onCancel={() => setReceiving(false)}
          />
        </ModalFame>
      )}
    </div>
  );
}
