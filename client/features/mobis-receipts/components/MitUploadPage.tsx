"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, FileSpreadsheet, Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/headers/page-header";
import { Field, inputCls } from "@/components/forms/FormField";
import { cn } from "@/lib/utils";
import { useBranchStore } from "@/store/branch.store";
import { useFetchBranches } from "@/features/branches/hooks/useFetchBranches";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { parseMitFile, type ParsedMitFile } from "../lib/parse-mit";
import { matchPartsRequest } from "../api/mobis.api";
import { useImportMit, useMitVendorSearch } from "../hooks/use-mobis";
import { useDebounced } from "@/features/vendor-receipts/components/ReceiptLinesEditor";
import { RECEIVED_MODE_LABELS, fmtNaira, fmtPrice, isCpd } from "../lib/mobis-labels";
import { useQuery } from "@tanstack/react-query";
import { MOBIS_PRICING_KEY, getMobisPricing } from "@/features/finance/api/mobis-pricing.api";
import type { MitVendor, PartMatch, ReceivedMode } from "../types/mobis.types";

const thCls = "px-3 py-2 text-left text-sm font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap";
const tdCls = "px-3 py-2 whitespace-nowrap";
const today = () => new Date().toISOString().slice(0, 10);

/**
 * The MIT's vendor: Mobis unless changed. Legacy CPD also took foreign suppliers' invoices on the MIT (China Dong Feng,
 * G.I.T, Kia Motors Corp, Sparemate, Duckworth); import vendors are listed first.
 */
function MitVendorField({ value, onChange }: { value: MitVendor | null; onChange: (vendor: MitVendor | null) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);
  const query = useMitVendorSearch(debounced, open);
  if (!open)
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
        <span className="truncate">
          {value && !value.isMobis ? value.name : "Mobis"}
          {value?.code && !value.isMobis && <span className="ml-2 font-mono text-xs text-muted-foreground">{value.code}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {value && !value.isMobis && (
            <button type="button" aria-label="Back to Mobis" className="rounded p-0.5 text-muted-foreground hover:bg-muted" onClick={() => onChange(null)}>
              <X className="size-4" />
            </button>
          )}
          <button type="button" className="text-xs text-blue-700 hover:underline" onClick={() => setOpen(true)}>
            Change
          </button>
        </span>
      </div>
    );
  return (
    <div className="grid gap-1">
      <input
        className={inputCls}
        value={search}
        autoFocus
        placeholder="Search vendors by name or code"
        aria-label="Search vendors"
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      />
      {query.isError ? (
        <p role="alert" className="text-xs text-destructive">Vendor search failed.</p>
      ) : query.data && query.data.length === 0 ? (
        <p className="text-xs text-muted-foreground">No vendors found. Add a party with Vendor status first.</p>
      ) : (
        <ul className="max-h-40 overflow-y-auto rounded-md border" aria-label="Vendors">
          {query.data?.map((vendor) => (
            <li key={vendor.id}>
              <button
                type="button"
                className="w-full border-b px-3 py-1.5 text-left text-sm last:border-0 hover:bg-muted/50"
                onClick={() => {
                  onChange(vendor.isMobis ? null : vendor);
                  setOpen(false);
                  setSearch("");
                }}
              >
                {vendor.name}
                {vendor.code && <span className="ml-2 font-mono text-xs text-muted-foreground">{vendor.code}</span>}
                {vendor.vendorType?.trim().toUpperCase() === "IMP" && <span className="ml-2 text-xs text-muted-foreground">import</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="justify-self-start text-xs text-slate-500 hover:underline" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </div>
  );
}
const ACCEPTED_EXTENSIONS = [".xls", ".xlsx", ".csv", ".txt", ".tsv"];

/** Legacy Part Purchase > MIT > Add, with the invoice file read in the browser and previewed before saving. */
export function MitUploadPage() {
  const router = useRouter();
  const importMit = useImportMit();
  const fileRef = useRef<HTMLInputElement>(null);
  const { user } = useAuth();
  useFetchBranches();
  const branches = useBranchStore((s) => s.branches);

  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ParsedMitFile | null>(null);
  const [parseError, setParseError] = useState("");
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [matches, setMatches] = useState<PartMatch[] | null>(null);
  const [matchFailed, setMatchFailed] = useState(false);

  const [vendor, setVendor] = useState<MitVendor | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  // Finance sets the rate (Finance → Mobis pricing); the store only sees it.
  const pricing = useQuery({ queryKey: MOBIS_PRICING_KEY, queryFn: getMobisPricing });
  const [physicalReceiptDate, setPhysicalReceiptDate] = useState(today());
  const [receivedMode, setReceivedMode] = useState<ReceivedMode | "">("");
  const [branchId, setBranchId] = useState("");
  const [remarks, setRemarks] = useState("");
  const [ignoreMissing, setIgnoreMissing] = useState(false);

  // Mobis stock is received at CPD; default to it, else to the user's own branch.
  useEffect(() => {
    if (branchId || branches.length === 0) return;
    setBranchId(branches.find(isCpd)?.id ?? user?.branchId ?? "");
  }, [branches, branchId, user?.branchId]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setReading(true);
    setParseError("");
    setParsed(null);
    setMatches(null);
    setMatchFailed(false);
    setIgnoreMissing(false);
    setFileName(file.name);
    try {
      const result = await parseMitFile(file);
      setParsed(result);
      setInvoiceNumber(result.invoiceNumber);
      try {
        setMatches(await matchPartsRequest(result.lines.map((l) => l.partNumber)));
      } catch {
        // The server still checks every part on save; the preview just cannot mark new parts.
        setMatchFailed(true);
        setMatches([]);
      }
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "The file could not be read.");
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  // The input's accept attribute only filters the file dialog, so dropped files are checked here.
  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (reading) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const name = file.name.toLowerCase();
    if (!ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
      setParseError(`${file.name} is not a supported file. Use ${ACCEPTED_EXTENSIONS.join(", ")}.`);
      return;
    }
    onFile(file);
  }

  function clearFile() {
    setParsed(null);
    setMatches(null);
    setIgnoreMissing(false);
    setFileName("");
    setParseError("");
    setInvoiceNumber("");
  }

  const matchByNumber = useMemo(() => new Map((matches ?? []).map((m) => [m.partNumber, m.part])), [matches]);
  const missingParts = matchFailed ? [] : (matches ?? []).filter((m) => !m.part).map((m) => m.partNumber);
  const newParts = missingParts.length;
  const rate = pricing.data?.conversionRate ?? 0;
  const totals = useMemo(() => {
    const lines = parsed?.lines ?? [];
    return {
      qty: lines.reduce((s, l) => s + l.quantity, 0),
      amount: lines.reduce((s, l) => s + l.amount, 0),
      cases: new Set(lines.map((l) => l.caseNumber).filter(Boolean)).size,
    };
  }, [parsed]);

  const errors: string[] = [];
  if (!parsed) errors.push("Choose the Mobis invoice file");
  if (!invoiceNumber.trim()) errors.push("Enter the invoice number");
  if (!(rate > 0)) errors.push(pricing.isError ? "The conversion rate could not be loaded" : "Loading the conversion rate");
  if (!receivedMode) errors.push("Choose the received mode");
  if (!branchId) errors.push("Choose the receiving branch");
  if (newParts > 0 && !ignoreMissing) errors.push(`${newParts} part(s) are not in Part Master: proceed without them, or abort`);

  function save() {
    if (!parsed || errors.length) return;
    importMit.mutate(
      {
        destinationBranchId: branchId,
        vendorId: vendor && !vendor.isMobis ? vendor.id : undefined,
        invoiceNumber: invoiceNumber.trim(),
        invoiceDate: invoiceDate || undefined,
        physicalReceiptDate: physicalReceiptDate || undefined,
        receivedMode: receivedMode as ReceivedMode,
        remarks: remarks.trim() || undefined,
        sourceFileName: fileName,
        ignoreMissingParts: ignoreMissing,
        lines: parsed.lines.map((l) => ({
          orderNumber: l.orderNumber || undefined,
          lineNumber: l.lineNumber || undefined,
          partNumber: l.partNumber,
          partName: l.partName || undefined,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          amount: l.amount,
          caseNumber: l.caseNumber || undefined,
          intRef: l.intRef || undefined,
          weight: l.weight ?? undefined,
          hsCode: l.hsCode || undefined,
        })),
      },
      { onSuccess: (mit) => router.push(`/inventory/mit/${mit.id}`) },
    );
  }

  return (
    <div className="flex flex-col gap-5 p-4 lg:p-6">
      <Link href="/inventory/mit" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
        <ArrowLeft className="size-4" /> Back to MIT
      </Link>
      <PageHeader title="Upload MIT" description="Import a vendor invoice file in MIT format (Mobis unless you change the vendor). Nothing is saved until you click Save." />

      {/* ── File ── */}
      <div
        className={cn(
          "rounded-xl border border-slate-200 bg-white p-6 transition-colors",
          dragging && "border-primary bg-primary/5",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          // Ignore leave events fired when moving over child elements.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        <input
          ref={fileRef}
          type="file"
          accept=".xls,.xlsx,.csv,.txt,.tsv"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        {!fileName ? (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className={cn(
              "flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-slate-300 py-10 text-sm text-slate-500 hover:border-primary hover:text-primary",
              dragging && "border-primary text-primary",
            )}
          >
            <Upload className="size-6" />
            <span className="font-medium">
              {dragging ? "Drop the file to read it" : "Choose the Mobis invoice file, or drag it here"}
            </span>
            <span className="text-xs">.xls, .xlsx, .csv or tab-separated text in MIT format</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm">
              {reading ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4 text-emerald-600" />}
              <span className="font-medium">{fileName}</span>
              {parsed && (
                <span className="text-slate-500">
                  · {parsed.lines.length} line(s), {totals.qty} unit(s), {totals.cases} case(s)
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                Choose another file
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={clearFile} aria-label="Remove file">
                <X className="size-4" />
              </Button>
            </div>
          </div>
        )}
        {parseError && <p className="mt-3 text-sm text-red-600">{parseError}</p>}
        {parsed && parsed.problems.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <p className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="size-4" /> {parsed.problems.length} row(s) could not be read and will be left out:
            </p>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {parsed.problems.slice(0, 8).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ── Header ── */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Vendor">
            <MitVendorField value={vendor} onChange={setVendor} />
          </Field>
          <Field label="Invoice no.">
            <input className={cn(inputCls, "font-mono")} value={invoiceNumber} maxLength={40} onChange={(e) => setInvoiceNumber(e.target.value)} />
          </Field>
          <Field label="Invoice date (optional)">
            <input type="date" className={inputCls} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </Field>
          <Field label="Conversion rate (set by Finance)">
            <input className={cn(inputCls, "bg-slate-50")} value={rate ? rate.toLocaleString("en-NG") : "…"} readOnly title="Finance sets the Mobis conversion rate under Finance → Mobis pricing" />
          </Field>
          <Field label="Material physical receipt date">
            <input type="date" className={inputCls} value={physicalReceiptDate} onChange={(e) => setPhysicalReceiptDate(e.target.value)} />
          </Field>
          <Field label="Received mode">
            <select className={inputCls} value={receivedMode} onChange={(e) => setReceivedMode(e.target.value as ReceivedMode)}>
              <option value="">Choose</option>
              {Object.entries(RECEIVED_MODE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Receiving branch">
            <select className={inputCls} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Choose</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Remarks (optional)">
            <input className={inputCls} value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
        </div>
      </div>

      {/* ── Preview ── */}
      {parsed && (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold text-slate-700">Invoice lines</p>
            <p className="text-sm text-slate-600">
              Total {fmtPrice(totals.amount)}
              {rate > 0 && <span className="text-slate-400"> · {fmtNaira(totals.amount * rate)} at {rate}</span>}
            </p>
          </div>
          {newParts > 0 && (
            <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4" /> {newParts} part(s) in this file are not in Part Master
              </p>
              <p className="mt-1 break-words">{missingParts.join(", ")}</p>
              <p className="mt-2">
                Parts are never created from an invoice. Proceed and these lines are left off the MIT (and their stock is not
                received), or abort, add the parts to Part Master, then upload the file again.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" variant={ignoreMissing ? "default" : "outline"} onClick={() => setIgnoreMissing(true)}>
                  {ignoreMissing ? "Proceeding without them" : "Proceed without them"}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={clearFile}>
                  Abort upload
                </Button>
              </div>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className={thCls}>Order no.</th>
                  <th className={thCls}>L / I</th>
                  <th className={thCls}>Part no.</th>
                  <th className={thCls}>Part name</th>
                  <th className={cn(thCls, "text-right")}>Qty</th>
                  <th className={cn(thCls, "text-right")}>Unit price</th>
                  <th className={cn(thCls, "text-right")}>Amount</th>
                  <th className={thCls}>Case no.</th>
                  <th className={thCls}>Weight</th>
                  <th className={thCls}>HS code</th>
                  <th className={thCls}>Part Master</th>
                </tr>
              </thead>
              <tbody>
                {parsed.lines.map((l) => {
                  const known = matchByNumber.get(l.partNumber);
                  return (
                    <tr key={l.row} className="border-t border-slate-100">
                      <td className={cn(tdCls, "font-mono text-sm")}>{l.orderNumber}</td>
                      <td className={cn(tdCls, "font-mono text-sm")}>{l.lineNumber}</td>
                      <td className={cn(tdCls, "font-mono text-sm font-medium")}>{l.partNumber}</td>
                      <td className={cn(tdCls, "max-w-64 truncate")}>{l.partName}</td>
                      <td className={cn(tdCls, "text-right")}>{l.quantity}</td>
                      <td className={cn(tdCls, "text-right")}>{fmtPrice(l.unitPrice)}</td>
                      <td className={cn(tdCls, "text-right")}>{fmtPrice(l.amount)}</td>
                      <td className={cn(tdCls, "font-mono text-sm")}>{l.caseNumber}</td>
                      <td className={tdCls}>{l.weight ?? ""}</td>
                      <td className={tdCls}>{l.hsCode}</td>
                      <td className={tdCls}>
                        {matchFailed ? (
                          <span className="text-sm text-slate-400">Not checked</span>
                        ) : matches === null ? (
                          <Loader2 className="size-3.5 animate-spin text-slate-400" />
                        ) : known ? (
                          <span className={cn("text-sm", known.partStatus === "BLOCKED" ? "text-red-600" : "text-emerald-700")}>
                            {known.partStatus === "BLOCKED" ? "Exists (blocked)" : "Exists"}
                          </span>
                        ) : (
                          <span className="text-sm font-medium text-blue-700">Not in Part Master</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Save ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm text-slate-500">{errors.length ? errors.join(" · ") : "Ready to save. The MIT will then be checked and posted with an MRN."}</p>
        <Button type="button" disabled={errors.length > 0 || importMit.isPending || reading} onClick={save} className="gap-1.5">
          {importMit.isPending ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
          Save MIT
        </Button>
      </div>
    </div>
  );
}
