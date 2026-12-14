"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Camera, Download, Lock, LockOpen } from "lucide-react";
import { PageHeader } from "@/components/headers/page-header";
import { DataTable } from "@/components/ui/table-components/DataTable";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { apiGet, apiPost, apiPut } from "@/lib/api/apiClient";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { downloadSnapshotExcel, type SnapshotDetail } from "./year-end-snapshot-excel";

/** Mirrors server/src/modules/books-closed (mounted at /books-closed). */
type BranchRow = { branchId: string; code: string; name: string; isActive: boolean; closedUpTo: string | null; effective: string | null };
type BooksClosed = { closedUpTo: string | null; today: string; branches: BranchRow[] };
type Check = { date: string; open: { key: string; label: string; count: number }[] };
type SnapshotSummary = {
  id: string;
  closedUpTo: string;
  branchId: string | null;
  branchName: string | null;
  takenByName: string;
  takenAt: string;
  sections: { key: string; title: string; rowCount: number; totals: Record<string, number>; truncated: boolean }[];
};

export const BOOKS_CLOSE = "books:close";
const FINANCE_REPORT_READ = "financereport:read";
const KEY = ["books-closed"] as const;
const SNAPSHOTS = ["books-closed", "snapshots"] as const;
const naira = (n: number | undefined) => (n === undefined ? "—" : `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Saves the closing stock and party outstanding as on a closed date (POST /books-closed/snapshots). */
function useTakeSnapshot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { date: string; branchId?: string }) => apiPost<SnapshotSummary>("/books-closed/snapshots", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SNAPSHOTS }),
  });
}

const show = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "Open";

/** The last 31 December before today: the usual date to close the financial year (January–December). */
function lastYearEnd(today: string) {
  const year = Number(today.slice(0, 4)) - 1;
  return `${year}-12-31`;
}

function errorMessage(error: unknown, fallback: string) {
  return (error as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;
}

/**
 * Settings → Books closed. Replaces legacy Year End: there is no carry-forward (balances are computed from
 * transactions), only the date up to which nothing may be added, changed, cancelled or deleted.
 */
export function BooksClosedPage() {
  const { hasPermission } = useAuth();
  const canClose = hasPermission(BOOKS_CLOSE);
  const canReadSnapshots = canClose || hasPermission(FINANCE_REPORT_READ);
  const query = useQuery({ queryKey: KEY, queryFn: () => apiGet<BooksClosed>("/books-closed") });
  const [editing, setEditing] = useState<null | { scope: "company" } | { scope: "branch"; branch: BranchRow }>(null);
  const data = query.data;

  return (
    <div className="grid gap-5 p-5">
      <PageHeader
        title="Books closed"
        description="Finance and stock entries dated on or before the closed date cannot be added, changed, cancelled or deleted. The financial year is January–December."
      />

      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className={`inline-grid size-10 place-items-center rounded-full ${data?.closedUpTo ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-500"}`}>
              {data?.closedUpTo ? <Lock className="size-5" /> : <LockOpen className="size-5" />}
            </span>
            <div>
              <p className="text-sm text-slate-500">All branches: books closed up to</p>
              <p className="text-xl font-semibold text-slate-800">{query.isLoading ? "…" : show(data?.closedUpTo ?? null)}</p>
            </div>
          </div>
          {canClose && data && (
            <Button onClick={() => setEditing({ scope: "company" })}>Change closed date</Button>
          )}
        </div>
        <ul className="mt-4 grid gap-1 text-sm text-slate-600">
          <li>Blocked in a closed period: new bills, receipts, notes, adjustments, MRNs, STNs, MITs, issues, returns and requisitions dated in it; edits to their amounts, dates or parties; cancelling or deleting them.</li>
          <li>Still allowed: receiving an STN or MIT, settling an old bill with a new receipt, approving a shortage, posting to Tally.</li>
        </ul>
      </section>

      <section className="grid gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-800">Branches</h2>
          <p className="text-sm text-slate-500">A branch may close later than the company date, for example when it finishes its year-end first. The later date applies.</p>
        </div>
        <DataTable
          data={data?.branches ?? []}
          rowKey={(b) => b.branchId}
          isLoading={query.isLoading}
          emptyMessage="No branches."
          columns={[
            { header: "Branch", render: (b) => <span className={b.isActive ? "" : "text-slate-400"}>{b.name} <span className="text-xs text-muted-foreground">{b.code}</span></span> },
            { header: "Branch's own date", render: (b) => (b.closedUpTo ? show(b.closedUpTo) : <span className="text-slate-400">None</span>) },
            { header: "Closed up to", render: (b) => <span className="font-medium">{show(b.effective)}</span> },
            {
              header: "",
              render: (b) =>
                canClose && (
                  <Button size="sm" variant="outline" onClick={() => setEditing({ scope: "branch", branch: b })}>
                    Change
                  </Button>
                ),
            },
          ]}
        />
      </section>

      {data && canReadSnapshots && <SnapshotsSection data={data} canTake={canClose} />}

      {data && editing && (
        <CloseDateModal
          key={editing.scope === "branch" ? editing.branch.branchId : "company"}
          data={data}
          target={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function CloseDateModal({
  data,
  target,
  onClose,
}: {
  data: BooksClosed;
  target: { scope: "company" } | { scope: "branch"; branch: BranchRow };
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const snapshot = useTakeSnapshot();
  const current = target.scope === "company" ? data.closedUpTo : target.branch.closedUpTo;
  const [date, setDate] = useState(current ?? (target.scope === "company" ? lastYearEnd(data.today) : ""));
  const [clear, setClear] = useState(false);
  const [reason, setReason] = useState("");
  const next = clear ? null : date || null;
  const reopens = current !== null && (next === null || next < current);
  const branchId = target.scope === "branch" ? target.branch.branchId : undefined;

  const check = useQuery({
    queryKey: [...KEY, "check", next, branchId],
    queryFn: () => apiGet<Check>(`/books-closed/check?date=${next}${branchId ? `&branchId=${branchId}` : ""}`),
    enabled: !!next && !reopens && next !== current,
  });

  const save = useMutation({
    mutationFn: () =>
      apiPut<BooksClosed>(branchId ? `/books-closed/branches/${branchId}` : "/books-closed", {
        closedUpTo: next,
        ...(reopens && { reason: reason.trim() }),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(KEY, result);
      toast.success(reopens ? "Books reopened" : "Books closed");
      // Closing is followed by the year-end snapshot of the closed date, for the auditors.
      if (!reopens && next) {
        toast.promise(snapshot.mutateAsync({ date: next, branchId }), {
          loading: "Saving the year-end snapshot…",
          success: "Year-end snapshot saved",
          error: (e) => `${errorMessage(e, "The year-end snapshot could not be saved")}. Take it from Year-end snapshots.`,
        });
      }
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error, "Could not change the closed date")),
  });

  const invalid =
    (!clear && !date) || (next !== null && next >= data.today) || next === current || (reopens && reason.trim().length < 5) ||
    (target.scope === "branch" && next !== null && data.closedUpTo !== null && next <= data.closedUpTo);
  const openItems = useMemo(() => (check.data?.open ?? []).filter((o) => o.count > 0), [check.data]);

  return (
    <ModalFame
      isOpen
      onClose={onClose}
      title={target.scope === "company" ? "Close the books: all branches" : `Close the books: ${target.branch.name}`}
      description={`Now closed up to ${show(current)}.`}
      preventAccidentalClose={save.isPending}
    >
      <div className="grid gap-4">
        <Field label="Closed up to (the last closed day)">
          <input type="date" className={inputCls} value={date} max={new Date(Date.parse(`${data.today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)} disabled={clear} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {current && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={clear} onChange={(e) => setClear(e.target.checked)} />
            {target.scope === "company" ? "Reopen everything (no closed date)" : "Remove this branch's own date (the company date applies)"}
          </label>
        )}
        {target.scope === "branch" && data.closedUpTo && !clear && date && date <= data.closedUpTo && (
          <p className="text-sm text-red-600">The company books are closed up to {show(data.closedUpTo)}: a branch date must be later.</p>
        )}
        {next && next >= data.today && <p className="text-sm text-red-600">Only past days can be closed.</p>}

        {reopens && (
          <Field label="Reason for reopening (required)">
            <textarea className={inputCls} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Auditor's adjustment to December 2025 receipts" />
          </Field>
        )}

        {!reopens && openItems.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" aria-live="polite">
            <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="size-4" /> Still open on or before {show(next)}</p>
            <ul className="mt-1 list-disc pl-5">
              {openItems.map((o) => <li key={o.key}>{o.count.toLocaleString()} {o.label}</li>)}
            </ul>
            <p className="mt-1">They can still be completed, but no longer cancelled or edited.</p>
          </div>
        )}
        {!reopens && check.data && openItems.length === 0 && <p className="text-sm text-emerald-700">Nothing is left open in that period.</p>}

        <div className="flex gap-2">
          <Button disabled={invalid || save.isPending} onClick={() => save.mutate()} variant={reopens ? "destructive" : "default"}>
            {save.isPending ? "Saving…" : reopens ? (next ? `Reopen to ${show(next)}` : "Reopen") : `Close up to ${show(next)}`}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        </div>
      </div>
    </ModalFame>
  );
}

/**
 * Year-end snapshots: the closing stock (dealer rate and FIFO) and party outstanding saved when the books
 * were closed. They never change, even if the books are reopened; closing again takes a new one.
 */
function SnapshotsSection({ data, canTake }: { data: BooksClosed; canTake: boolean }) {
  const list = useQuery({ queryKey: SNAPSHOTS, queryFn: () => apiGet<SnapshotSummary[]>("/books-closed/snapshots") });
  const take = useTakeSnapshot();
  const [downloading, setDownloading] = useState<string | null>(null);
  const snapshots = list.data ?? [];
  const missing = data.closedUpTo !== null && !list.isLoading && !snapshots.some((s) => s.branchId === null && s.closedUpTo === data.closedUpTo);
  const total = (s: SnapshotSummary, key: string, column: string) => s.sections.find((x) => x.key === key)?.totals[column];

  const download = async (id: string) => {
    setDownloading(id);
    try {
      await downloadSnapshotExcel(await apiGet<SnapshotDetail>(`/books-closed/snapshots/${id}`));
    } catch (error) {
      toast.error(errorMessage(error, "Could not download the snapshot"));
    } finally {
      setDownloading(null);
    }
  };
  const takeNow = () =>
    toast.promise(take.mutateAsync({ date: data.closedUpTo! }), {
      loading: "Saving the year-end snapshot…",
      success: "Year-end snapshot saved",
      error: (e) => errorMessage(e, "The year-end snapshot could not be saved"),
    });

  return (
    <section className="grid gap-3">
      <div>
        <h2 className="text-base font-semibold text-slate-800">Year-end snapshots</h2>
        <p className="text-sm text-slate-500">
          Closing stock at dealer rate and on FIFO, and party outstanding, saved as they stood on the closed date. A snapshot never changes; download it for the auditors.
        </p>
      </div>
      {missing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span className="flex items-center gap-1.5"><AlertTriangle className="size-4" /> No snapshot yet for the books closed up to {show(data.closedUpTo)}.</span>
          {canTake && (
            <Button size="sm" onClick={takeNow} disabled={take.isPending}>
              <Camera className="size-4" /> {take.isPending ? "Saving…" : "Take snapshot"}
            </Button>
          )}
        </div>
      )}
      <DataTable
        data={snapshots}
        rowKey={(s) => s.id}
        isLoading={list.isLoading}
        emptyMessage="No year-end snapshots yet. One is saved each time the books are closed."
        columns={[
          { header: "As on", render: (s) => <span className="font-medium">{show(s.closedUpTo)}</span> },
          { header: "Branches", render: (s) => s.branchName ?? "All branches" },
          { header: "Stock (dealer rate)", render: (s) => naira(total(s, "stock-dealer", "value")) },
          { header: "Stock (FIFO)", render: (s) => naira(total(s, "stock-fifo", "value")) },
          { header: "Party net outstanding", render: (s) => naira(total(s, "party-outstanding", "net")) },
          {
            header: "Taken",
            render: (s) => (
              <span className="text-sm">
                {new Date(s.takenAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })}
                <span className="block text-xs text-muted-foreground">{s.takenByName}</span>
              </span>
            ),
          },
          {
            header: "",
            render: (s) => (
              <Button size="sm" variant="outline" onClick={() => download(s.id)} disabled={downloading === s.id}>
                <Download className="size-4" /> {downloading === s.id ? "Preparing…" : "Excel"}
              </Button>
            ),
          },
        ]}
      />
    </section>
  );
}
