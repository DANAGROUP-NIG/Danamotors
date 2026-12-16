"use client";
import { PartSourceBadge } from "@/features/inventory/components/PartNumber";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import ModalFame from "@/components/modals/ModalFame";
import { Field, inputCls } from "@/components/forms/FormField";
import { NumberInput } from "@/components/forms/NumberInput";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { DocumentPrintHeader, PrintDocument, PrintSignatures } from "@/components/print/DocumentPrintHeader";
import { CaseSplitter, NO_SPLIT, StaffNameInput, caseSplitPlan, type CaseRow } from "@/features/stock-transfers/components/CaseSplitter";
import { roundQty } from "@/lib/quantity";
import { cn } from "@/lib/utils";
import { usePackCounterSale } from "../hooks/use-part-sale";
import { TRANSPORT_MODE_LABELS, customerAddress, customerName, fmtDate } from "../lib/part-sale-format";
import { printDate } from "./CounterSalePrint";
import type { CounterSale, TransportMode } from "../types/part-sale.types";

const thCls = "px-3 py-2 text-left text-sm font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap";
const tdCls = "px-3 py-2 whitespace-nowrap";
const th = "border border-black px-1.5 py-1 text-left font-semibold";
const td = "border border-black px-1.5 py-0.5 align-top";

/** What is still on the bill to pack: billed less returned, part lines only. */
export function packableLines(sale: CounterSale) {
  return sale.invoice.lines
    .map((l) => ({ line: l, quantity: roundQty(l.quantity - l.returnedQuantity) }))
    .filter((x) => x.line.partId && x.quantity > 0);
}

/**
 * Legacy Case Creation + Packing List Cum Gate Pass for Counter Sale: pack a billed sale into cases (one, or split
 * part by part) and record how it leaves. The packing list gets its own gate pass number.
 */
export function PackDialog({ sale, onClose }: { sale: CounterSale; onClose: () => void }) {
  const pack = usePackCounterSale(sale.id);
  const packable = packableLines(sale);
  const rows: CaseRow[] = packable.map(({ line, quantity }) => ({
    key: line.id,
    label: (
      <>
        {line.part?.partNumber}<PartSourceBadge flag={line.part?.partFlag} />
        <span className="ml-2 font-sans text-slate-500">{line.description}</span>
      </>
    ),
    quantity,
  }));
  const [split, setSplit] = useState(NO_SPLIT);
  const [mode, setMode] = useState<TransportMode | "">(sale.transportMode ?? "");
  const [courierName, setCourierName] = useState(sale.transporter ?? "");
  const [waybillNumber, setWaybillNumber] = useState("");
  const [courierDate, setCourierDate] = useState("");
  const [weight, setWeight] = useState<number | null>(null);
  const [packerName, setPackerName] = useState("");
  const [remarks, setRemarks] = useState("");
  const plan = caseSplitPlan(split, rows);

  const submit = () =>
    pack.mutate(
      {
        transportMode: mode || undefined,
        courierName: courierName.trim() || undefined,
        waybillNumber: waybillNumber.trim() || undefined,
        courierDate: courierDate || undefined,
        consignmentWeight: weight ?? undefined,
        packerName: packerName.trim() || undefined,
        remarks: remarks.trim() || undefined,
        cases: plan.cases?.map((c) => ({ weight: c.weight, lines: c.lines.map((l) => ({ invoiceLineId: l.key, quantity: l.quantity })) })),
      },
      { onSuccess: onClose },
    );

  return (
    <ModalFame isOpen onClose={onClose} title={`Pack bill ${sale.invoice.invoiceNumber} into cases`} size="wide">
      <div className="grid gap-4">
        <p className="text-sm text-slate-600">
          Every part still on the bill goes into a case. The packing list cum gate pass gets its own gate pass number. Stock does
          not change: it left with the bill.
        </p>
        <CaseSplitter rows={rows} value={split} onChange={setSplit} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Packed by">
            <StaffNameInput branchId={sale.branchId} value={packerName} onChange={setPackerName} />
          </Field>
          <Field label="Despatch mode">
            <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as TransportMode | "")}>
              <option value="">Not stated</option>
              {Object.entries(TRANSPORT_MODE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Courier / transporter">
            <input className={inputCls} maxLength={60} value={courierName} onChange={(e) => setCourierName(e.target.value)} />
          </Field>
          <Field label="Waybill no.">
            <input className={inputCls} maxLength={30} value={waybillNumber} onChange={(e) => setWaybillNumber(e.target.value)} />
          </Field>
          <Field label="Courier date (default today)">
            <input type="date" className={inputCls} value={courierDate} onChange={(e) => setCourierDate(e.target.value)} />
          </Field>
          <Field label="Consignment weight, kg (default: the cases' weights)">
            <NumberInput min={0} step="0.1" className={inputCls} value={weight} onValueChange={setWeight} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Remarks">
              <input className={inputCls} maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </Field>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button disabled={!!plan.error || rows.length === 0 || pack.isPending} onClick={submit}>
            {pack.isPending ? "Packing…" : "Pack and make packing list"}
          </Button>
        </div>
      </div>
    </ModalFame>
  );
}

const despatchOf = (sale: CounterSale) => {
  const p = sale.packingList;
  return [
    p?.dispatchMode && TRANSPORT_MODE_LABELS[p.dispatchMode],
    p?.courierName && `Courier: ${p.courierName}`,
    p?.waybillNumber && `Waybill: ${p.waybillNumber}`,
  ].filter(Boolean);
};

/** The packed cases on screen: each case and what it holds. */
export function SaleCasesSection({ sale }: { sale: CounterSale }) {
  const packing = sale.packingList;
  if (!packing) return null;
  const lineOf = (id: string) => sale.invoice.lines.find((l) => l.id === id);
  const despatch = despatchOf(sale);
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-slate-700">
          Cases and packing list <span className="ml-1 font-mono">{packing.packingNumber}</span>
        </p>
        <StatusBadge status={packing.status === "CANCELLED" ? "Cancelled" : "Packed"} tone={packing.status === "CANCELLED" ? "red" : "emerald"} />
      </div>
      <p className="mb-3 text-sm text-slate-600">
        Gate pass <span className="font-mono">{packing.gatePassNumber ?? "—"}</span> · {fmtDate(packing.packingDate)}
        {packing.createdBy ? ` · ${packing.createdBy.firstName} ${packing.createdBy.lastName}` : ""}
        {despatch.length > 0 ? ` · ${despatch.join(" · ")}` : ""}
        {packing.consignmentWeight ? ` · ${packing.consignmentWeight} kg` : ""}
        {packing.remarks ? ` · ${packing.remarks}` : ""}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className={thCls}>Case</th>
              <th className={thCls}>Part no.</th>
              <th className={thCls}>Description</th>
              <th className={cn(thCls, "text-right")}>Qty</th>
            </tr>
          </thead>
          {sale.cases.map((c) => (
            <tbody key={c.id}>
              <tr className="border-t border-slate-200 bg-slate-50/50">
                <td className={cn(tdCls, "font-mono font-medium")} colSpan={3}>
                  {c.caseNumber}
                  <span className="ml-3 font-sans font-normal text-slate-500">
                    {c.lines.length} item(s){c.packerName ? ` · packed by ${c.packerName}` : ""}
                    {c.weight ? ` · ${c.weight} kg` : ""}
                  </span>
                </td>
                <td className={cn(tdCls, "text-right font-medium")}>{c.totalQuantity}</td>
              </tr>
              {c.lines.map((cl) => {
                const line = lineOf(cl.invoiceLineId);
                return (
                  <tr key={cl.id} className="border-t border-slate-100">
                    <td className={tdCls} />
                    <td className={cn(tdCls, "font-mono")}>{line?.part?.partNumber ?? ""}</td>
                    <td className={cn(tdCls, "max-w-64 truncate")}>{line?.description ?? ""}</td>
                    <td className={cn(tdCls, "text-right")}>{cl.quantity}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}

/** Legacy Packing List Cum Gate Pass for Counter Sale, as printed: security checks the gate pass at the gate. */
export function CounterSalePackingListPrint({ sale }: { sale: CounterSale }) {
  const packing = sale.packingList;
  if (!packing) return null;
  const { invoice } = sale;
  const cancelled = packing.status === "CANCELLED";
  const lineOf = (id: string) => invoice.lines.find((l) => l.id === id);
  const despatch = despatchOf(sale);
  const units = roundQty(sale.cases.reduce((s, c) => s + c.totalQuantity, 0));
  const items = new Set(sale.cases.flatMap((c) => c.lines.map((l) => l.invoiceLineId))).size;
  return (
    <PrintDocument>
      <DocumentPrintHeader
        branch={sale.branch}
        title={`Packing list cum gate pass${cancelled ? " (cancelled)" : ""}`}
        fields={[
          { label: "Gate pass", value: packing.gatePassNumber },
          { label: "Packing no.", value: packing.packingNumber },
          { label: "Date", value: printDate(packing.packingDate) },
          { label: "Courier date", value: printDate(packing.courierDate ?? packing.packingDate) },
          { label: "Bill no.", value: invoice.invoiceNumber },
        ]}
      />

      <section className="mt-3 grid grid-cols-2 gap-4">
        <div>
          <p className="text-xs uppercase">Consigned to</p>
          <p className="font-semibold">
            {customerName(invoice.customer)}
            {invoice.customer.code && <span className="ml-2 font-mono font-normal">({invoice.customer.code})</span>}
          </p>
          {customerAddress(invoice.customer) && <p>{customerAddress(invoice.customer)}</p>}
          {invoice.customer.phoneNumber && <p>Tel: {invoice.customer.phoneNumber}</p>}
        </div>
        <div>
          {despatch.length > 0 && <p>{despatch.join(" · ")}</p>}
          <p>
            {sale.cases.length} case(s), {units} unit(s)
            {packing.consignmentWeight ? `, ${packing.consignmentWeight} kg` : ""}
          </p>
          <p>Bill date: {printDate(invoice.issuedDate)}</p>
        </div>
      </section>

      {cancelled && (
        <p className="mt-2 border border-black px-2 py-1 font-semibold">
          Void: bill {invoice.invoiceNumber} was cancelled {printDate(invoice.cancelledAt)}. This gate pass is not valid.
        </p>
      )}

      <table className="mt-3 w-full border-collapse">
        <thead>
          <tr>
            <th className={th}>Case no.</th>
            <th className={th}>Part no.</th>
            <th className={th}>Description</th>
            <th className={th}>UOM</th>
            <th className={`${th} text-right`}>Qty</th>
          </tr>
        </thead>
        {sale.cases.map((c) => (
          <tbody key={c.id} className="break-inside-avoid">
            <tr className="font-semibold">
              <td className={`${td} font-mono`} colSpan={3}>
                Case {c.caseNumber}
                <span className="ml-3 font-normal">
                  {c.lines.length} item(s){c.packerName ? ` · packed by ${c.packerName}` : ""}
                  {c.weight ? ` · ${c.weight} kg` : ""}
                </span>
              </td>
              <td className={td} />
              <td className={`${td} text-right`}>{c.totalQuantity}</td>
            </tr>
            {c.lines.map((cl) => {
              const line = lineOf(cl.invoiceLineId);
              return (
                <tr key={cl.id}>
                  <td className={td} />
                  <td className={`${td} font-mono`}>{line?.part?.partNumber ?? ""}</td>
                  <td className={td}>{line?.part?.name ?? line?.description ?? ""}</td>
                  <td className={td}>{line?.part?.uom ?? ""}</td>
                  <td className={`${td} text-right`}>{cl.quantity}</td>
                </tr>
              );
            })}
          </tbody>
        ))}
        <tbody>
          <tr className="font-semibold">
            <td className={td} colSpan={4}>
              Total: {sale.cases.length} case(s), {items} item(s)
            </td>
            <td className={`${td} text-right`}>{units}</td>
          </tr>
        </tbody>
      </table>

      {packing.remarks && <p className="mt-2">Remarks: {packing.remarks}</p>}
      <PrintSignatures labels={["Packed by", "Security (gate)", "Driver / courier", "Received by"]} />
    </PrintDocument>
  );
}
