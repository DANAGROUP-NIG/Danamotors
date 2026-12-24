/**
 * Proves that the app's next document numbers are free after a migration (load.ts section 28). The app numbers each
 * document type from DocumentSequence "<TYPE>_<year>" as YYYY + 6 digits, and every number column is unique; a
 * sequence left below a loaded legacy number makes the next create fail on the unique index (as job cards once did).
 *
 * Read-only: SELECTs only, in a READ ONLY transaction. Covers every series of DOC_TYPES (MIT, MRN, SRN, STN, indents,
 * picking lists, cases, packing lists, gate passes, CPOs, counter sales and returns, challans and returns, vendor
 * returns, stock takes and sheets, handheld documents). A DOC_TYPES entry with no table below fails the check.
 *
 *   npx ts-node --transpile-only migration/check_sequences.ts [database url]
 *   (default postgresql://postgres:postgres@localhost:5432/danamotors_migration_sim). Exit code 1 on any clash.
 */
import { PrismaClient } from "@prisma/client";
import { DOC_TYPES, type DocType } from "../src/modules/stock-transfer/stockTransfer.logic";

type Source = { table: string; column: string; where?: string; prefix?: string };

// Where each series' numbers are stored. MRN and SRN share mrnNumber, unique per source; gate passes are one series
// over four tables, as in legacy. Counter-sale bills are "CS" + number in Invoice (job bills use the plain form).
const SOURCES: Record<DocType, Source[]> = {
  INDENT: [{ table: "BranchIndent", column: "indentNumber" }],
  PICKING: [{ table: "PickingList", column: "pickingNumber" }],
  STN: [{ table: "StockTransferNote", column: "stnNumber" }],
  CASE: [{ table: "TransferCase", column: "caseNumber" }],
  PACKING: [{ table: "PackingList", column: "packingNumber" }],
  MIT: [{ table: "MaterialInTransit", column: "mitNumber" }],
  MRN: [{ table: "MaterialReceiptNote", column: "mrnNumber", where: `"source" <> 'BRANCH_TRANSFER'` }],
  SRN: [{ table: "MaterialReceiptNote", column: "mrnNumber", where: `"source" = 'BRANCH_TRANSFER'` }],
  GATE_PASS: [
    { table: "PackingList", column: "gatePassNumber" }, { table: "CounterSale", column: "gatePassNumber" },
    { table: "DispatchChallan", column: "gatePassNumber" }, { table: "JobCard", column: "gatePassNumber" },
  ],
  CPO: [{ table: "CustomerOrder", column: "cpoNumber" }],
  COUNTER_SALE: [{ table: "Invoice", column: "invoiceNumber", prefix: "CS" }],
  SALE_RETURN: [{ table: "CounterSaleReturn", column: "returnNumber" }],
  CHALLAN: [{ table: "DispatchChallan", column: "challanNumber" }],
  CHALLAN_RETURN: [{ table: "DispatchChallanReturn", column: "returnNumber" }],
  STOCK_TAKE: [{ table: "StockTake", column: "batchNumber" }],
  STOCK_TAKE_SHEET: [{ table: "StockTakeSheet", column: "sheetNumber" }],
  VENDOR_RETURN: [{ table: "VendorReturn", column: "returnNumber" }],
  HANDHELD: [{ table: "HandheldDocument", column: "documentNumber" }],
};

const url = process.argv[2] ?? "postgresql://postgres:postgres@localhost:5432/danamotors_migration_sim";
const prisma = new PrismaClient({ datasources: { db: { url } } });

async function main() {
  const missing = Object.values(DOC_TYPES).filter((t) => !SOURCES[t]?.length);
  if (missing.length) throw new Error(`No table mapped for document type(s) ${missing.join(", ")}: add them to SOURCES`);

  const lagosYear = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Lagos", year: "numeric" }).format(new Date()));
  const rows: { type: string; year: number; loaded: number; seq: number | null; next: string; ok: boolean }[] = [];

  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    const seqRows = await tx.$queryRawUnsafe<{ key: string; value: number }[]>(`SELECT "key", "value" FROM "DocumentSequence"`);
    const seq = new Map(seqRows.map((r) => [r.key, Number(r.value)]));

    for (const type of Object.values(DOC_TYPES)) {
      const loaded = new Map<number, number>(); // year -> highest number of that year in any table of the series
      for (const s of SOURCES[type]) {
        const pattern = `^${s.prefix ?? ""}((19|20)\\d{8})$`;
        const found = await tx.$queryRawUnsafe<{ y: number; n: number }[]>(
          `SELECT substring(x.v from 1 for 4)::int AS y, MAX(substring(x.v from 5 for 6)::int) AS n
           FROM (SELECT substring("${s.column}" from '${pattern}') AS v FROM "${s.table}"${s.where ? ` WHERE ${s.where}` : ""}) x
           WHERE x.v IS NOT NULL GROUP BY 1`);
        for (const f of found) loaded.set(Number(f.y), Math.max(loaded.get(Number(f.y)) ?? 0, Number(f.n)));
      }
      const years = new Set<number>([lagosYear, ...loaded.keys()]);
      for (const k of seq.keys()) if (k.startsWith(`${type}_`) && /^\d{4}$/.test(k.slice(type.length + 1))) years.add(Number(k.slice(type.length + 1)));
      for (const year of [...years].sort()) {
        const value = seq.get(`${type}_${year}`) ?? null;
        const high = loaded.get(year) ?? 0;
        const nextN = (value ?? 0) + 1;
        rows.push({ type, year, loaded: high, seq: value, next: `${SOURCES[type][0].prefix ?? ""}${year}${String(nextN).padStart(6, "0")}`, ok: (value ?? 0) >= high });
      }
    }
  }, { timeout: 120_000 });

  const db = new URL(url).pathname.slice(1);
  console.log(`Document sequences in ${db} (current Lagos year ${lagosYear})\n`);
  console.log("| Series | Year | Highest loaded | Sequence | App's next number | |\n|---|---|---|---|---|---|");
  for (const r of rows.filter((r) => r.loaded || r.seq !== null || r.year === lagosYear))
    console.log(`| ${r.type} | ${r.year} | ${r.loaded || "-"} | ${r.seq ?? "-"} | ${r.next} | ${r.ok ? "ok" : "CLASH"} |`);
  const clashes = rows.filter((r) => !r.ok);
  if (clashes.length) {
    console.log(`\n${clashes.length} clash(es): the app would re-issue a loaded number and the create would fail on the unique index.`);
    for (const c of clashes) console.log(`- ${c.type}_${c.year}: sequence ${c.seq ?? "missing"} < highest loaded ${c.loaded}`);
    process.exitCode = 1;
  } else {
    console.log(`\nNo clash: every series' next number is above the loaded numbers of its year.`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
