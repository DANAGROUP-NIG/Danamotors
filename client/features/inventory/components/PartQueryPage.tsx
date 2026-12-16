"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BookOpen, Boxes, Building2, GitBranch, Loader2, LogOut, PackagePlus, RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/headers/page-header";
import { inputCls } from "@/components/forms/FormField";
import { cn } from "@/lib/utils";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { INVENTORY_PERMISSIONS } from "@/features/auth/roles";
import { useBranchStore } from "@/store/branch.store";
import { useFetchBranches } from "@/features/branches/hooks/useFetchBranches";
import { usePartQuery } from "../hooks/use-parts";
import { useCreatePartFromCatalogue } from "../hooks/use-part-mutations";
import { PART_TYPE_LABELS } from "../lib/part-codes";
import { PartSourceBadge } from "./PartNumber";
import { PartStatusBadge, fmtNaira } from "./PartStatusBadge";
import type { PartCatalogueItem, PartQueryAlternateRow, PartQueryRow, SimilarPart } from "../types/inventory.types";
import { SimilarPartsList } from "./SimilarPartsWarning";

const thCls = "px-3 py-2 text-left text-sm font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap";
const tdCls = "px-3 py-2 whitespace-nowrap";

function errorMessage(error: unknown) {
  const data = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
  if (data?.status === 404) return data.data?.message ?? "Part not found.";
  return data?.data?.message ?? "Could not run the part query.";
}

function Grid({ icon, title, subtitle, children }: { icon: ReactNode; title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          {icon}
          {title}
        </div>
        {subtitle && <p className="text-sm text-slate-400">{subtitle}</p>}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}

/** Columns shared by all three grids, after the leading identity columns. */
function StockCells({ r }: { r: PartQueryRow }) {
  return (
    <>
      <td className={tdCls}>{r.partFlag}</td>
      <td className={tdCls}>{r.taxable ? "Yes" : "No"}</td>
      <td className={cn(tdCls, "text-right font-medium", r.currentStock > 0 ? "text-slate-800" : "text-slate-400")}>
        {r.currentStock}
      </td>
      <td className={cn(tdCls, "text-slate-600")}>{r.location ?? ""}</td>
      <td className={cn(tdCls, "text-slate-600")}>{r.binCard ?? ""}</td>
      <td className={cn(tdCls, "text-right")}>{(r.dealerRate != null ? fmtNaira(r.dealerRate) : "—")}</td>
      <td className={cn(tdCls, "text-right")}>{r.retailRate != null ? fmtNaira(r.retailRate) : "—"}</td>
      <td className={cn(tdCls, "text-right", r.qtyBlocked > 0 ? "font-medium text-amber-700" : "text-slate-400")}>
        {r.qtyBlocked}
      </td>
    </>
  );
}

const STOCK_HEADERS = (
  <>
    <th className={thCls}>Flag</th>
    <th className={thCls}>Taxable</th>
    <th className={cn(thCls, "text-right")}>Curr stock</th>
    <th className={thCls}>Location</th>
    <th className={thCls}>Bin card</th>
    <th className={cn(thCls, "text-right")}>Dealer rate</th>
    <th className={cn(thCls, "text-right")}>Retail rate</th>
    <th className={cn(thCls, "text-right")}>Qty blocked</th>
  </>
);

function StoreRows({ rows, empty }: { rows: PartQueryRow[]; empty: string }) {
  if (rows.length === 0) {
    return (
      <tr>
        <td colSpan={9} className="px-3 py-6 text-sm text-muted-foreground">
          {/* Sticky so the message stays in view when the wide table scrolls on phones. */}
          <span className="sticky left-3">{empty}</span>
        </td>
      </tr>
    );
  }
  return (
    <>
      {rows.map((r) => (
        <tr key={r.branchId} className="border-t border-slate-100">
          <td className={cn(tdCls, "font-medium text-slate-700")}>
            {r.branchName}
            {r.branchCode && <span className="ml-1.5 text-sm text-slate-400">{r.branchCode}</span>}
          </td>
          <StockCells r={r} />
        </tr>
      ))}
    </>
  );
}

function AlternateRows({ rows }: { rows: PartQueryAlternateRow[] }) {
  if (rows.length === 0) {
    return (
      <tr>
        <td colSpan={11} className="px-3 py-6 text-sm text-muted-foreground">
          <span className="sticky left-3">This part has no alternates.</span>
        </td>
      </tr>
    );
  }
  return (
    <>
      {rows.map((r) => (
        <tr key={`${r.partId}-${r.branchId}`} className="border-t border-slate-100">
          <td className={tdCls}>
            <Link href={`/part-master/${r.partId}`} className="font-mono text-sm font-medium text-primary hover:underline">
              {r.partNumber}
            </Link>
            {r.partStatus === "BLOCKED" && <span className="ml-1.5 text-sm text-red-600">blocked</span>}
          </td>
          <td className={cn(tdCls, "max-w-56 truncate text-slate-600")}>{r.description}</td>
          <td className={cn(tdCls, "text-slate-700")}>{r.branchName}</td>
          <StockCells r={r} />
        </tr>
      ))}
    </>
  );
}

/**
 * Legacy Part Enquiry: the part is in the Mobis catalogue but not in Part Master, so it has no stock
 * yet. Create part copies the catalogue row into Part Master; the query then shows the usual grids.
 */
function CatalogueResult({ item, similar, canCreate }: { item: PartCatalogueItem; similar: SimilarPart[]; canCreate: boolean }) {
  const createPart = useCreatePartFromCatalogue();
  // Part Master may already hold this number in another form ("0K566 12121"): creating it would split the stock.
  const [confirmedDifferent, setConfirmedDifferent] = useState(false);
  const held = similar.length > 0 && !confirmedDifferent;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-lg font-semibold text-slate-800">{item.partNumber}</p>
          <p className="text-sm text-slate-500">{item.name}</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-sm font-medium text-blue-700">
          <BookOpen className="size-3.5" /> Mobis catalogue
        </span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Flag", item.partFlag],
          ["Type", PART_TYPE_LABELS[item.partType] ?? item.partType],
          ["Part category", item.priceCategoryCode ?? "—"],
          ["UOM", item.uom],
          ["Dealer rate", (item.dealerRate != null ? fmtNaira(item.dealerRate) : "—")],
          ["Retail rate", item.retailRate != null ? fmtNaira(item.retailRate) : "—"],
        ].map(([label, value]) => (
          <div key={label}>
            <p className="text-sm font-medium uppercase tracking-wider text-slate-400">{label}</p>
            <p className="mt-0.5 text-slate-700">{value}</p>
          </div>
        ))}
      </div>
      <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-medium">
          {similar.length
            ? "This exact number is not in Part Master, but the same part may be there in another form (below)."
            : "This part is not in Part Master, so no branch holds stock of it."}
        </p>
        {similar.length > 0 && (
          <div className="mt-3">
            <SimilarPartsList
              similar={similar}
              partNumber={item.partNumber}
              confirmed={confirmedDifferent}
              onConfirmedChange={canCreate ? setConfirmedDifferent : undefined}
            />
          </div>
        )}
        {canCreate ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              className="gap-1.5"
              disabled={createPart.isPending || held}
              onClick={() =>
                createPart.mutate({ partNumber: item.partNumber, confirmDifferentPart: confirmedDifferent || undefined })
              }
            >
              {createPart.isPending ? <Loader2 className="size-4 animate-spin" /> : <PackagePlus className="size-4" />}
              Create part
            </Button>
            <p className="text-amber-800">
              The name, flag, type, unit, part category and rates are copied from the catalogue. Complete the rest in
              Part Master.
            </p>
          </div>
        ) : (
          <p className="mt-1">Ask someone who can create parts to add it to Part Master.</p>
        )}
      </div>
    </div>
  );
}

/** Not in Part Master as typed, but held there in another form: offer those parts to query instead. */
function SimilarResult({ typed, similar }: { typed: string; similar: SimilarPart[] }) {
  return (
    <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
      <p className="font-medium">
        <span className="font-mono">{typed}</span> is not in Part Master as typed, but Part Master has the same letters
        and digits with different spaces, hyphens or case:
      </p>
      <ul className="grid gap-1">
        {similar.map((p) => (
          <li key={p.id}>
            <Link
              href={`/inventory/part-query?part=${encodeURIComponent(p.partNumber)}`}
              className="font-mono font-medium text-primary underline-offset-2 hover:underline"
            >
              {p.partNumber}
            </Link>{" "}
            <span className="text-amber-800">
              {p.name}
              {p.partFlag ? ` · flag ${p.partFlag}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-amber-800">Choose one to see its stock. It is not in the Mobis catalogue either.</p>
    </div>
  );
}

export function PartQueryPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialPart = searchParams.get("part") ?? "";
  // A part flag: one of the number's source records (they share the main part's number). None = the main part.
  const source = searchParams.get("source") ?? undefined;
  const { user, isSuperAdmin, hasPermission } = useAuth();
  const crossBranch = isSuperAdmin || hasPermission(INVENTORY_PERMISSIONS.INVENTORY_CROSS_BRANCH);
  const branches = useBranchStore((s) => s.branches);
  const activeBranch = useBranchStore((s) => s.activeBranch);
  useFetchBranches(crossBranch);

  const [input, setInput] = useState(initialPart);
  const [submitted, setSubmitted] = useState(initialPart);
  // Follow ?part= when a link on this page (a similar part) changes it.
  useEffect(() => {
    setInput(initialPart);
    setSubmitted(initialPart);
  }, [initialPart]);
  const [homeBranchId, setHomeBranchId] = useState<string>("");

  // Cross-branch users default to their own branch, else the branch selected elsewhere in the app.
  useEffect(() => {
    if (crossBranch && !homeBranchId) setHomeBranchId(user?.branchId ?? activeBranch?.id ?? "");
  }, [crossBranch, homeBranchId, user?.branchId, activeBranch?.id]);

  const { data, isFetching, error, isError } = usePartQuery(submitted, crossBranch ? homeBranchId || undefined : undefined, source);

  function show(e?: FormEvent) {
    e?.preventDefault();
    const value = input.trim();
    setSubmitted(value);
    router.replace(value ? `/inventory/part-query?part=${encodeURIComponent(value)}` : "/inventory/part-query");
  }

  function reset() {
    setInput("");
    setSubmitted("");
    router.replace("/inventory/part-query");
  }

  // Only top-level branches can be a home premises.
  const premisesChoices = branches.filter((b) => !b.parentBranchId);
  const premisesName = data?.source === "PART_MASTER" ? data.premises[0]?.name : undefined;

  return (
    <div className="flex flex-col gap-5 p-4 lg:p-6">
      <PageHeader
        title="Part Query"
        description="Where a part is held, how much, and at what dealer and retail rate, including alternates and other branches. A part not in Part Master is looked up in the Mobis catalogue and can be created from it."
      />

      <form onSubmit={show} className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-56 flex-1 gap-1.5">
            <span className="text-sm font-semibold">Part no.</span>
            <input
              className={cn(inputCls, "font-mono")}
              placeholder="e.g. 2630035505"
              value={input}
              autoFocus
              onChange={(e) => setInput(e.target.value.toUpperCase())}
            />
          </label>
          {crossBranch && (
            <label className="grid w-60 gap-1.5">
              <span className="text-sm font-semibold">Query from</span>
              <select className={inputCls} value={homeBranchId} onChange={(e) => setHomeBranchId(e.target.value)}>
                <option value="">No home branch (all branches)</option>
                {premisesChoices.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex gap-2">
            <Button type="submit" className="gap-1.5" disabled={!input.trim() || isFetching}>
              {isFetching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              Show
            </Button>
            <Button type="button" variant="outline" className="gap-1.5" onClick={reset}>
              <RotateCcw className="size-4" /> Reset
            </Button>
            <Button type="button" variant="ghost" className="gap-1.5" onClick={() => router.push("/part-master")}>
              <LogOut className="size-4" /> Quit
            </Button>
          </div>
        </div>
      </form>

      {!submitted ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white py-12 text-center text-sm text-muted-foreground">
          Enter a part number and click Show.
        </p>
      ) : isError ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-6 text-center text-sm text-red-700">{errorMessage(error)}</p>
      ) : !data ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-6 animate-spin text-slate-400" />
        </div>
      ) : data.source === "SIMILAR" ? (
        <SimilarResult typed={submitted} similar={data.similar} />
      ) : data.source === "CATALOGUE" ? (
        <CatalogueResult
          key={data.catalogue.partNumber}
          item={data.catalogue}
          similar={data.similar ?? []}
          canCreate={hasPermission(INVENTORY_PERMISSIONS.SPAREPART_CREATE)}
        />
      ) : (
        <>
          {/* ── Part details ── */}
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <Link href={`/part-master/${data.part.id}`} className="font-mono text-lg font-semibold text-slate-800 hover:underline">
                  {data.part.partNumber}
                </Link>
                <PartSourceBadge flag={data.part.partFlag} />
                <p className="text-sm text-slate-500">{data.part.name}</p>
                {(data.sourceRecords?.length ?? 0) > 1 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="text-slate-500">Sources of this number:</span>
                    {data.sourceRecords!.map((r) =>
                      r.partId === data.part.id ? (
                        <span key={r.partId} className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 font-medium text-slate-800">
                          {r.sourceLabel}
                        </span>
                      ) : (
                        <Link
                          key={r.partId}
                          href={`/inventory/part-query?part=${encodeURIComponent(r.partNumber)}${r.isMain ? "" : `&source=${r.partFlag}`}`}
                          className="rounded border border-slate-200 px-2 py-0.5 text-primary hover:bg-slate-50"
                        >
                          {r.sourceLabel}
                        </Link>
                      ),
                    )}
                  </div>
                )}
              </div>
              <PartStatusBadge status={data.part.partStatus} />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
              {[
                ["Flag", data.part.partFlag],
                ["Part category", data.part.priceCategoryCode ?? "—"],
                ["Taxable", data.part.taxable ? "Yes" : "No"],
                ["UOM", data.part.uom],
                ["Dealer rate", (data.part.dealerRate != null ? fmtNaira(data.part.dealerRate) : "—")],
                ["Retail rate", data.part.retailRate != null ? fmtNaira(data.part.retailRate) : "—"],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="text-sm font-medium uppercase tracking-wider text-slate-400">{label}</p>
                  <p className="mt-0.5 text-slate-700">{value}</p>
                </div>
              ))}
            </div>
          </div>

          {/* ── Grid 1: premises store locations ── */}
          <Grid
            icon={<Boxes className="size-4" />}
            title={premisesName ? `Stock at ${premisesName}` : "Stock at your premises"}
            subtitle={data.locations.length ? `Total ${data.totals.premisesStock}` : undefined}
          >
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className={thCls}>Store location</th>
                  {STOCK_HEADERS}
                </tr>
              </thead>
              <tbody>
                <StoreRows
                  rows={data.locations}
                  empty={crossBranch ? "Choose a branch under Query from to see its store locations." : "No store locations found for your branch."}
                />
              </tbody>
            </table>
          </Grid>

          {/* ── Grid 2: alternates ── */}
          <Grid icon={<GitBranch className="size-4" />} title="Alternate part details">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className={thCls}>Part no.</th>
                  <th className={thCls}>Description</th>
                  <th className={thCls}>Store location</th>
                  {STOCK_HEADERS}
                </tr>
              </thead>
              <tbody>
                <AlternateRows rows={data.alternates} />
              </tbody>
            </table>
          </Grid>

          {/* ── Grid 3: other branches ── */}
          <Grid
            icon={<Building2 className="size-4" />}
            title="Branch stock details"
            subtitle={data.otherBranches.length ? `Total ${data.totals.otherBranchesStock}` : undefined}
          >
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className={thCls}>Branch</th>
                  {STOCK_HEADERS}
                </tr>
              </thead>
              <tbody>
                <StoreRows rows={data.otherBranches} empty="No other branch holds this part." />
              </tbody>
            </table>
          </Grid>
        </>
      )}
    </div>
  );
}
