import { COMPANY_NAME } from "@/features/reports/components/ReportPrintLayout";

/** Mirrors server/src/modules/books-closed/year-end-snapshot.service.ts. */
export type SnapshotSection = {
  key: string;
  title: string;
  columns: { key: string; label: string }[];
  rows: Record<string, unknown>[];
  totals: Record<string, number>;
  truncated: boolean;
};
export type SnapshotDetail = {
  id: string;
  closedUpTo: string;
  branchName: string | null;
  takenByName: string;
  takenAt: string;
  sections: SnapshotSection[];
};

type Cell = string | number | null;
const asCell = (value: unknown): Cell => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return value;
  const n = Number(value);
  return typeof value === "string" && value.trim() !== "" && Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(value.trim()) ? n : String(value);
};
const showDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** One workbook, a sheet per section, each with a heading, every row and a total line. */
export async function downloadSnapshotExcel(snapshot: SnapshotDetail) {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  const scope = snapshot.branchName ?? "All branches";
  for (const section of snapshot.sections) {
    const columns = section.columns;
    const sheet: Cell[][] = [
      [COMPANY_NAME],
      [`${section.title.toUpperCase()} AS ON ${showDate(snapshot.closedUpTo).toUpperCase()}`],
      [`${scope} · Year-end snapshot taken ${new Date(snapshot.takenAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos" })} by ${snapshot.takenByName}`],
      ...(section.truncated ? [["Note: the report had more rows than could be saved; the total covers the saved rows only."]] : []),
      [],
      columns.map((c) => c.label),
      ...section.rows.map((row) => columns.map((c) => asCell(row[c.key]))),
      columns.map((c, i) => (i === 0 ? `Total · ${section.rows.length.toLocaleString()} lines` : c.key in section.totals ? section.totals[c.key] : null)),
    ];
    const worksheet = XLSX.utils.aoa_to_sheet(sheet);
    worksheet["!cols"] = columns.map((c) => ({ wch: Math.max(10, Math.min(40, c.label.length + 4)) }));
    XLSX.utils.book_append_sheet(workbook, worksheet, section.title.slice(0, 31));
  }
  const suffix = snapshot.branchName ? `_${snapshot.branchName.replace(/[^A-Za-z0-9]+/g, "_")}` : "";
  XLSX.writeFile(workbook, `Year_End_Snapshot_${snapshot.closedUpTo}${suffix}.xlsx`);
}
