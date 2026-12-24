"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { PageHeader } from "@/components/headers/page-header";
import { downloadCsv } from "@/lib/table-actions";
import { formatDate, formatMoney, lagosDayKey } from "@/lib/format";
import { exportReportXlsx } from "@/features/parts-reports/lib/export-report";
import { useAgeing } from "./use-credit-control";

const headers = ["SN", "Company name", "Outstanding amount", "0-30", "31-60", "61-90", "91-120", "121-180", "181-240", "241-365", "Over 365"];
type Cells = Array<string | number>;

export async function exportCredit(title: string, filename: string, table: Cells[], csv: boolean, totals?: number[]) {
  const [header, ...rows] = table;
  const columns = header.map((label, i) => ({ key: String(i), label: String(label) }));
  const record = (row: Cells) => Object.fromEntries(row.map((value, i) => [String(i), value]));
  if (csv) {
    if (totals) rows.push(["", "Total", ...totals]);
    downloadCsv(filename, rows.map(record), columns);
    return;
  }
  await exportReportXlsx({
    title, kind: "credit", grouped: false, truncated: false, rows: rows.map(record),
    columns: columns.slice(1).map(column => ({
      ...column, type: (totals ? Number(column.key) >= 2 : ["3", "6", "7"].includes(column.key)) ? "money" : "text",
    })),
    totals: Object.fromEntries((totals ?? []).map((value, i) => [String(i + 2), value])),
  }, { filename, scope: "Credit control", period: title });
}

export function AgeingReport({ close }: { close: () => void }) {
  const [asOf, setAsOf] = useState(() => lagosDayKey(new Date()));
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const query = useAgeing(asOf);
  const date = new Date(asOf + "T00:00:00Z");
  const quarter = (date.getUTCMonth() + 1) / 3;
  const end = new Date(date.getTime() + 86400000).getUTCDate() === 1;
  const period = end && Number.isInteger(quarter) ? `Q${quarter} ${date.getUTCFullYear()}, ` : "";
  const title = asOf ? `Credit ageing as of ${period}${formatDate(asOf)}` : "Credit ageing";
  const rows = query.data?.rows.map((row, index) => [index + 1,
    row.companyName + (row.oneTime ? " (includes one-time credit)" : ""), ...row.values]) ?? [];
  async function download(csv: boolean) {
    setBusy(true);
    try { await exportCredit(title, "credit-ageing-" + asOf, [headers, ...rows], csv, query.data?.totals); }
    catch { toast.error("Could not export ageing. Try again."); }
    finally { setBusy(false); }
  }
  return <div className="grid min-w-0 gap-4 p-4 lg:p-6">
    <PageHeader title={title} actions={<Button variant="outline" onClick={close}>Back to credit control</Button>} />
    <div className="flex flex-wrap items-end gap-3">
      <Field label="As of" required>
        <input type="date" className={inputCls} value={asOf} onChange={event => { setAsOf(event.target.value); setPage(0); }} />
      </Field>
      {[true, false].map(csv => <Button key={String(csv)} disabled={!rows.length || busy} variant="outline"
        onClick={() => void download(csv)}>{csv ? "Export CSV" : "Export Excel"}</Button>)}
    </div>
    {!asOf ? <p role="alert">Choose a reporting date.</p> : query.isLoading ? <p role="status">Loading credit bills</p> :
      query.isError ? <Button onClick={() => void query.refetch()}>Retry loading credit bills</Button> :
      !rows.length ? <p>No outstanding credit bills. Choose another reporting date.</p> :
      <div className="grid min-w-0 gap-3">
        {[...rows.slice(page * 25, page * 25 + 25), ["", "Total", ...(query.data?.totals ?? [])]].map(row =>
          <dl key={row[0]} className="grid grid-cols-2 gap-3 rounded-md border p-4 text-sm md:grid-cols-4 xl:grid-cols-6">
            {row.map((cell, i) => <div key={headers[i]} className={i === 1 ? "break-words" : "text-right tabular-nums"}>
              <dt className="text-muted-foreground">{headers[i]}</dt><dd>{i > 1 ? formatMoney(Number(cell)) : cell}</dd>
            </div>)}
          </dl>)}
        <div className="flex gap-2"><Button disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button disabled={(page + 1) * 25 >= rows.length} onClick={() => setPage(page + 1)}>Next</Button></div>
      </div>}
  </div>;
}
