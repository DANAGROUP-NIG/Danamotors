/**
 * Migration simulation, step 2: load one or more legacy database exports (export.ps1) into an empty Danamotors
 * database, as a go-live would: branches and store locations, part master, vendors, customers, vehicles, staff,
 * opening stock at the cutover, and the documents still open at the cutover (job cards, appointments, estimates,
 * customer orders, material in transit, stock transfers in transit). Everything not loaded is listed in the report.
 *
 *   run.ps1 does: recreate danamotors_migration_sim → prisma migrate deploy → reference seed → this file (see README.md).
 *   npx ts-node --transpile-only load.ts <cutover yyyy-mm-dd> <codes from: database> (<data folder> <home store> <stock stores>)...
 *   e.g. load.ts 2026-12-15 AutoEnhancer data\CPDAutoEnhancer_2026-12-15 A A data\AutoEnhancer_2026-12-15 A A,QS
 *
 * Sources load in the order given (CPD first: it owns the Mobis part master). Later sources reuse the branches,
 * parts, categories, vendors, designations and vehicles already loaded and only add what is new; every difference
 * is listed. Store codes are per database (A is Kia Plaza in AutoEnhancer and CPD in CPDAutoEnhancer), so stores
 * are matched across databases on storelocation.BranchCode; "codes from" names the database whose store codes the
 * branches keep (AutoEnhancer: A = Kia Plaza, DH = CPD).
 *
 * Writes only to danamotors_migration_sim, or to another database confirmed in MIGRATION_CONFIRM_TARGET, and only
 * when that database is empty (target.ts). The report goes to MIGRATION_REPORT_DIR (default: reports/, not in git).
 */
import { createHash, randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { basename, join } from "path";
import { Prisma, PrismaClient } from "@prisma/client";
import { assertEmptyTarget, migrationTarget, pauseSideEffectTriggers, resumeSideEffectTriggers } from "./target";

const [cutover, codesFrom, ...srcArgs] = process.argv.slice(2);
if (!cutover || !codesFrom || !srcArgs.length || srcArgs.length % 3) throw new Error("Usage: load.ts <cutover> <codes from database> (<data folder> <home store> <stock stores>)...");
const target = migrationTarget();

const prisma = new PrismaClient();
// Quantities: decimal (two places, as legacy's float) when the schema has decimal stock quantities, else whole units.
const DECIMAL_QTY = Prisma.dmmf.datamodel.models.find((m) => m.name === "InventoryStock")?.fields.find((f) => f.name === "quantity")?.type === "Float";
const rq = (v: any) => { const n = Number(v) || 0; return DECIMAL_QTY ? Math.round(n * 100) / 100 : Math.round(n); };
type R = Record<string, any>;
const lagos = (d: string, hm = "12:00") => new Date(`${d}T${hm}:00+01:00`);
const cutoverAt = lagos(cutover, "23:59");
// Legacy repeat jobs with no review stay in the review queue only when opened this close to the cutover (section 15b).
const REPEAT_REVIEW_DAYS = 90;
// A legacy date with its time column (CONVERT 108 "hh:mm"); legacy writes 00:00 when no time was taken, so the default stands in.
const lagosAt = (d: string, hm: any, def: string) => lagos(String(d).slice(0, 10), typeof hm === "string" && /^\d{2}:\d{2}$/.test(hm) && hm !== "00:00" ? hm : def);
// Legacy CHAR fields can hold a NUL character (KP challanhead.transport: 16,297 rows of a lone \u0000), which Postgres
// text cannot store; it shows as nothing in legacy, so it is dropped when an export is read (an escaped "\\u0000" is kept).
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8").replace(/(?<!\\)((?:\\\\)*)\\u0000/g, "$1"));
const s = (v: any) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim());
const int = (v: any) => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Math.round(Number(v)));
const title = (t: string) => t.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bKia\b/g, "Kia").replace(/\b(Ii|Iv|Pdi|Kp\d?|Cuc|Cpd|Dml|Pst|Qsb)\b/g, (m) => m.toUpperCase());
const chunk = <T>(xs: T[], n = 2000) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const money = (n: number) => n.toLocaleString("en-NG", { maximumFractionDigits: 0 });
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const clean = (v: any) => String(v ?? "").replace(/[\t ]/g, "").trim();
const monthsBefore = (d: string, m: number) => { const x = lagos(d); x.setMonth(x.getMonth() - m); return x; };
const groupBy = <T>(rows: T[], key: (r: T) => string) => {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r), list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
};
// ── Legacy estimate amounts (2026-12-14). Legacy's net amount = (parts and oil − parts discount + labour + service
// charge − labour discount) with VAT, plus a round-off. VAT: 5% before 1 Feb 2020, 7.5% from then; labour and the
// service charge always carry it, parts only when legacy found them taxable at the time (a part with no stock in the
// store counted as non-taxable: sp_getpartdetails), which cannot be rebuilt, so each estimate is tested: everything
// taxed, parts untaxed, no VAT. Our app totals an estimate as its lines plus VAT per line rate (job-estimate.logic
// estimateTotals), so the loader writes the service charge and discounts as lines, sets each part line's VAT rate,
// and puts legacy's round-off on a 0% line. When no test reproduces legacy's total (its header was not recalculated
// after lines changed, e.g.), that line carries the difference instead and the estimate is listed. Either way our
// total equals legacy's net amount.
const k2 = (n: number) => Math.round((n + (n >= 0 ? 1 : -1) * 1e-9) * 100) / 100;
const VAT_75_FROM = "2020-02-01";
type EstLine = { type: string; referenceId?: string | null; partSource?: string | null; description: string; quantity: number; rate: number; amount: number; vatRate?: number | null };
function legacyEstimateLines(e: R, parts: R[], labour: R[], partLine: (p: R) => { referenceId: string | null; partSource: string | null; description: string }) {
  const vat = String(e.estimatedate).slice(0, 10) >= VAT_75_FROM ? 7.5 : 5;
  const pl = parts.map((p) => { const q = Number(p.qty ?? 1) || 0, r = Number(p.retailrate ?? 0) || 0; return { ...partLine(p), quantity: k2(q), rate: r, amount: k2(q * r) }; });
  const ll = labour.map((l) => ({ description: `${l.labour} ${s(l.description) ?? ""}`.trim(), amount: k2(Number(l.amount ?? 0) || 0) }));
  const svc = k2(Number(e.servicechrg ?? 0) || 0), dp = k2(Number(e.sparediscamt ?? 0) || 0), dl = k2(Number(e.labordiscamt ?? 0) || 0);
  const net = k2(Number(e.estnetamt ?? 0) || 0), roundOff = k2(Number(e.roundoff ?? 0) || 0);
  const build = (estRate: number, partsRate: number | null) => {
    const lines: EstLine[] = [
      ...pl.map((p) => ({ type: "PART", referenceId: p.referenceId, partSource: p.partSource, description: p.description, quantity: p.quantity, rate: p.rate, amount: p.amount, vatRate: partsRate })),
      ...(dp ? [{ type: "SERVICE", description: "Discount on parts", quantity: 1, rate: -dp, amount: -dp, vatRate: partsRate }] : []),
      ...ll.map((l) => ({ type: "LABOUR", description: l.description, quantity: 1, rate: l.amount, amount: l.amount })),
      ...(svc ? [{ type: "SERVICE", description: "Service charge", quantity: 1, rate: svc, amount: svc }] : []),
      ...(dl ? [{ type: "SERVICE", description: "Discount on labour", quantity: 1, rate: -dl, amount: -dl }] : []),
    ];
    // The app's arithmetic: subtotal per VAT rate, VAT rounded per rate group, total = lines + VAT.
    const groups = new Map<number, number>();
    for (const l of lines) groups.set(l.vatRate ?? estRate, k2((groups.get(l.vatRate ?? estRate) ?? 0) + l.amount));
    const subtotal = k2(lines.reduce((a, l) => a + l.amount, 0));
    const total = k2(subtotal + [...groups].reduce((a, [rate, sub]) => a + k2((sub * rate) / 100), 0));
    return { lines, total, estRate };
  };
  const tries: [string, number, number | null][] = [["everything taxed", vat, null], ["parts untaxed", vat, 0], ["no VAT", 0, null]];
  let pick = build(vat, null), how = "difference";
  for (const [name, estRate, partsRate] of tries) {
    const b = build(estRate, partsRate);
    if (Math.abs(net - b.total - roundOff) < 1) { pick = b; how = name; break; }
  }
  const diff = k2(net - pick.total);
  const lines = [...pick.lines];
  if (diff) lines.push({ type: "SERVICE", description: how === "difference" ? "Adjustment" : "Round-off", quantity: 1, rate: diff, amount: diff, vatRate: 0 });
  return { lines, vatRate: pick.estRate, amount: k2(lines.reduce((a, l) => a + l.amount, 0)), how, net, linesTotal: pick.total, diff };
}
const estHow = new Map<string, number>(); // how each legacy estimate's total was reproduced → count
// Estimate ↔ job: legacy links them from either side (estimate.job / JobNo, or Job.EstimateNo / estimate). Loaded
// estimates by db|legacy number, and the estimate each job card names, for the link-up pass after section 22.
const estByLegacy = new Map<string, { id: string; jobId: string | null; cancelled: boolean }>();
const jobNamesEst: { db: string; est: string; jobId: string; job: string }[] = [];
// Open MITs older than this are still loaded in transit (replica); the report lists them separately.
const MIT_MONTHS = 12;
const ALL = !!process.env.MIGRATION_ALL_HISTORY;

/** Report sections: [heading, rows]. Rows are markdown table rows or bullet lines. */
const report = new Map<string, string[]>();
const add = (section: string, line: string) => (report.get(section) ?? report.set(section, []).get(section)!).push(line);
const openJobRef = new Map<string, { id: string; customerId: string | null; at: Date; cancelled: boolean; open: boolean }>(); // open job cards (section 9), whose issued parts and labour section 15 loads
// Legacy ModeofTransport (countersale.ModeofTransport, one letter) on STNs, SRNs (trantype M / R) and counter sales
// (C): R road, C courier, A air, S sea, H by hand (counter sales only). Full words are accepted too.
const stnTransport = (m: any) => ({ R: "ROAD", C: "COURIER", A: "AIR", S: "SEA", H: "HAND_DELIVERY", ROAD: "ROAD", COURIER: "COURIER", AIR: "AIR", SEA: "SEA", HAND: "HAND_DELIVERY", "BY HAND": "HAND_DELIVERY" } as Record<string, string>)[String(m ?? "").trim().toUpperCase()] ?? null;
// Legacy STN header (countersale M), sections 14 and 19 (table 15 review, 2026-12-21).
// The STN an SRN receives: the sender's Excel file the receiver loaded (UPDWXlsFileName "STN000446-1.xls",
// "Copy of STN2011001097-1.xls"; KP 5,732 SRNs from CPD) names it exactly; where it and the hand-typed remarks differ
// (53), the file's STN has the SRN's amount 50 times. So the file first, else the remarks.
const xlsStnNo = (f: any) => { const m = /STN\s*(\d+)\s*-\s*\d+/i.exec(String(f ?? "")); return m ? Number(m[1].slice(-6)) : null; };
// When the STN was entered: billdate has no time; TRANTIME (all rows) does, on the same day on all but 6.
const stnTimes = (t: R, def: string) => {
  const e = s(t.entered), day = String(t.billdate).slice(0, 10);
  const at = lagosAt(day, e && e.slice(0, 10) === day ? e.slice(11, 16) : null, def);
  return { at, created: (e && lagosTs(e)) || at };
};
// Rate type R: billed at the retail rate (KP 756, CPD 6, 2004–2019), but only where the retail total gives the bill
// amount; 238 KP STNs marked R were billed at the dealer rate. Everything else at the dealer rate, as the app values STNs.
const stnRetail = (t: R, lines: R[], qk: string) => {
  if (String(t.ratetype ?? "").trim().toUpperCase() !== "R") return false;
  const retail = lines.reduce((a, l) => a + (l[qk] ?? 0) * stnDisc(l, l.retailrate), 0);
  return Math.abs((t.billamount ?? 0) - (t.roundoff ?? 0) - retail) < 1;
};
// Line discount (csissue discountper; KP 157 lines 2004–2017, CPD 1, ABJ 3): the bill was net of it, so the line
// loads at the discounted rate (our STN line has no discount field).
const stnDisc = (l: R, rate: any) => (Number(rate) || 0) * (1 - (Number(l.disc) || 0) / 100);
// Each migrated STN line that supplied an indent (csissue OrderNo, I orders; CPD 153,484 lines) is linked to that
// indent's line of the part ordered once section 20 has loaded the indents: db|store|order|ordered part key.
const stnLineOrders: { lineId: string; stnId: string; key: string }[] = [];
const stnOrderKey = (db: string, store: any, l: R) => {
  if (!s(l.orderno) || String(l.ordertype ?? "I").trim().toUpperCase() !== "I") return null;
  const part = s(l.partordered) ? { part: l.partordered, flag: l.flagordered ?? l.partflag } : { part: l.part, flag: l.partflag };
  return `${db}|${clean(store)}|${s(l.orderno)}|${String(part.part).trim().toUpperCase()}|${part.flag}`;
};
// One STN line exactly: part supplied + the order it supplied + the part ordered (csissue; CaseDetail CPONo / partordered).
// An STN can carry one part on several lines, one per indent (CPD 10,281 case lines; table 22 review, 2026-12-22).
const stnLineKey = (part: any, flag: any, order: any, pord: any, pflag: any) =>
  `${String(part).trim().toUpperCase()}|${flag}|${s(order) ?? ""}|${s(pord) ? String(pord).trim().toUpperCase() : String(part).trim().toUpperCase()}|${s(pord) ? pflag ?? flag : flag}`;
// VAT under tax form L or Z: legacy kept it only in the bill amount (goods × 1.05, × 1.075 from 2020, plus round-off;
// the line taxper is 0), on every line. KP 7, CPD 14 STNs. The percent comes from the bill: 5 or 7.5.
const stnVat = (t: R, goods: number) => {
  if (!["L", "Z"].includes(String(t.taxform ?? "").trim().toUpperCase()) || goods <= 0) return 0;
  const p = Math.round((((t.billamount ?? 0) - (t.roundoff ?? 0)) / goods - 1) * 200) / 2;
  return p > 0 ? p : 0;
};
// Cancelled STNs from 2009 carry who and when in CancelRemark: "User:supervisor 14/12/2018 8:36:40 AM Wrong entry".
const stnCancel = (remark: any) => {
  const r = s(remark);
  const m = r && /^User:\s*(\S+)\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\s*(.*)$/i.exec(r);
  if (!m) return { by: null as string | null, at: null as Date | null, reason: r };
  // 2008–2009 CPD remarks use the 24-hour clock ("13/11/2008 14:28:28"), later ones AM / PM.
  const h = m[7] ? (Number(m[5]) % 12) + (m[7].toUpperCase() === "PM" ? 12 : 0) : Number(m[5]);
  return { by: m[1], at: lagos(`${m[4]}-${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}`, `${String(h).padStart(2, "0")}:${m[6]}`), reason: s(m[8]) };
};
// Receipt corrections from legacy's activity log (table 27 review, 2026-12-22; user: load them). UserActivity keeps each
// insert, update and delete of a header or line row with its fields and the values before / after, comma-separated.
// A correction deletes the receipt's lines and inserts the new set within a few seconds, so the lines deleted (before)
// against the lines inserted (after) give what changed, part by part, the way the app logs a correction: "quantity"
// old -> new (0 for a line removed or added) and "price". Header changes map through headFields. Events of one receipt
// within a minute of each other are one save; the save that created the receipt is not a correction. Legacy keeps no
// reason. A row whose values hold a comma (fields and values no longer line up) cannot be read: counted, skipped.
type ActEdit = { at: Date; login: string | null; field: string; partNumber: string | null; oldValue: string | null; newValue: string | null };
const actValues = (fields: any, vals: any): Record<string, string> | null => {
  const f = String(fields ?? "").split(","), v = String(vals ?? "").split(",");
  return f.length === v.length ? Object.fromEntries(f.map((k, i) => [k.trim().toLowerCase(), v[i].trim()])) : null;
};
const sameValue = (a: string, b: string) => a === b || (a !== "" && b !== "" && !Number.isNaN(Number(a)) && Number(a) === Number(b));
function activityEdits(rows: R[], o: { head: string; line: string; qty: (v: Record<string, string>) => number; rate: string; headFields: Record<string, string> }) {
  const out = new Map<string, ActEdit[]>();
  let unreadable = 0, saves = 0;
  for (const [code, rs] of groupBy(rows, (r) => String(r.code ?? "").trim().toUpperCase())) {
    rs.sort((a, b) => String(a.dt).localeCompare(String(b.dt)));
    const sessions: R[][] = [];
    for (const r of rs) {
      const last = sessions[sessions.length - 1], prev = last?.[last.length - 1];
      if (prev && lagosTs(r.dt)!.getTime() - lagosTs(prev.dt)!.getTime() <= 60_000) last.push(r);
      else sessions.push([r]);
    }
    const isHead = (r: R) => String(r.tbl).toLowerCase() === o.head.toLowerCase(), isLine = (r: R) => String(r.tbl).toLowerCase() === o.line.toLowerCase();
    for (const ss of sessions) {
      if (ss.some((r) => isHead(r) && r.act === "Insert")) continue;
      const edits: ActEdit[] = [], at = lagosTs(ss[ss.length - 1].dt)!, login = s(ss[ss.length - 1].userid);
      for (const r of ss.filter((x) => isHead(x) && x.act === "Update")) {
        const b = actValues(r.fields, r.oldv), a = actValues(r.fields, r.newv);
        if (!b || !a) { unreadable++; continue; }
        for (const [lf, field] of Object.entries(o.headFields))
          if (!sameValue(b[lf] ?? "", a[lf] ?? "")) edits.push({ at, login, field, partNumber: null, oldValue: b[lf] || null, newValue: a[lf] || null });
      }
      const before = new Map<string, { part: string; q: number; rate: number }>(), after = new Map<string, { part: string; q: number; rate: number }>();
      for (const r of ss.filter((x) => isLine(x) && (x.act === "Delete" || x.act === "Insert"))) {
        const v = actValues(r.fields, r.act === "Delete" ? r.oldv : r.newv);
        if (!v || !v.part) { unreadable++; continue; }
        const m = r.act === "Delete" ? before : after, k = `${v.part.toUpperCase()}|${v.partflag ?? ""}`;
        const p = m.get(k) ?? { part: v.part, q: 0, rate: Number(v[o.rate]) || 0 };
        p.q += o.qty(v);
        m.set(k, p);
      }
      for (const k of new Set([...before.keys(), ...after.keys()])) {
        const b = before.get(k), a = after.get(k), part = (a ?? b)!.part;
        if (rq(b?.q ?? 0) !== rq(a?.q ?? 0)) edits.push({ at, login, field: "quantity", partNumber: part, oldValue: String(rq(b?.q ?? 0)), newValue: String(rq(a?.q ?? 0)) });
        if (b && a && Math.round(b.rate * 100) !== Math.round(a.rate * 100))
          edits.push({ at, login, field: "price", partNumber: part, oldValue: String(Math.round(b.rate * 100) / 100), newValue: String(Math.round(a.rate * 100) / 100) });
      }
      if (edits.length) { saves++; (out.get(code) ?? out.set(code, []).get(code)!).push(...edits); }
    }
  }
  return { edits: out, unreadable, saves };
}
// The gate pass legacy issued with the STN itself (every STN; its packing list took the next number, which section 25
// loads on the packing list): legacyGatePassNumber (user 2026-12-21), searchable in the STN register.
// The GR number (KP 4, CPD 3, 2005–2011) has no field: kept in the remarks with a plain label.
const stnRemarks = (t: R) => [s(t.remarks), s(t.grno) && s(t.grno) !== "." && `GR No ${s(t.grno)}`].filter(Boolean).join(". ") || null;
// MIT courier details with no field of their own (legacy AgentName, WayBillNo, DispatchMode code 0–7, undocumented): kept in the remarks.
// MIT received mode (legacy DispatchMode). The code list 1 Sea, 2 Air, 3 Courier holds from 2015 (codes 4, 5, 7 stop in
// 2014, and before that DHL waybills sit under 0, 3 and 4): earlier MITs keep the code in the remarks. 0 = blank.
const MIT_MODES: Record<string, string> = { "1": "SEA", "2": "AIR", "3": "COURIER" };
const mitMode = (m: R): string | null => (String(m.transitdate) >= "2015-01-01" && MIT_MODES[String(m.dispatchmode)]) || null;
const mitCourier = (m: R) => [s(m.agent) && `Agent ${s(m.agent)}`, s(m.waybill) && `waybill ${s(m.waybill)}`,
  m.dispatchmode != null && m.dispatchmode !== "" && String(m.dispatchmode) !== "0" && !mitMode(m) && `dispatch mode ${m.dispatchmode}`].filter(Boolean).join(", ") || null;
// Legacy CREATIONDATE / MODDELDATE keep the time ("yyyy-mm-dd hh:mi:ss", Lagos).
const lagosTs = (v: any) => (s(v) ? new Date(`${String(v).trim().replace(" ", "T")}+01:00`) : null);
const stnByLegacy = new Map<string, string>(); // db|store|bill → history STN id (section 19), for the indents and cases
const stnAnyByLegacy = new Map<string, string>(); // db|store|bill → any migrated STN id (sections 14 and 19), for the STN edits
const stnDateByLegacy = new Map<string, Date>(); // same key → the STN's date (section 20: when a supplied indent was completed)
const mitByLegacy = new Map<string, string>(); // db|MIT number|store → loaded MIT id (sections 13 and 18), for the handheld bin moves
// A legacy MIT is its number AND its store: CPD used 2014000001 and 2018000001 twice, at stores A and VG, each with its own lines.
const mitKey = (x: R) => `${x.mit}|${x.store ?? x.storelocation}`;
const stnInfo = new Map<string, { status: string; branchId: string; at: Date; lines: Map<string, string>; exact: Map<string, string> }>(); // STN id → status, sender, date, part key → first line id, stnLineKey → line id
// Each loaded job card (open and history) by db|trantype|job, for repeat jobs (section 15b) and booking links (15c).
const jobInfo = new Map<string, { id: string; day: string; at: Date; mileage: number | null; branchId: string; advisorId: string | null; technicianId: string | null }>();
// Customer named on each loaded job card, per vehicle, for the previous owners (section 15d).
const vehicleJobs = new Map<string, { at: Date; customerId: string }[]>();
const noteJob = (key: string, info: { id: string; day: string; at: Date; mileage: number | null; branchId: string; advisorId: string | null; technicianId: string | null }, vehicle: string | null, customerId: string | null) => {
  jobInfo.set(key, info);
  if (vehicle && customerId) (vehicleJobs.get(vehicle) ?? vehicleJobs.set(vehicle, []).get(vehicle)!).push({ at: info.at, customerId });
};
// Job cards that name their legacy booking (Job.booking), by db|booking, for the appointment history (section 15c).
const jobByBooking = new Map<string, string>();
const legacyJob = new Map<string, string>(); // db|trantype|job → job card id (open and history), for estimates
// Stock movements of the migrated history (-AllHistory): the last MOVE_MONTHS before the cutover post as stock
// transactions dated as in legacy, so consumption, re-order and ageing work from day one. Only for the stock
// holdings section 8 loads (branch + part); section 24 adds one STOCKED opening entry per holding at the window
// start so every holding's movements add up to its book stock at the cutover.
const MOVE_MONTHS = 24;
const moveSince = (() => { const x = new Date(`${cutover}T00:00:00+01:00`); x.setMonth(x.getMonth() - MOVE_MONTHS); return x; })();
const bookStock = new Map<string, number>(); // branchId|partId → quantity loaded (section 8)
const stockBranches = new Set<string>();
const moves: R[] = [];
const moveStats = new Map<string, { n: number; q: number; fractions: number }>();
// recordedById: the legacy document's maker (its login's staff account), as the app records who posted a movement.
const move = (branchId: string | undefined, partId: string | null | undefined, type: string, quantity: number, referenceId: string, at: Date, _notes?: string, recordedById?: string | null) => {
  if (!ALL || !branchId || !partId || at < moveSince || at > cutoverAt || !stockBranches.has(branchId)) return false;
  const q = rq(quantity);
  const ms = moveStats.get(type) ?? moveStats.set(type, { n: 0, q: 0, fractions: 0 }).get(type)!;
  if (q !== quantity) ms.fractions++;
  if (q === 0) return false;
  moves.push({ id: randomUUID(), branchId, partId, type, quantity: q, referenceId, notes: null, recordedById: recordedById ?? null, createdAt: at });
  ms.n++; ms.q += q;
  return true;
};
const counts: [string, string, number | string, number | string, string][] = []; // [what, database, legacy rows in scope, loaded, note]

// Stable ids for branches and the check login, so a browser session (saved branch, token) survives a re-run.
const stableId = (key: string) => {
  const h = createHash("sha1").update(`danamotors-migration-sim:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

// ── Sources ──
type Source = {
  db: string; dir: string; home: string; stockStores: Set<string>; meta: R; cache: Map<string, R[]>;
  /** BranchCode of the home store (CPD, KP1): prefix for clashing numbers and codes. */ label: string;
  /** This database's store code → global branch key. */ storeKey: Map<string, string>;
  homeKey: string; name: string; customerId: Map<string, string>;
  read(name: string): R[];
};
const sources: Source[] = [];
for (let i = 0; i < srcArgs.length; i += 3) {
  const dir = srcArgs[i];
  const meta = existsSync(join(dir, "meta.json")) ? readJson(join(dir, "meta.json")) : { database: basename(dir).replace(/_\d{4}-\d{2}-\d{2}$/, "") };
  if (meta.cutover && meta.cutover !== cutover) throw new Error(`${dir} was exported for cutover ${meta.cutover}, not ${cutover}`);
  const src: Source = {
    db: meta.database, dir, home: srcArgs[i + 1].toUpperCase(), stockStores: new Set(srcArgs[i + 2].split(",").map((x) => x.trim().toUpperCase())), meta, cache: new Map(),
    label: "", storeKey: new Map(), homeKey: "", name: "", customerId: new Map(),
    read(name) { if (!this.cache.has(name)) this.cache.set(name, readJson(join(this.dir, `${name}.json`))); return this.cache.get(name)!; },
  };
  sources.push(src);
}
const codeSource = sources.find((x) => x.db === codesFrom);
if (!codeSource) throw new Error(`"codes from" database ${codesFrom} is not one of the sources`);
const codeOrder = [codeSource, ...sources.filter((x) => x !== codeSource)];
// CPD is the true source for part details (user, 2026-12-17): part master, categories and the Mobis catalogue take CPD's
// values first, whatever order the sources are given in; other databases only add what CPD lacks, and differences are listed.
const partAuthority = sources.find((x) => /^CPD/i.test(x.db)) ?? sources[0];
const partOrder = [partAuthority, ...sources.filter((x) => x !== partAuthority)];
const dbs = sources.map((x) => x.db).join(" + ");

// Legacy BranchCodes listed in the sidebar branch switcher: Kia Plaza, CPD, Victoria Island, Abuja, Port Harcourt.
const SWITCHER_BRANCHES = new Set(["KP1", "CPD", "VI", "ABJ", "PHC"]);

async function main() {
  await assertEmptyTarget(prisma, target.name);
  // Audit-log and notification triggers are off while loading and back on at the end (target.ts).
  const paused = await pauseSideEffectTriggers(prisma);
  triggersPaused = true;
  const pausedTables = [...new Set(paused.map((t) => t.tbl.replace(/"/g, "")))];
  counts.push(["Triggers paused during the load", dbs, paused.length, paused.length, `audit log and job-card notification triggers, switched off while loading and back on at the end, so the load writes no ChangeLog rows and queues no notifications: ${pausedTables.join(", ")}`]);
  const t0 = Date.now();

  // ── 1. Branches, one per BranchCode across all databases. ──
  // A database's home store is its branch; stores "within same premises" are locations inside it. Two databases
  // can both have a same-premises store with the same BranchCode (PC part interchange, SG scrap godown) that are
  // different places: those are keyed per home branch.
  type Store = R & { src: Source };
  const subClaims = new Map<string, number>();
  for (const src of sources) {
    const stores = src.read("stores");
    const home = stores.find((x) => clean(x.storelocation) === src.home);
    if (!home) throw new Error(`${src.db}: home store ${src.home} not in storelocation`);
    src.label = clean(home.branchcode) || src.home;
    src.homeKey = src.label;
    for (const x of stores) if (clean(x.storelocation) !== src.home && x.withinsamepremises) subClaims.set(clean(x.branchcode), (subClaims.get(clean(x.branchcode)) ?? 0) + 1);
  }
  type GB = { key: string; owner?: Source; parentKey?: string; rows: Store[]; code?: string; name?: string; id?: string };
  const gb = new Map<string, GB>();
  for (const src of sources) {
    for (const x of src.read("stores")) {
      const st = clean(x.storelocation), bc = clean(x.branchcode) || `${src.label}:${st}`;
      const sub = st !== src.home && !!x.withinsamepremises;
      const key = st === src.home ? src.homeKey : sub && (subClaims.get(bc) ?? 0) > 1 ? `${src.homeKey}/${bc}` : bc;
      src.storeKey.set(st, key);
      const b = gb.get(key) ?? gb.set(key, { key, rows: [] }).get(key)!;
      b.rows.push({ ...x, src });
      if (st === src.home || sub) {
        if (b.owner && b.owner !== src) add("Warnings", `- Store ${bc} is claimed by both ${b.owner.db} and ${src.db}; ${b.owner.db} kept as its owner.`);
        else { b.owner = src; if (sub) b.parentKey = src.homeKey; }
      }
    }
  }
  // Codes: the "codes from" database's store codes first; a clash gets the parent branch's code as a prefix (DH-PC).
  const usedCodes = new Set<string>();
  for (const src of codeOrder) {
    for (const x of src.read("stores")) {
      const b = gb.get(src.storeKey.get(clean(x.storelocation))!)!;
      if (b.code) continue;
      let code = clean(x.storelocation);
      if (usedCodes.has(code)) code = `${(b.parentKey && gb.get(b.parentKey)?.code) ?? src.label}-${code}`;
      b.code = code;
      usedCodes.add(code);
    }
  }
  // Names: the branch's own database (where it is the home store or a same-premises store) is the authority.
  const usedNames = new Set<string>();
  // Active at go-live (user, 2026-12-12): the branches whose databases are migrated (KP, CPD) and the store locations
  // inside them, which hold their stock. Every other branch loads inactive: kept for history and transfers, left out of
  // the drop-downs (Branches page: Active / Inactive / All). Activate one in Settings when it goes live.
  const homeKeys = new Set(sources.map((src) => src.homeKey));
  const ordered = [...gb.values()].sort((a, b) => (a.parentKey ? 1 : 0) - (b.parentKey ? 1 : 0));
  for (const b of ordered) {
    const row = b.rows.find((r) => r.src === b.owner) ?? codeOrder.map((src) => b.rows.find((r) => r.src === src)).find(Boolean)!;
    let name = title(clean(row.description) || b.code!);
    if (usedNames.has(name)) name = `${name} (${(b.parentKey && gb.get(b.parentKey)?.name) ?? b.code})`;
    usedNames.add(name);
    b.name = name;
    b.id = stableId(`branch:${b.code}`);
    await prisma.branch.create({
      data: {
        id: b.id, name, code: b.code, shortName: s(row.shortname), parentBranchId: b.parentKey ? gb.get(b.parentKey)!.id : null, city: s(row.city), state: s(row.state), country: "Nigeria",
        // The schema migrations' backfills for these run before any branch exists, so the loader sets them:
        // CPD (store DH) is the central store; legacy control1.roundmrn is on at CPD and Utako (UG).
        isCentralStore: b.code === "DH",
        roundMrnTotal: b.code === "DH" || b.code === "UG",
        isActive: homeKeys.has(b.key) || !!b.parentKey,
        // Sidebar switcher (user, 2026-12-14): Kia Plaza and CPD, plus Victoria Island, Abuja and Port Harcourt once
        // their database is loaded (active). Store locations and every other branch are left out.
        showInSwitcher: !b.parentKey && SWITCHER_BRANCHES.has(b.key) && homeKeys.has(b.key),
      },
    });
    const how = b.owner && !b.parentKey ? `**branch migrated from ${b.owner.db}**` : b.parentKey ? `location inside ${gb.get(b.parentKey)!.name}` : "separate branch (only a transfer counterparty in the loaded databases)";
    const legacy = b.rows.map((r) => `${r.src.db}: ${clean(r.storelocation)} "${clean(r.description)}"`).join("; ");
    add("Branches", `| ${b.code} | ${name} | ${homeKeys.has(b.key) || b.parentKey ? "active" : "inactive"} | ${how} | ${b.key} | ${legacy} |`);
  }
  for (const src of sources) src.name = gb.get(src.homeKey)!.name!;
  const branchOf = (src: Source, store: any) => { const k = src.storeKey.get(clean(store)); return k ? gb.get(k)!.id! : undefined; };
  const homeId = (src: Source) => gb.get(src.homeKey)!.id!;
  for (const src of sources) counts.push(["Branches and store locations", src.db, src.read("stores").length, src.read("stores").length, `home store ${src.home} → ${src.name} (${gb.get(src.homeKey)!.code})`]);
  counts.push(["Branches (global, after matching on BranchCode)", dbs, sources.reduce((a, x) => a + x.read("stores").length, 0), gb.size, "one branch per BranchCode; see Branches"]);

  // The migration's own user: it stands in as "made by" where a legacy login matches no employee, shown as
  // "Not recorded" (user 2026-12-24: reads better than a named account in "Requested by", "Created by"…). With
  // MIGRATION_CHECK_PASSWORD set it is also a Super Admin login for spot checks in the app; without it the account
  // is switched off with no usable password (go-live). The Super Admin role comes from the reference seed.
  const superAdmin = await prisma.role.findFirst({ where: { name: { in: ["SUPER_ADMIN", "SuperAdmin", "Super Admin"] } } });
  if (superAdmin) {
    const bcrypt = require("bcryptjs");
    const password = process.env.MIGRATION_CHECK_PASSWORD ?? "";
    const email = process.env.MIGRATION_CHECK_EMAIL || "migration@kiaplaza.local";
    await prisma.user.create({ data: { id: stableId("user:migration"), email, passwordHash: await bcrypt.hash(password || randomUUID() + randomUUID(), 10), firstName: "Not", lastName: "recorded", roleId: superAdmin.id, branchId: homeId(codeSource!), isActive: !!password } });
    console.log(password ? `Check login: ${email} (password from MIGRATION_CHECK_PASSWORD)` : `Migration user ${email} created switched off: set MIGRATION_CHECK_PASSWORD for a check login`);
  } else add("Warnings", "- No Super Admin role found after the reference seed: no login user was created.");
  const migrationUser = superAdmin ? stableId("user:migration") : null;

  // ── 1b. Units of measure (legacy unitmast) with "Decimal quantities allowed", which decides whether a part's
  // quantities may carry decimals. Shared master: a code allows decimals if any database allows it (CM is litres
  // with decimals at KP, whole at CPD), so no branch's legacy fractions are refused after go-live.
  const unitSeen = new Map<string, { description: string; decimalAllowed: boolean }>();
  for (const src of sources) {
    for (const u of existsSync(join(src.dir, "units.json")) ? src.read("units") : []) {
      const code = String(u.uom ?? "").trim().toUpperCase();
      if (!code) continue;
      const decimalAllowed = !!u.decimalallow && u.decimalallow !== "0";
      const seen = unitSeen.get(code);
      if (seen) seen.decimalAllowed ||= decimalAllowed;
      else unitSeen.set(code, { description: s(u.description) ?? code, decimalAllowed });
    }
  }
  for (const [code, u] of unitSeen) await prisma.workshopMaster.create({ data: { kind: "UOM", code, description: u.description, attributes: { decimalAllowed: u.decimalAllowed } } });
  const unitsDecimal = [...unitSeen.values()].filter((u) => u.decimalAllowed).length;
  counts.push(["Units of measure", dbs, unitSeen.size, unitSeen.size, `${unitsDecimal} allow decimal quantities (legacy unitmast.decimalallow)${DECIMAL_QTY ? "" : "; this schema keeps whole-number quantities, so decimals are rounded"}`]);

  // ── 2. Staff: designations and departments (shared masters, reused by code), employees per branch: every legacy
  // employee, leavers included, so job cards (open and history) can name their advisor, technician and delivery
  // advisor (2026-12-14). Each employee gets a login account that is switched off (isActive false, no usable password):
  // our job card links staff through their login (User). An admin gives a person access by setting their email and
  // password and switching the account on. Role from the legacy designation (table below), else "Unassigned" (no
  // permissions). Teams (legacy empgroup) load as workshop TEAM masters. ──
  const deptId = new Map<string, string>(), desigId = new Map<string, string>(), desigDesc = new Map<string, string>();
  const staffUser = new Map<string, string>(); // db|employee code → user id
  const staffName = new Map<string, string>(); // db|employee code → name
  const teamIds = new Map((await prisma.workshopMaster.findMany({ where: { kind: "TEAM" } })).map((w) => [w.code.toUpperCase(), w.id]));
  const teamFor = async (code: any) => {
    const c = s(code)?.toUpperCase();
    if (!c) return null;
    if (!teamIds.has(c)) teamIds.set(c, (await prisma.workshopMaster.create({ data: { kind: "TEAM", code: c, description: `Team ${c}` } })).id);
    return teamIds.get(c)!;
  };
  const roleByDesignation: Record<string, string> = {
    T: "Technician", SET: "Technician", WS: "Technician", M: "Engineer", SA: "ServiceAdviser", SSA: "ServiceAdviser", SM: "ServiceManager", ASM: "ServiceManager",
    S: "WorkshopManager", TK: "WorkshopManager", SS: "StoreOfficer", STORE: "StoreOfficer", DEO: "StoreOfficer", LGS: "StoreOfficer", SPM: "GeneralStoreManager",
    AS: "AccountOfficer", ACCM: "AccountManager", FM: "AccountManager", DGMA: "GeneralAccountManager", AD: "AuditOfficer", ADS: "AuditOfficer",
    CC: "CCUOfficer", CCM: "CCUManager", MWR: "WarrantyOfficer", AMWR: "WarrantyOfficer", GM: "COO", COO: "COO", CCO: "COO",
  };
  const roleIds = new Map((await prisma.role.findMany()).map((r) => [r.name, r.id]));
  const legacyRole = roleIds.get("Unassigned") ?? (await prisma.role.create({ data: { name: "Unassigned", description: "Staff whose designation matches no role. No permissions: give the person a proper role before switching their account on." } })).id;
  // One unusable password for every staff account (a random secret nobody keeps), hashed once.
  const lockedHash = await require("bcryptjs").hash(randomUUID() + randomUUID(), 10);
  const staffStats = { users: 0, byRole: new Map<string, number>(), dormant: 0 };
  for (const src of sources) {
    const designations = src.read("designations"), employees = src.read("employees");
    const letters = [...new Set([...designations.map((d) => s(d.department)), ...employees.map((e) => s(e.department))].filter(Boolean) as string[])];
    for (const d of letters.filter((d) => !deptId.has(d))) deptId.set(d, (await prisma.workshopMaster.create({ data: { kind: "DEPARTMENT", code: d, description: `Department ${d}` } })).id);
    add("Warnings", `- ${src.db}: legacy keeps departments as single letters (${letters.join(", ")}) with no names. They loaded as "Department X (legacy)": rename them in Workshop masters (D8).`);
    let newDesig = 0;
    for (const d of designations) {
      const code = s(d.designation)!, desc = s(d.description) ?? code;
      if (desigId.has(code)) { if (desigDesc.get(code)!.toUpperCase() !== desc.toUpperCase()) add("Staff — designation differs between databases", `| ${code} | ${desigDesc.get(code)} | ${src.db}: ${desc} |`); continue; }
      const w = await prisma.workshopMaster.create({
        data: {
          kind: "DESIGNATION", code, description: desc, shortDescription: s(d.shortdescription),
          attributes: { hierarchy: int(d.heirarchy), department: s(d.department), containsGroup: s(d.containsgroup) === "Y", canReceiveVehicle: !!d.canreceive, canDeliverVehicle: !!d.candeliver },
        },
      });
      desigId.set(code, w.id); desigDesc.set(code, desc); newDesig++;
    }
    const branchCode = gb.get(src.homeKey)!.code!;
    let dormant = 0, users = 0;
    for (const e of employees) {
      const code = String(e.employee).trim();
      const name = s(e.name) ?? code;
      const [firstName, ...rest] = name.split(/\s+/);
      const roleName = roleByDesignation[s(e.designation)?.toUpperCase() ?? ""];
      const roleId = (roleName && roleIds.get(roleName)) || legacyRole;
      const userId = randomUUID();
      // Placeholder address: unique per database and code; replaced with the person's real email when they get access.
      const email = `${code}.${branchCode}`.toLowerCase().replace(/[^a-z0-9.]/g, "-") + "@kiamotors.com";
      await prisma.user.create({ data: { id: userId, email, passwordHash: lockedHash, firstName: firstName || code, lastName: rest.join(" ") || "-", roleId, branchId: homeId(src), isActive: false } });
      staffUser.set(`${src.db}|${code.toUpperCase()}`, userId);
      staffName.set(`${src.db}|${code.toUpperCase()}`, name);
      users++;
      staffStats.byRole.set(roleName && roleIds.get(roleName) ? roleName : "Unassigned", (staffStats.byRole.get(roleName && roleIds.get(roleName) ? roleName : "Unassigned") ?? 0) + 1);
      await prisma.employee.create({
        data: {
          code, name, branchId: homeId(src), designationId: desigId.get(s(e.designation) ?? "") ?? null, departmentId: deptId.get(s(e.department) ?? "") ?? null,
          teamId: await teamFor(e.empgroup), userId,
          employeeType: s(e.emptype) === "C" ? "CONTRACT" : "OWN", dateOfBirth: e.dateofbirth ? lagos(e.dateofbirth) : null, qualification: s(e.qualification), bloodGroup: s(e.bloodgroup),
          experienceYears: e.experience || null, block: s(e.block), street: s(e.street), district: s(e.district), city: s(e.city), state: s(e.state), pin: s(e.pin), phone: s(e.phone),
          joinDate: e.empjoindate ? lagos(e.empjoindate) : null, leftDate: e.empleftdate ? lagos(e.empleftdate) : null,
        },
      });
      // Older exports carry no "active" column: every row was active.
      if (e.active === 0 && !e.empleftdate) { dormant++; add("Staff — no leaving date in legacy, but not on any job in the last year", `| ${src.db} | ${code} | ${name} | ${s(e.designation) ?? ""} | ${e.empjoindate ?? ""} |`); }
    }
    staffStats.users += users; staffStats.dormant += dormant;
    const noJobs = src.read("open_jobs").length === 0 && src.read("vehicles").length === 0;
    const active = employees.filter((e) => e.active !== 0).length;
    counts.push(["Staff (employees)", src.db, employees.length, employees.length, `every legacy employee, leavers included: ${active} active (${noJobs ? "no leaving date; no workshop in this database, so no activity test" : `no leaving date, and named on a job card or labour line in the year to ${cutover} (or joined in it)`}), ${employees.filter((e) => e.empleftdate).length} with a leaving date, ${dormant} with no leaving date but not on any job in the last year (listed: set their leaving date in Staff if they have left); ${designations.length} designations (${newDesig} new). ${users} login accounts, all switched off`]);
  }
  counts.push(["Staff login accounts", dbs, staffStats.users, staffStats.users, `one per employee, switched off with no usable password and a placeholder email (code.branch@kiamotors.com), so job cards can name their staff; roles: ${[...staffStats.byRole].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(", ")}. Give access by setting the email and password and switching the account on`]);
  add("Staff — role per legacy designation", "| Legacy designation | Role |\n|---|---|\n" + Object.entries(roleByDesignation).map(([d, r]) => `| ${d} | ${r} |`).join("\n") + "\n| any other | Unassigned (no permissions) |");

  // ── 2b. Workshop bays (legacy BayMast): each code once, first database first. A bay our reference seed already has
  // takes legacy's description and category; seed bays legacy does not have are listed (not removed). ──
  const bayIds = new Map((await prisma.workshopMaster.findMany({ where: { kind: "BAY" } })).map((w) => [w.code.toUpperCase(), w.id]));
  const seedBays = new Set(bayIds.keys());
  const legacyBays = new Set<string>();
  const bayCat: Record<string, string> = { S: "SERVICE", P: "PDI", D: "ACCIDENTAL" };
  for (const src of sources) {
    for (const b of existsSync(join(src.dir, "bays.json")) ? src.read("bays") : []) {
      const code = s(b.bay)?.toUpperCase();
      if (!code || legacyBays.has(code)) continue;
      legacyBays.add(code);
      const data = { description: s(b.baydesc) ?? code, attributes: { bayCategory: bayCat[s(b.baycategory)?.toUpperCase() ?? ""] ?? null } };
      if (bayIds.has(code)) await prisma.workshopMaster.update({ where: { id: bayIds.get(code)! }, data });
      else bayIds.set(code, (await prisma.workshopMaster.create({ data: { kind: "BAY", code, ...data } })).id);
    }
  }
  const seedOnly = [...seedBays].filter((c) => !legacyBays.has(c));
  counts.push(["Workshop bays", dbs, legacyBays.size, legacyBays.size, `legacy BayMast; ${[...legacyBays].filter((c) => seedBays.has(c)).length} were already in the reference seed (legacy description kept)${seedOnly.length ? `; ${seedOnly.length} seed bays not in legacy left as they are: ${seedOnly.join(", ")}` : ""}`]);
  // Job card staff, bay and team from the legacy codes; codes that match nothing are counted per field.
  const jobLinkMiss = new Map<string, Map<string, number>>();
  const miss = (field: string, code: string) => { const m = jobLinkMiss.get(field) ?? jobLinkMiss.set(field, new Map()).get(field)!; m.set(code, (m.get(code) ?? 0) + 1); };
  const staffOf = (src: Source, code: any, field: string) => { const c = s(code)?.toUpperCase(); if (!c) return null; const id = staffUser.get(`${src.db}|${c}`); if (!id) miss(field, `${src.db} ${c}`); return id ?? null; };
  const bayOf = (src: Source, code: any) => { const c = s(code)?.toUpperCase(); if (!c) return null; const id = bayIds.get(c); if (!id) miss("Bay", `${src.db} ${c}`); return id ?? null; };

  // ── 2c. "Made by" (2026-12-14). Legacy documents record the login that made them (UserID, a login name such as
  // IDOWU). Legacy UserHead maps each login to an employee code (UserHead.UserName, e.g. IDOWU → B005); the
  // employee's switched-off account (section 2) becomes the record's creator where our model has a user field.
  // Logins match case-insensitively, within the document's own database. Only UserID, UserName and IsDeleted are
  // exported; never the password. Logins that match no employee are counted per document type and listed. ──
  const loginUser = new Map<string, string>(); // db|LOGIN → user id
  const loginCode = new Map<string, string>(); // db|LOGIN → employee code ("" when UserHead names none)
  for (const src of sources) {
    for (const u of existsSync(join(src.dir, "userheads.json")) ? src.read("userheads") : []) {
      const login = s(u.userid)?.toUpperCase();
      if (!login) continue;
      const code = s(u.username)?.toUpperCase() ?? "";
      loginCode.set(`${src.db}|${login}`, code);
      const id = code ? staffUser.get(`${src.db}|${code}`) : undefined;
      if (id) loginUser.set(`${src.db}|${login}`, id);
    }
  }
  const madeByStats = new Map<string, { doc: string; db: string; total: number; matched: number; blank: number; miss: Map<string, number> }>();
  const madeBy = (src: Source, login: any, doc: string): string | null => {
    const key = `${doc}|${src.db}`;
    const st = madeByStats.get(key) ?? madeByStats.set(key, { doc, db: src.db, total: 0, matched: 0, blank: 0, miss: new Map() }).get(key)!;
    st.total++;
    const l = s(login)?.toUpperCase();
    if (!l) { st.blank++; return null; }
    const id = loginUser.get(`${src.db}|${l}`);
    if (id) { st.matched++; return id; }
    st.miss.set(l, (st.miss.get(l) ?? 0) + 1);
    return null;
  };
  // The staff account of a legacy login, without counting it in the "Made by" report (stock movements: the document
  // that moved the stock already counts its maker).
  const loginId = (src: Source, login: any): string | null => { const l = s(login)?.toUpperCase(); return (l && loginUser.get(`${src.db}|${l}`)) || null; };
  // The employee's name for a legacy login (else the login itself), for "Prepared by" where our model has no user field.
  const loginName = (src: Source, login: any) => { const l = s(login)?.toUpperCase(); if (!l) return null; const c = loginCode.get(`${src.db}|${l}`); return (c && staffName.get(`${src.db}|${c}`)) || s(login); };
  // Notes and remarks: legacy's own remarks first, then legacy details with plain labels; never generated wording (user, 2026-12-14).
  const details = (...parts: any[]) => parts.filter((x) => x !== null && x !== undefined && x !== false && String(x).trim() !== "").join("; ") || null;
  const naira = (label: string, v: any) => (Number(v) ? `${label} ₦${money(Number(v))}` : null);
  // Why a login matched no one, for the report.
  const loginWhy = (db: string, login: string) => {
    const code = loginCode.get(`${db}|${login}`);
    return code === undefined ? "login not in legacy UserHead" : code === "" ? "UserHead names no employee code" : `UserHead employee code ${code} is not in legacy Employee`;
  };

  // ── 3. Part categories (Category; one row per code, CPD first, KIA make first) ──
  const cats = new Map<string, R>();
  for (const src of partOrder) {
    for (const c of [...src.read("categories")].sort((a, b) => (a.make === "KIA" ? 0 : 1) - (b.make === "KIA" ? 0 : 1))) {
      const first = cats.get(c.category);
      if (first) { if (first.multiply !== c.multiply) add("Part master", `- Category ${c.category}: ${src.db} make ${c.make} has multiplier ${c.multiply}; ${first.db} make ${first.make} (${first.multiply}) is kept.`); continue; }
      cats.set(c.category, { ...c, db: src.db });
    }
  }
  await prisma.partCategory.createMany({ data: [...cats.values()].map((c) => ({ code: c.category, description: c.categorydesc ?? c.category, markupMultiplier: c.multiply ?? 1 })), skipDuplicates: true });
  // ── 3a. Each database's own category percentages (Category.discountper, handlingper, DirectCostPer,
  // OperationalCostPer) → PartCategoryBranchSetting for that database's home branch (2026-12-17). The counter sale
  // takes its default handling % from here (Lagos 9% on most categories). Legacy values as they are; KIA make first.
  for (const src of sources) {
    const branchId = gb.get(src.homeKey)!.id!;
    const seen = new Set<string>();
    const rows: Prisma.PartCategoryBranchSettingCreateManyInput[] = [];
    for (const c of [...src.read("categories")].sort((a, b) => (a.make === "KIA" ? 0 : 1) - (b.make === "KIA" ? 0 : 1))) {
      if (seen.has(c.category) || !cats.has(c.category)) continue;
      seen.add(c.category);
      rows.push({ categoryCode: c.category, branchId, discountPercent: c.discountper ?? 0, handlingPercent: c.handlingper ?? 0, directCostPercent: c.directcostper ?? 0, operationalCostPercent: c.operationalcostper ?? 0 });
    }
    await prisma.partCategoryBranchSetting.createMany({ data: rows, skipDuplicates: true });
    const pct = (k: keyof Prisma.PartCategoryBranchSettingCreateManyInput) => rows.filter((r) => Number(r[k])).length;
    counts.push(["Part category percentages (Category)", src.db, src.read("categories").length, rows.length, `for ${src.name}: discount on ${pct("discountPercent")}, handling on ${pct("handlingPercent")}, direct cost on ${pct("directCostPercent")}, operational cost on ${pct("operationalCostPercent")} categories`]);
  }

  // ── 4. Part master: every database's partmast, one record per number + flag. ──
  // The first database to have a number + flag wins (CPD: Mobis price list); later ones are compared and differences listed.
  // The O (original) row is the main part; other flags become source records "<number>-<flag>" (as Part Master numbers them).
  const taxMap: Record<string, string> = { A: "SPARES", B: "OIL", C: "ACCESSORIES" };
  const partId = new Map<string, string>(); // NUMBER|FLAG → id
  const partRate = new Map<string, number>();
  const partFirst = new Map<string, R>();
  const mainOf = new Map<string, string>();
  const mainNumber = new Map<string, string>(); // upper-cased number → the main part's number as loaded
  // partCode is unique: a numbered suffix covers a clash, as InventoryService.generatePartCode does.
  const codesUsed = new Set<string>();
  const partCode = (want: string) => { let c = want; for (let i = 2; codesUsed.has(c.toUpperCase()); i++) c = `${want}-${i}`; codesUsed.add(c.toUpperCase()); return c; };
  const srcIdx = new Map(partOrder.map((x, i) => [x, i]));
  const allParts = sources.flatMap((src) => src.read("parts").map((p): R => ({ ...p, src })));
  allParts.sort((a, b) => (a.partflag === "O" ? 0 : 1) - (b.partflag === "O" ? 0 : 1) || srcIdx.get(a.src)! - srcIdx.get(b.src)! || (a.make === "KIA" ? 0 : 1) - (b.make === "KIA" ? 0 : 1));
  const mains: R[] = [], sourceRecs: R[] = [];
  const perSrc = new Map<Source, { rows: number; added: number; reused: number; dupMake: number; diff: number }>(sources.map((x) => [x, { rows: 0, added: 0, reused: 0, dupMake: 0, diff: 0 }]));
  const diffFields = new Map<string, number>();
  let wtySources = 0;
  const norm = (t: any) => String(t ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  for (const p of allParts) {
    const st = perSrc.get(p.src)!;
    st.rows++;
    const number = String(p.part).toUpperCase();
    const key = `${number}|${p.partflag}`;
    const first = partFirst.get(key);
    if (first) {
      if (first.src === p.src) { st.dupMake++; add("Part master — same number under two makes", `| ${p.src.db} | ${p.part} | ${p.partflag} | ${p.make} | ${p.partdesc ?? ""} |`); continue; }
      st.reused++;
      const diffs: [string, any, any][] = [];
      if (norm(first.partdesc) !== norm(p.partdesc)) diffs.push(["description", first.partdesc, p.partdesc]);
      if (Math.abs((first.dlrrate ?? 0) - (p.dlrrate ?? 0)) >= 0.01) diffs.push(["dealer rate", money(first.dlrrate ?? 0), money(p.dlrrate ?? 0)]);
      if (Math.abs((first.rtlrate ?? 0) - (p.rtlrate ?? 0)) >= 0.01) diffs.push(["retail rate", money(first.rtlrate ?? 0), money(p.rtlrate ?? 0)]);
      if (norm(first.make) !== norm(p.make)) diffs.push(["make", first.make, p.make]);
      if (norm(first.partcategory) !== norm(p.partcategory)) diffs.push(["category", first.partcategory, p.partcategory]);
      if (diffs.length) st.diff++;
      for (const [f, a, b] of diffs) { diffFields.set(f, (diffFields.get(f) ?? 0) + 1); add("Part master — differs between databases (first database kept)", `| ${p.part} | ${p.partflag} | ${f} | ${first.src.db}: ${a ?? ""} | ${p.src.db}: ${b ?? ""} |`); }
      continue;
    }
    st.added++;
    partFirst.set(key, p);
    const id = randomUUID();
    partId.set(key, id);
    partRate.set(key, p.dlrrate ?? 0);
    const main = mainOf.get(number);
    if (!main) { mainOf.set(number, id); mainNumber.set(number, p.part); }
    if (main && p.wty) wtySources++;
    (main ? sourceRecs : mains).push({
      // A source record carries its main part's real number (2026-12-15, part-source-numbers); its source is partFlag.
      // partCode as the app sets it: the number for a main part, "<number>-<source>" for a source record.
      id, partNumber: main ? mainNumber.get(number)! : p.part, partCode: partCode(main ? `${mainNumber.get(number)}-${p.partflag}` : p.part), sourceOfPartId: main ?? null,
      name: s(p.partdesc) ?? p.part, partFlag: p.partflag, partType: p.parttype || "S", uom: (s(p.uom) ?? "NOS").toUpperCase(),
      unitPrice: p.dlrrate ?? 0, retailRate: p.rtlrate ?? 0, taxable: p.taxable === null ? true : !!p.taxable,
      priceCategoryCode: cats.has(p.partcategory) ? p.partcategory : null, taxCategory: s(p.taxcategory), reportTaxCategoryCode: taxMap[String(p.taxcategory ?? "").toUpperCase()] ?? null,
      minLevel: p.minqty || null, maxLevel: p.maxqty || null, reorderQty: p.reorderqty || null, moq: p.moq || null,
      // Our source records are never warranty parts (SparePart_source_record_check).
      warrantyApplicable: !main && !!p.wty, warrantyRate: p.warrrate || null, vehicleSystem: s(p.vehiclesystem), vehicleGroup: s(p.vehiclegroup),
      basicRate: p.basicrate || null, nspDate: p.nspdate ? lagos(p.nspdate) : null, blockReserve: !!p.blockreserve, underAmc: !!p.underamc,
      // Legacy NCADATE (the part is no longer available from Mobis) is our nlaDate (doc/masters.md).
      nlaDate: p.ncadate && p.ncadate > "1900-01-01" ? lagos(p.ncadate) : null,
      conversionFactor: p.conversionfactor || 1,
      // Models the part fits (legacy partmodel: Mobis model codes, comma-separated, as legacy has them); "all models"
      // (allmodelpart) or none given loads blank, which the app reads as all models. Top-N and top-350 mover flags.
      applicableModels: p.allmodelpart ? [] : [...new Set(String(p.partmodel ?? "").split(",").map((m) => m.trim().toUpperCase()).filter((m) => m && m.length <= 20))],
      includeInTopN: !!p.topnparts, topMover: !!p.top350,
      ...(p.created && p.created > "1900-01-01" ? { createdAt: lagos(p.created) } : {}),
    });
    if (p.partcategory && !cats.has(p.partcategory)) add("Part master — unknown category", `| ${p.src.db} | ${p.part} | ${p.partcategory} |`);
  }
  for (const c of chunk(mains)) await prisma.sparePart.createMany({ data: c as Prisma.SparePartCreateManyInput[] });
  for (const c of chunk(sourceRecs)) await prisma.sparePart.createMany({ data: c as Prisma.SparePartCreateManyInput[] });
  // "Added by" for migrated parts (user, 2026-12-17): SparePart has no created-by column; the app records who added a
  // part as a PartRateHistory ADDED row (and in ChangeLog, whose triggers are paused during the load). Legacy keeps the
  // login on partmast.UserId and the date on CreationDate, so each part gets one ADDED row on that date. Legacy's own
  // PartRateHistory 'A' rows are a one-off 2011-03-15 seed, not real additions, so they are not used here. Rates are
  // left blank: legacy does not keep the rate a part was added at (only today's), and a blank old rate leaves dated
  // stock valuation on the current rate (dealerRateOn). UserId may be the last login to save the part, not the first.
  const addedRows: Prisma.PartRateHistoryCreateManyInput[] = [];
  let addedNoDate = 0;
  for (const r of [...mains, ...sourceRecs]) {
    const p = partFirst.get(`${String(r.partNumber).toUpperCase()}|${r.partFlag}`);
    if (!p) continue;
    if (!(p.created && p.created > "1900-01-01")) { addedNoDate++; continue; }
    addedRows.push({
      partId: r.id, partNumber: r.partNumber, description: r.name, partFlag: r.partFlag, priceCategoryCode: r.priceCategoryCode,
      action: "ADDED", changedById: madeBy(p.src, p.userid, "Parts added (partmast.UserId)"), changedAt: lagos(p.created),
    });
  }
  for (const c of chunk(addedRows)) await prisma.partRateHistory.createMany({ data: c });
  counts.push(["Parts added (rate history ADDED rows)", dbs, mains.length + sourceRecs.length, addedRows.length, `one per part dated partmast.CreationDate, by partmast.UserId (matched logins: see "Made by"); ${addedNoDate} part(s) have no creation date and get no row`]);
  const partName =new Map([...mains, ...sourceRecs].map((p) => [p.id as string, p.name as string]));
  const partTaxable = new Map([...mains, ...sourceRecs].map((p) => [p.id as string, p.taxable !== false]));
  // Legacy PARTBAL rows whose part number does not equal partmast's because of a legacy fault: a hidden NBSP or a
  // space (PARTBAL "REFINISH COMP5000", partmast "Refinish comp<NBSP>5000"), or the number cut short (PARTBAL
  // "SAE 0W-20 MOTOR OI", partmast "SAE 0W-20 MOTOR OIL"). Matched without spaces and case, then as the start of
  // exactly one partmast number of the same flag; anything else stays unmatched.
  const squash = (part: any) => String(part).replace(/[\s\u00a0]+/g, "").toUpperCase();
  const bySquash = new Map<string, string[]>();
  for (const [k, id] of partId) {
    const [num, flag] = [k.slice(0, k.lastIndexOf("|")), k.slice(k.lastIndexOf("|") + 1)];
    const sk = `${squash(num)}|${flag}`;
    bySquash.set(sk, [...(bySquash.get(sk) ?? []), id]);
  }
  const faultyPart = (part: any, flag: any): { id: string; how: string } | null => {
    const sq = squash(part), exact = bySquash.get(`${sq}|${flag}`);
    if (exact?.length === 1) return { id: exact[0], how: "spaces or hidden characters differ" };
    if (sq.length < 8) return null;
    const starts = [...bySquash].filter(([k, ids]) => ids.length === 1 && k.endsWith(`|${flag}`) && k.startsWith(sq) && k.length > sq.length + flag.length + 1);
    return starts.length === 1 ? { id: starts[0][1][0], how: "number cut short in PARTBAL" } : null;
  };
  if (wtySources) add("Warnings", `- ${wtySources} legacy parts with flag A/F/L are marked warranty-applicable. They load as source records, which our system never treats as warranty parts, so the flag is dropped.`);
  for (const src of sources) {
    const st = perSrc.get(src)!;
    counts.push(["Parts (partmast)", src.db, st.rows, st.added, `${st.added} new${st.reused ? `, ${st.reused} already loaded from an earlier database (${st.diff} differ: listed)` : ""}${st.dupMake ? `; ${st.dupMake} skipped as the same number + flag under another make` : ""}`]);
  }
  counts.push(["Parts (global)", dbs, allParts.length, mains.length + sourceRecs.length, `${mains.length} main parts + ${sourceRecs.length} source records (A/F/L flags); differences: ${[...diffFields].map(([f, n]) => `${n} ${f}`).join(", ") || "none"}`]);

  // ── 4b. Alternate parts (AlterPart). Legacy links are undirected and fn_Alterpart walks them to the whole family, so
  // a family = a connected group of part numbers, links from every database joined. Ours is one level deep: one MAIN
  // part, the rest ALTERNATE pointing at it (source records follow their own main record, as legacy returns every flag).
  // Main part of a family: the latest NSP date (the current Mobis number), then the highest dealer rate, then part number.
  const mainRec = new Map(mains.map((p) => [p.id as string, p]));
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; let y = x; while (parent.get(y) !== r) { const n = parent.get(y)!; parent.set(y, r); y = n; } return r; };
  const linkDbs = new Map<string, Set<string>>(); // family member → databases that link it
  for (const src of sources) {
    let rows = 0, used = 0;
    const missing = new Set<string>();
    for (const a of src.read("alternates")) {
      rows++;
      const p = String(a.part).toUpperCase(), r = String(a.root).toUpperCase();
      if (p === r) { rows--; continue; } // a self-link once hidden characters are trimmed
      const miss = [p, r].filter((x) => !mainOf.has(x));
      if (miss.length) { for (const x of miss) if (!missing.has(x)) { missing.add(x); add("Alternate parts — part not in any part master (link not loaded)", `| ${src.db} | ${x} | ${x === p ? r : p} |`); } continue; }
      used++;
      for (const x of [p, r]) { if (!parent.has(x)) parent.set(x, x); (linkDbs.get(x) ?? linkDbs.set(x, new Set()).get(x)!).add(src.db); }
      parent.set(find(p), find(r));
    }
    counts.push(["Alternate part links (AlterPart)", src.db, rows, used, `links between two different parts; ${rows - used} name a part in no loaded part master (${missing.size} part numbers: listed)`]);
  }
  const families = groupBy([...parent.keys()], find);
  let altCount = 0, crossDb = 0, largest = 0;
  const altUpdates: { id: string; mainPartId: string }[] = [];
  const nsp = (p: R) => (p.nspDate ? (p.nspDate as Date).getTime() : 0);
  for (const members of families.values()) {
    const recs = members.map((n) => ({ n, p: mainRec.get(mainOf.get(n)!)! }));
    recs.sort((a, b) => nsp(b.p) - nsp(a.p) || (b.p.unitPrice ?? 0) - (a.p.unitPrice ?? 0) || a.n.localeCompare(b.n));
    const [head, ...rest] = recs;
    for (const r of rest) altUpdates.push({ id: r.p.id, mainPartId: head.p.id });
    altCount += rest.length;
    largest = Math.max(largest, members.length);
    const dbsIn = new Set(members.flatMap((n) => [...linkDbs.get(n)!]));
    if (dbsIn.size > 1) crossDb++;
    if (members.length >= 6) add("Alternate parts — largest families (check the main part)", `| ${head.n} | ${members.length} | ${rest.map((r) => r.n).join(", ")} | ${[...dbsIn].join(", ")} |`);
  }
  for (const c of chunk(altUpdates, 500)) {
    await prisma.$transaction(c.map((u) => prisma.sparePart.update({ where: { id: u.id }, data: { role: "ALTERNATE", mainPartId: u.mainPartId } })));
  }
  counts.push(["Alternate part families", dbs, parent.size, altCount, `${families.size} families of ${parent.size} part numbers: ${families.size} main parts + ${altCount} alternates (largest family ${largest}); ${crossDb} families joined from links in more than one database. Main part = latest NSP date, then highest dealer rate (${[...families.values()].filter((m) => m.some((n) => mainRec.get(mainOf.get(n)!)!.nspDate)).length} families have an NSP date; the rest go by dealer rate). Which part is main changes no lookup: every part finds its whole family`]);

  // ── 4c. Mobis catalogue (2026-12-14): legacy FullpartList (the same list in every database) → PartCatalogueItem,
  // field for field, as the app's price-list upload stores it. Taken from CPD's copy (the true source for part
  // details), else the next database that exported it. One row per part number (our key): the latest; numbers legacy lists twice are reported. ──
  {
    const catSrc = partOrder.find((x) => existsSync(join(x.dir, "hist", "catalogue.json")));
    if (catSrc) {
      const rows: R[] = readJson(join(catSrc.dir, "hist", "catalogue.json"));
      const seen = new Set<string>();
      const data: R[] = [];
      for (const r of rows) {
        const no = s(r.part);
        if (!no || seen.has(no)) continue;
        seen.add(no);
        const at = r.created ? lagos(r.created) : new Date();
        data.push({ partNumber: no, name: s(r.partdesc) ?? no, partFlag: s(r.partflag) ?? "O", partType: s(r.parttype) ?? "S", uom: s(r.uom) ?? "UNIT",
          taxable: r.taxable !== false, priceCategoryCode: s(r.partcategory), dealerRate: Number(r.dlrrate) || 0, retailRate: r.rtlrate === null || r.rtlrate === undefined ? null : Number(r.rtlrate), createdAt: at, updatedAt: at });
      }
      for (const c of chunk(data, 5000)) await prisma.partCatalogueItem.createMany({ data: c as any, skipDuplicates: true });
      const dupFile = join(catSrc.dir, "hist", "catalogue_dups.json");
      const dups: R[] = existsSync(dupFile) ? readJson(dupFile) : [];
      for (const d of dups) add("Mobis catalogue — part number listed more than once (latest kept)", `| ${d.part} | ${d.n} | ${d.partdesc ?? ""} |`);
      // The other databases hold their own copy of the list (2026-12-17 on 10.1.172.133: KP and CPD have the same
      // 606,376 parts, descriptions and dealer rates; CPD moved 19 wheels to category X/Z, changing their retail rate).
      // CPD's copy is kept (true source for part details); every difference is listed, as for partmast.
      const loaded = new Map(data.map((d) => [String(d.partNumber), d]));
      for (const other of partOrder.filter((x) => x !== catSrc && existsSync(join(x.dir, "hist", "catalogue.json")))) {
        const seenOther = new Set<string>();
        let onlyThere = 0, differ = 0;
        for (const r of readJson(join(other.dir, "hist", "catalogue.json")) as R[]) {
          const no = s(r.part);
          if (!no || seenOther.has(no)) continue;
          seenOther.add(no);
          const d = loaded.get(no);
          if (!d) { onlyThere++; add(`Mobis catalogue — part only in ${other.db}'s copy (not loaded)`, `| ${no} | ${s(r.partdesc) ?? ""} | ${money(Number(r.dlrrate) || 0)} |`); continue; }
          const diffs: string[] = [];
          if (norm(d.name) !== norm(s(r.partdesc) ?? no)) diffs.push(`description ${d.name} / ${s(r.partdesc) ?? ""}`);
          if ((d.priceCategoryCode ?? "") !== (s(r.partcategory) ?? "")) diffs.push(`category ${d.priceCategoryCode ?? "-"} / ${s(r.partcategory) ?? "-"}`);
          if (Math.abs(Number(d.dealerRate) - (Number(r.dlrrate) || 0)) >= 0.01) diffs.push(`dealer rate ${money(Number(d.dealerRate))} / ${money(Number(r.dlrrate) || 0)}`);
          if (Math.abs(Number(d.retailRate ?? 0) - (Number(r.rtlrate) || 0)) >= 0.01) diffs.push(`retail rate ${money(Number(d.retailRate ?? 0))} / ${money(Number(r.rtlrate) || 0)}`);
          if (diffs.length) { differ++; add(`Mobis catalogue — ${catSrc.db} (loaded) differs from ${other.db}`, `| ${no} | ${diffs.join("; ")} |`); }
        }
        counts.push(["Mobis catalogue — other copy compared", other.db, seenOther.size, 0, `${differ} part(s) differ from ${catSrc.db}'s copy (kept), ${onlyThere} only in ${other.db}'s copy: listed`]);
      }
      const last = rows.reduce((m, r) => (r.created && r.created > m ? r.created : m), "");
      counts.push(["Mobis catalogue (FullpartList)", catSrc.db, rows.length, data.length, `every part in legacy's Mobis catalogue, last updated ${last || "-"}; ${dups.length} part numbers listed more than once (latest kept, listed). Later Mobis bulletins are uploaded on the Mobis Catalogue page`]);
    } else add("Warnings", "- Mobis catalogue not loaded: no database exported it (export.ps1 -AllHistory -History catalogue).");
  }

  // ── 4d. Part rate history (2026-12-17, user: every year): legacy PartRateHistory 'E' (rate edits, by hand or a
  // SUPERVISOR price run) → EDITED, 'D' (part deleted from Part Master) → DELETED, as legacy has them. Each part's
  // history comes from the database its details were loaded from (CPD first), so it chains to the rate we loaded: the
  // stock reports value a date at the old rate of the first change after it (dealerRateOn). A part no longer in any
  // Part Master takes the first database (in partOrder) that has history for it. The 'A' seed of 2011-03-15 is not
  // exported (section 4 writes ADDED rows). Legacy price runs are not rebuilt as PartPriceAdjustment rows (user,
  // 2026-12-17): legacy kept no record of a run, so these rows carry no adjustment. ──
  // partFirst keys are legacy numbers as exported (upper-cased, untrimmed); history tables may space them differently.
  const keyTrim = new Map([...partFirst.keys()].map((k) => { const [n, f] = k.split("|"); return [`${n.trim()}|${f.trim().toUpperCase()}`, k]; }));
  const histPartKey = (part: any, flag: any) => {
    const exact = `${String(part ?? "").toUpperCase()}|${flag}`;
    return partFirst.has(exact) ? exact : keyTrim.get(`${String(part ?? "").toUpperCase().trim()}|${String(flag ?? "O").trim().toUpperCase()}`);
  };
  {
    const loadedPart = new Map([...mains, ...sourceRecs].map((p) => [p.id as string, p]));
    const goneFrom = new Map<string, Source>();
    let total = 0;
    for (const src of partOrder) {
      const dir = join(src.dir, "hist");
      const years = existsSync(dir) ? readdirSync(dir).map((f) => /^rates_(\d{4})\.json$/.exec(f)?.[1]).filter(Boolean).sort() as string[] : [];
      if (!years.length) continue;
      const st = { rows: 0, edited: 0, deleted: 0, otherDb: 0, gone: 0, goneOtherDb: 0, afterCutover: 0, noRate: 0 };
      for (const y of years) {
        const data: Prisma.PartRateHistoryCreateManyInput[] = [];
        for (const r of readJson(join(dir, `rates_${y}.json`)) as R[]) {
          st.rows++;
          const flag = s(r.partflag) ?? "O";
          const key = histPartKey(r.part, r.partflag);
          const first = key ? partFirst.get(key) : undefined;
          if (first && first.src !== src) { st.otherDb++; continue; }
          if (!first) {
            const gk = `${String(r.part ?? "").toUpperCase().trim()}|${flag.toUpperCase()}`;
            const from = goneFrom.get(gk) ?? goneFrom.set(gk, src).get(gk)!;
            if (from !== src) { st.goneOtherDb++; continue; }
            st.gone++;
          }
          const pid = key ? partId.get(key) ?? null : null;
          const part = pid ? loadedPart.get(pid) : undefined;
          const deleted = String(r.ae).toUpperCase() === "D";
          const at = new Date(`${r.d}T${/^\d{2}:\d{2}:\d{2}$/.test(String(r.t)) ? r.t : "00:00:00"}+01:00`);
          if (at > cutoverAt) st.afterCutover++;
          const num = (v: any) => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
          if (num(r.olddr) === num(r.newdr) && num(r.oldrr) === num(r.newrr) && !deleted) st.noRate++;
          data.push({
            partId: pid, partNumber: (part?.partNumber as string) ?? s(r.part) ?? "", description: s(r.partdesc) ?? (part?.name as string) ?? s(r.part) ?? "",
            partFlag: flag, priceCategoryCode: s(r.partcategory), action: deleted ? "DELETED" : "EDITED",
            oldDealerRate: num(r.olddr), newDealerRate: num(r.newdr), oldRetailRate: num(r.oldrr), newRetailRate: num(r.newrr),
            changedById: madeBy(src, r.userid, "Part rate history (PartRateHistory)"), changedAt: at,
          });
          if (deleted) st.deleted++; else st.edited++;
        }
        for (const c of chunk(data, 5000)) await prisma.partRateHistory.createMany({ data: c });
        total += data.length;
      }
      counts.push(["Part rate history (PartRateHistory)", src.db, st.rows, st.edited + st.deleted, `${years[0]}–${years[years.length - 1]}: ${st.edited} rate edits (${st.noRate} saved with no rate change, as legacy logged them) and ${st.deleted} deletions; ${st.otherDb} rows of parts whose details came from another database not loaded (that database's history is); ${st.gone} rows of parts in no Part Master (no part link)${st.goneOtherDb ? `, ${st.goneOtherDb} more already taken from an earlier database` : ""}${st.afterCutover ? `; ${st.afterCutover} dated after the cutover (the rates load as the backup has them)` : ""}. Legacy 'A' rows (one-off 2011-03-15 seed) not exported`]);
    }
    if (ALL && !total) add("Warnings", "- Part rate history not loaded: no database exported it (export.ps1 -AllHistory -History rates).");
  }

  // ── 4e. Part bin history (2026-12-17): legacy PartBinHistory, every row, as legacy has it. Bins belong to a store,
  // so each database's history loads for its own stores (store → branch as everywhere; not subject to the CPD rule
  // for part details). ChangeFrom P = Part Master, B = stock taking "Update Bin Location in Part Master". A B row gets its
  // stock take in section 26b (legacy PartBinHistory names no batch; PSTBinLocationUpdate does, table 47 review). ──
  const binFromCount: { id: string; key: string }[] = [];
  {
    let total = 0;
    for (const src of sources) {
      const file = join(src.dir, "hist", "bins.json");
      if (!existsSync(file)) continue;
      const st = { rows: 0, noPart: 0, noBranch: 0, stockTake: 0, afterCutover: 0 };
      const data: Prisma.PartBinHistoryCreateManyInput[] = [];
      for (const r of readJson(file) as R[]) {
        st.rows++;
        const key = histPartKey(r.part, r.partflag);
        const pid = key ? partId.get(key) : undefined;
        if (!pid) { st.noPart++; add("Part bin history — not loaded (part not in the part master)", `| ${src.db} | ${r.store} | ${r.part} | ${r.partflag} | ${r.d} |`); continue; }
        const branchId = branchOf(src, r.store);
        if (!branchId) { st.noBranch++; add("Part bin history — not loaded (store not a branch)", `| ${src.db} | ${r.store} | ${r.part} | ${r.partflag} | ${r.d} |`); continue; }
        const at = new Date(`${r.d}T${/^\d{2}:\d{2}:\d{2}$/.test(String(r.t)) ? r.t : "00:00:00"}+01:00`);
        if (at > cutoverAt) st.afterCutover++;
        const fromCount = String(r.changefrom ?? "").trim().toUpperCase() === "B";
        if (fromCount) st.stockTake++;
        const id = randomUUID();
        if (fromCount) binFromCount.push({ id, key: `${src.db}|${clean(r.store)}|${key}|${String(r.d).slice(0, 10)}` });
        data.push({
          id, partId: pid, branchId, oldBin: s(r.oldbin), newBin: s(r.newbin),
          changedById: madeBy(src, r.userid, "Part bin history (PartBinHistory)"), changedAt: at,
          source: fromCount ? "STOCK_TAKE" : "PART_MASTER",
        });
      }
      for (const c of chunk(data, 5000)) await prisma.partBinHistory.createMany({ data: c });
      total += data.length;
      counts.push(["Part bin history (PartBinHistory)", src.db, st.rows, data.length, `every bin change in legacy, each store's under its branch: ${data.length - st.stockTake} from Part Master, ${st.stockTake} from stock taking (linked to their stock take in section 26b); ${st.noPart} rows with a part not in the part master and ${st.noBranch} with a store that is not a branch (listed)${st.afterCutover ? `; ${st.afterCutover} dated after the cutover (bins load as the backup has them)` : ""}`]);
    }
    if (ALL && !total) add("Warnings", "- Part bin history not loaded: no database exported it (export.ps1 -AllHistory -History bins).");
  }

  // ── 5. Vendors (all), one per code. Vendor codes reuse customer codes, so they get a V- prefix. ──
  const vendorFirst = new Map<string, R>();
  const vendorByName = new Map<string, R>();
  for (const src of sources) {
    const rows: R[] = [];
    let reused = 0;
    for (const v of src.read("vendors")) {
      const first = vendorFirst.get(v.customer);
      if (first) {
        reused++;
        if (norm(first.custname) !== norm(v.custname)) add("Vendors — same code, different name (first kept)", `| V-${v.customer} | ${first.db}: ${first.custname} | ${src.db}: ${v.custname} |`);
        continue;
      }
      const other = vendorByName.get(norm(v.custname));
      if (other && other.db !== src.db) add("Vendors — same name under different codes (both loaded)", `| ${norm(v.custname)} | ${other.db}: V-${other.customer} | ${src.db}: V-${v.customer} |`);
      vendorFirst.set(v.customer, { ...v, db: src.db });
      vendorByName.set(norm(v.custname), { ...v, db: src.db });
      rows.push({
        code: `V-${v.customer}`, firstName: s(v.custname) ?? s(v.custnamefirst) ?? v.customer, lastName: "", companyName: s(v.custname), type: "VENDOR", partyStatus: "VENDOR",
        house: s(v.block), street: s(v.street), city: s(v.city), state: s(v.state), phoneNumber: s(v.mobileno) ?? s(v.custphone1),
        vendorType: s(v.vendortype), mrnRateType: s(v.mrnratetype), tallyPartyCode: s(v.tallycode), branchId: homeId(src),
      });
    }
    await prisma.customer.createMany({ data: rows as Prisma.CustomerCreateManyInput[] });
    counts.push(["Vendors", src.db, src.read("vendors").length, rows.length, `all legacy vendors; code prefixed V- (legacy reuses customer codes for vendors)${reused ? `; ${reused} already loaded from an earlier database` : ""}`]);
  }

  // ── 6. Customers active in the scope window. D5 (merge across databases) is open, so they are kept apart: ──
  // a code used by another database's customer keeps its plain form in the database with more customers in scope
  // (the branch whose users know it), and gets the branch prefix (CPD-…) in the others.
  const codeDbs = new Map<string, Source[]>();
  for (const src of sources) for (const c of src.read("customers")) (codeDbs.get(c.customer) ?? codeDbs.set(c.customer, []).get(c.customer)!).push(src);
  const emails = new Set<string>();
  for (const src of sources) {
    const customers = src.read("customers");
    let dupEmail = 0, badEmail = 0, prefixed = 0;
    const catCount = new Map<string, number>();
    const custRows = customers.map((c) => {
      const id = randomUUID();
      src.customerId.set(c.customer, id);
      const clash = codeDbs.get(c.customer)!;
      const keeper = clash.reduce((a, b) => (b.read("customers").length > a.read("customers").length ? b : a));
      const code = clash.length > 1 && keeper !== src ? `${src.label}-${c.customer}` : c.customer;
      if (clash.length > 1) {
        const others = clash.filter((x) => x !== src).map((x) => `${x.db}: ${x.read("customers").find((o) => o.customer === c.customer)?.custname ?? ""}`).join("; ");
        if (code !== c.customer) prefixed++;
        add("Customers — code also used in another database (kept apart, D5)", `| ${c.customer} | ${src.db} | ${s(c.custname) ?? ""} | ${code} | ${others} |`);
      }
      // Legacy CustomerCategory (I individual, C corporate, G government, anything else others); the corporate flag
      // also makes a customer corporate (legacy has some C customers without it, and the reverse).
      const cat = s(c.custcat)?.toUpperCase();
      const type = cat === "G" ? "GOVERNMENT" : cat === "C" || c.corporate || c.company ? "CORPORATE" : cat && cat !== "I" ? "OTHERS" : "INDIVIDUAL";
      catCount.set(type, (catCount.get(type) ?? 0) + 1);
      const corporate = type !== "INDIVIDUAL";
      let email = s(c.email)?.toLowerCase() ?? null;
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { badEmail++; add("Customers — email not loaded", `| ${src.db} | ${c.customer} | ${c.email} | not a valid address |`); email = null; }
      if (email && emails.has(email)) { dupEmail++; add("Customers — email not loaded", `| ${src.db} | ${c.customer} | ${c.email} | already used by another customer |`); email = null; }
      if (email) emails.add(email);
      const name = s(c.custname) ?? [c.custnamefirst, c.custnamelast].filter(Boolean).join(" ");
      return {
        id, code, type, salutation: s(c.salutation), createdById: madeBy(src, c.userid, "Customers"),
        firstName: corporate ? name || c.customer : s(c.custnamefirst) ?? (name || c.customer), lastName: corporate ? "" : [c.custnamemiddle, c.custnamelast].map(s).filter(Boolean).join(" "),
        companyName: corporate ? name : null, contactPerson: s(c.contact), email,
        phoneNumber: s(c.mobileno) ?? s(c.custphone1), residencePhone: s(c.custphone1), mobile2: s(c.custphone2), office1: s(c.offphone1), office2: s(c.offphone2),
        fax: s(c.fax), stdCode: s(c.std), house: s(c.block), street: s(c.street), city: s(c.city), district: s(c.district), state: s(c.state), zone: s(c.zone),
        country: "Nigeria", dateOfBirth: c.birthdate ? lagos(c.birthdate) : null, anniversaryOn: c.annidate ? lagos(c.annidate) : null,
        vip: !!c.vip, governmentVehicle: !!c.govt, ownCompanyVehicle: !!c.owncomp, creditLimit: c.creditlimit || null, segment: s(c.segment), companyType: s(c.comptype),
        tallyPartyCode: s(c.tallycode), preferredFollowupDay: s(c.fupday), preferredFollowupTime: s(c.fuptime), partyStatus: "CUSTOMER", branchId: homeId(src),
      };
    });
    for (const c of chunk(custRows)) await prisma.customer.createMany({ data: c });
    counts.push(["Customers — category", src.db, custRows.length, custRows.length, `legacy CustomerCategory (and the corporate flag): ${[...catCount].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(", ")}`]);
    const allCust = src.read("legacy_totals").find((t) => t.k === "customers_all")?.n;
    counts.push(["Customers", src.db, customers.length, custRows.length, `${ALL ? `every customer${customers.filter((c) => c.archived).length ? ` + ${customers.filter((c) => c.archived).length} archived (legacy customerold) that old job cards or counter sales name` : ""}` : `active (job card or counter sale) in the 5 years to ${cutover}, or with an open booking, estimate or customer order in scope`}, of ${allCust} in legacy; ${dupEmail} duplicate and ${badEmail} invalid emails left blank${prefixed ? `; ${prefixed} codes prefixed ${src.label}- (used by another database's customer)` : ""}`]);
  }

  // ── 7. Vehicles with a job card in the scope window; one per VIN; owner = customer on the latest job card ──
  // Legacy model codes (SPG, CRT…) → model master description → our catalogue model, matched on any of its
  // " / " aliases ("Optima / Magentis") or the description's first word ("SELTOS 1.6L"). Otherwise a custom make/model.
  const nrm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const catalogue = await prisma.vehicleCatalogModel.findMany({ include: { make: true } });
  const alias = new Map<string, string>();
  for (const m of catalogue) for (const a of m.name.split("/")) alias.set(nrm(a), m.id);
  const kiaProducts = new Set(["PAS", "COM", ""]);
  const modelUse = new Map<string, { desc: string; to: string; n: number }>();
  // Warranty policy per legacy model (model.warrdays / warrMileage) → VehicleModel; each vehicle takes its legacy model's
  // policy (Vehicle.vehicleModelId), which the app's warranty coverage reads with the sale date. Each code once, the
  // "codes from" database (Kia Plaza: the workshop, whose terms are the current ones) first; CPD's model table carries
  // older, shorter terms for many models (listed). A model with no days and no km (Toyota, Honda… serviced here, never
  // sold with a Kia warranty) loads as not covered. Values load as legacy has them, odd ones included.
  const vmId = new Map<string, string>(), vmRow = new Map<string, R>(), vmUse = new Map<string, number>();
  const vmNames = new Set<string>();
  for (const src of codeOrder) {
    for (const m of src.read("models")) {
      const code = s(m.model)?.toUpperCase();
      if (code && vmRow.has(code)) {
        const k = vmRow.get(code)!;
        if ((int(m.warrdays) || null) !== k.days || (int(m.warrkm) || null) !== k.km) add("Vehicle models — warranty differs between databases (first kept)", `| ${code} | ${k.name} | ${k.days ?? "–"} days, ${k.km ?? "–"} km | ${src.db}: ${int(m.warrdays) || "–"} days, ${int(m.warrkm) || "–"} km |`);
      }
      if (!code || vmId.has(code)) continue;
      const make = title(s(m.make) ?? "Kia");
      let name = s(m.modeldesc) ?? code;
      if (vmNames.has(`${make}|${name.toUpperCase()}`)) name = `${name} (${code})`;
      vmNames.add(`${make}|${name.toUpperCase()}`);
      const days = int(m.warrdays) || null, km = int(m.warrkm) || null;
      const row = await prisma.vehicleModel.create({ data: { code, make, name, warrantyDays: days, warrantyKm: km, warrantyCovered: !!(days || km) } });
      vmId.set(code, row.id); vmRow.set(code, { id: row.id, name, days, km, covered: !!(days || km) });
    }
  }
  // Warranty at creation for migrated job cards: the app snapshots coverage when a job card opens (job-card-workflow
  // createJobCard) and the job card's warranty tab shows that snapshot. The loader takes the same snapshot with the app's
  // own coverage logic (run.ps1 runs this file from the server folder), as at the job's opening date and mileage.
  const wl = require(join(process.cwd(), "src/modules/warranty/warranty.logic"));
  const vehWarranty = new Map<string, { sale: Date | null; policy: R | null }>(); // vehicle id → sale date, policy
  const warrantyAt = (vId: string | null, at: Date, mileage: number | null) => {
    const v = vId ? vehWarranty.get(vId) : undefined;
    if (!v) return {};
    const coverage = wl.computeCoverage({ startDate: v.sale, policy: v.policy, override: null, mileage, today: at });
    return {
      warrantyStatusAtCreation: coverage.status, warrantyReasonsAtCreation: coverage.reasons,
      warrantyExpiresOnAtCreation: coverage.expiresOn ? new Date(`${coverage.expiresOn}T00:00:00Z`) : null, warrantyKmLimitAtCreation: coverage.kmLimit,
      warrantySnapshot: { coverage, policy: v.policy, override: null, reasonText: coverage.reasons.map((r: string) => wl.COVERAGE_REASON_TEXT[r]), openCampaigns: [], odometerReplaced: false, odometerReplacedReason: null, previousMileage: null, migrated: true },
    };
  };
  const vehicleId = new Map<string, string>();
  const vehicleSeen = new Map<string, { src: Source; lastjob: string | null; owner: string | null }>();
  const ownerOf = new Map<string, string | null>();
  const regs = new Set<string>();
  for (const src of sources) {
    const legacyModel = new Map(src.read("models").map((m) => [String(m.model).toUpperCase(), m]));
    const identify = (code: string | null) => {
      const m = code ? legacyModel.get(code.toUpperCase()) : undefined;
      const desc = s(m?.modeldesc) ?? code ?? "Unspecified";
      const kia = !m || kiaProducts.has(String(m.product ?? "").toUpperCase());
      const id = kia ? alias.get(nrm(desc)) ?? alias.get(nrm(desc.split(/\s+/)[0])) : undefined;
      const name = id ? catalogue.find((c) => c.id === id)!.name : null;
      const use = modelUse.get(code ?? "") ?? modelUse.set(code ?? "", { desc, to: id ? `catalogue: Kia ${name}` : `custom: ${kia ? "Kia" : title(desc)} ${title(desc)}`, n: 0 }).get(code ?? "")!;
      use.n++;
      return id ? { modelId: id, customMake: null, customModel: null } : { modelId: null, customMake: kia ? "Kia" : title(desc), customModel: title(desc) };
    };
    const vehicles = src.read("vehicles");
    const vehRows: R[] = [], ownRows: R[] = [];
    let noOwnDate = 0;
    let noOwner = 0, dupReg = 0, elsewhere = 0;
    for (const v of vehicles) {
      const vin = String(v.chassis).toUpperCase();
      const owner = (v.custtype === "I" && src.customerId.get(v.lastcustomer)) || src.customerId.get(v.mastercustomer) || null;
      const seen = vehicleSeen.get(vin);
      if (seen && seen.src !== src) {
        // Same vehicle in an earlier database: keep one record; the owner comes from the most recent job card.
        elsewhere++;
        const newer = !!v.lastjob && (!seen.lastjob || v.lastjob > seen.lastjob) && !!owner;
        add("Vehicles — also in an earlier database (one record kept)", `| ${vin} | ${seen.src.db} (${seen.lastjob ?? "-"}) | ${src.db} (${v.lastjob ?? "-"}) | ${newer ? `owner from ${src.db}` : `owner from ${seen.src.db}`} |`);
        if (newer) {
          await prisma.vehicle.update({ where: { id: vehicleId.get(vin)! }, data: { customerId: owner } });
          await prisma.vehicleOwnership.updateMany({ where: { vehicleId: vehicleId.get(vin)!, status: "Current" }, data: { status: "Previous" } });
          await prisma.vehicleOwnership.create({ data: { vehicleId: vehicleId.get(vin)!, customerId: owner!, purchaseDate: v.lastjob ? lagos(v.lastjob) : cutoverAt, status: "Current" } });
          vehicleSeen.set(vin, { src, lastjob: v.lastjob, owner }); ownerOf.set(vin, owner);
        }
        continue;
      }
      if (seen) { add("Vehicles — not loaded", `| ${src.db} | ${v.chassis} | duplicate chassis after trimming |`); continue; }
      const id = randomUUID();
      vehicleId.set(vin, id);
      vehicleSeen.set(vin, { src, lastjob: v.lastjob, owner });
      ownerOf.set(vin, owner);
      let reg = s(v.regno)?.toUpperCase().replace(/\s+/g, "") ?? null;
      if (reg && regs.has(reg)) { dupReg++; add("Vehicles — registration not loaded", `| ${src.db} | ${vin} | ${reg} | already on another vehicle |`); reg = null; }
      if (reg) regs.add(reg);
      if (!owner) noOwner++;
      vehRows.push({
        id, vin, registrationNumber: reg, customerId: owner, ...identify(s(v.model)), make: s(v.make), model: s(v.model), trim: s(v.variant), color: s(v.color), engineNumber: s(v.engineno), keyNumber: s(v.keyno),
        vehicleModelId: (() => { const c = s(v.model)?.toUpperCase(); if (c && vmId.has(c)) { vmUse.set(c, (vmUse.get(c) ?? 0) + 1); return vmId.get(c)!; } vmUse.set("", (vmUse.get("") ?? 0) + 1); return null; })(),
        lastRecordedMileage: int(v.mileage), lastMileageAt: v.lastjob ? lagos(v.lastjob) : null, sellingDealer: s(v.saledealer),
        saleDate: v.saledate ? lagos(v.saledate) : v.purchasedate ? lagos(v.purchasedate) : null, saleInvoiceNumber: s(v.invno), saleInvoiceDate: v.invdate ? lagos(v.invdate) : null,
        saleAmount: v.saleamount || null, pdiDone: !!v.pdidone, pdiDate: v.pdidate ? lagos(v.pdidate) : null,
        manufactureYear: int(v.mfgyear) && int(v.mfgyear)! > 1980 ? int(v.mfgyear) : null, manufactureMonth: int(v.mfgmonth) && int(v.mfgmonth)! <= 12 ? int(v.mfgmonth) : null,
        batteryMake: s(v.batterymake), batteryNumber: s(v.batteryno), theft: !!v.theft, createdById: madeBy(src, v.userid, "Vehicles"),
      });
      // Vehicle master only (no job card): no sale or job date may be known; the cutover date then stands in (counted).
      const ownedFrom = v.saledate ?? v.purchasedate ?? v.lastjob ?? v.invdate ?? v.pdidate;
      if (owner && !ownedFrom) noOwnDate++;
      if (owner) ownRows.push({ vehicleId: id, customerId: owner, purchaseDate: ownedFrom ? lagos(ownedFrom) : cutoverAt, status: "Current" });
      const last = vehRows[vehRows.length - 1], pm = s(v.model) ? vmRow.get(s(v.model)!.toUpperCase()) : undefined;
      vehWarranty.set(id, { sale: last.saleDate, policy: pm ? { id: pm.id, code: s(v.model)!.toUpperCase(), name: pm.name, warrantyDays: pm.days, warrantyKm: pm.km, warrantyCovered: pm.covered } : null });
    }
    for (const c of chunk(vehRows)) await prisma.vehicle.createMany({ data: c as Prisma.VehicleCreateManyInput[] });
    for (const c of chunk(ownRows)) await prisma.vehicleOwnership.createMany({ data: c as Prisma.VehicleOwnershipCreateManyInput[] });
    counts.push(["Vehicles", src.db, vehicles.length, vehRows.length, `${ALL ? "every vehicle (vehicle master, job cards, bookings, estimates)" : `job card in the 5 years to ${cutover}, or an open booking or estimate`}, of ${src.read("legacy_totals").find((t) => t.k === "vehicles_all")?.n} in vehiclemaster; ${noOwner} without an owner in scope, ${dupReg} duplicate registrations left blank${noOwnDate ? `; ${noOwnDate} owners with no known sale or job date dated the cutover` : ""}${elsewhere ? `; ${elsewhere} already loaded from an earlier database` : ""}`]);
  }
  [...modelUse.entries()].sort((a, b) => b[1].n - a[1].n).forEach(([code, u]) => add("Vehicles — model mapping", `| ${code} | ${u.desc} | ${u.to} | ${u.n} |`));
  for (const [code, m] of [...vmRow].sort((a, b) => (vmUse.get(b[0]) ?? 0) - (vmUse.get(a[0]) ?? 0))) add("Vehicle models — warranty policy (legacy model master)", `| ${code} | ${m.name} | ${m.days ?? "–"} | ${m.km ?? "–"} | ${m.covered ? "yes" : "no"} | ${vmUse.get(code) ?? 0} |`);
  const linked = [...vmUse].filter(([c]) => c).reduce((a, [, n]) => a + n, 0);
  counts.push(["Vehicle models (warranty policy)", dbs, vmRow.size, vmRow.size, `legacy model master with its warranty days and km; ${linked} vehicles linked to their model's policy, ${vmUse.get("") ?? 0} with no or an unknown model code (no policy: warranty shows unknown); ${[...vmRow.values()].filter((m) => !m.covered).length} models with no warranty in legacy load as not covered`]);

  // ── 8. Opening stock at the cutover (PARTBAL current year, rolled back to the cutover), for the chosen stores only ──
  for (const src of sources) {
    // Movements after the cutover (a backup taken a few days later): issues are added back, receipts taken off.
    // Unposted MRN receipts of a backup taken before the 2026-10-07 store-code fix, added as the fix did.
    const fix = new Map<string, number>();
    const fixRows = existsSync(join(src.dir, "stock_corrections.json")) ? src.read("stock_corrections") : [];
    for (const m of fixRows) { const k = `${clean(m.storelocation)}|${String(m.part).toUpperCase()}|${m.partflag}`; fix.set(k, (fix.get(k) ?? 0) + (m.qty ?? 0)); }
    const late = new Map<string, number>();
    const lateDocs = new Map<string, R>();
    for (const m of src.read("late_movements")) {
      const t = String(m.trantype).toUpperCase();
      const sign = t === "R" || t === "MRN" ? -1 : t === "M" || t === "C" ? 1 : NaN;
      if (Number.isNaN(sign)) throw new Error(`${src.db}: late movement of unknown type ${t} (${m.doc}); decide its stock effect before loading`);
      const k = `${clean(m.storelocation)}|${String(m.part).toUpperCase()}|${m.partflag}`;
      late.set(k, (late.get(k) ?? 0) + sign * (m.qty ?? 0));
      const d = lateDocs.get(`${t} ${m.doc}`) ?? lateDocs.set(`${t} ${m.doc}`, { t, doc: m.doc, date: m.docdate, store: clean(m.storelocation), lines: 0, q: 0 }).get(`${t} ${m.doc}`)!;
      d.lines++; d.q += m.qty ?? 0;
    }
    for (const d of lateDocs.values()) add("Opening stock — movements after the cutover, rolled back", `| ${src.db} | ${d.store} | ${{ M: "STN out", C: "counter sale", R: "SRN in", MRN: "MRN in" }[d.t as string]} ${d.doc} | ${d.date} | ${d.lines} | ${qty(d.q)} |`);
    const fractions: string[] = [];
    const inv = new Map<string, R>(), txRows: R[] = [];
    const sums = new Map<string, { n: number; q: number; v: number; lateQ: number; fixQ: number; cq: number; cv: number; lq: number; lv: number; ov: number }>();
    let blocked = 0, seenLate = 0, scopeLines = 0, binOnly = 0;
    const neg = { n: 0, q: 0, v: 0 }, fixed = { n: 0, q: 0, v: 0 };
    const stock = src.read("stock");
    for (const b of stock) {
      const st = clean(b.storelocation);
      const sum = sums.get(st) ?? sums.set(st, { n: 0, q: 0, v: 0, lateQ: 0, fixQ: 0, cq: 0, cv: 0, lq: 0, lv: 0, ov: 0 }).get(st)!;
      const key = `${String(b.part).toUpperCase()}|${b.partflag}`;
      // Legacy value at the database's own dealer rate (as its stock report shows it).
      const rate = b.dlrrate ?? partRate.get(key) ?? 0;
      const lk = `${st}|${key}`;
      const lateQ = late.get(lk) ?? 0;
      if (late.has(lk)) { seenLate++; late.delete(lk); }
      if (b.curstock !== 0) { sum.n++; sum.q += b.curstock; sum.v += b.curstock * rate; }
      const fixQ = fix.get(lk) ?? 0;
      if (fix.has(lk)) { fixed.n++; fixed.q += fixQ; fixed.v += fixQ * rate; fix.delete(lk); }
      const atCut = b.curstock + lateQ + fixQ;
      sum.lateQ += lateQ; sum.fixQ += fixQ; sum.cq += atCut; sum.cv += atCut * rate;
      if (!src.stockStores.has(st)) continue;
      if (atCut !== 0) scopeLines++;
      let pid = partId.get(key);
      if (!pid && atCut) {
        const m = faultyPart(b.part, b.partflag);
        if (m) { pid = m.id; add("Opening stock — part number differs from the part master (legacy fault, matched)", `| ${src.db} | ${st} | ${b.part} | ${b.partflag} | ${partName.get(m.id) ?? ""} | ${m.how} | ${qty(atCut)} |`); }
      }
      if (!pid) { if (atCut) add("Opening stock — part not in part master", `| ${src.db} | ${st} | ${b.part} | ${b.partflag} | ${qty(atCut)} |`); continue; }
      let q = atCut;
      if (rq(q) !== q) { const r = rq(q); fractions.push(`| ${src.db} | ${st} | ${b.part} | ${b.partflag} | ${q} | ${r} | ${money((r - q) * rate)} |`); q = r; }
      // A part with no stock keeps its bin in the store (legacy PARTBAL.location; 2026-12-17): a zero-quantity stock
      // record, as the app keeps one when stock runs out. Without a bin there is nothing to keep (bincard alone holds
      // placeholders such as "Bincard", "AUTO", "LOC").
      if (q === 0) {
        if (!s(b.location)) continue;
        binOnly++;
      }
      if (q < 0) { add("Opening stock — negative", `| ${src.db} | ${st} | ${b.part} | ${q} |`); neg.n++; neg.q += q; neg.v += q * rate; }
      blocked += b.qtyblocked ?? 0;
      sum.lq += q; sum.lv += q * rate; sum.ov += q * (partRate.get(key) ?? 0);
      const br = branchOf(src, st)!;
      const ik = `${br}|${pid}`;
      const prev = inv.get(ik);
      if (prev) { add("Opening stock — same part twice in a store (quantities added)", `| ${src.db} | ${st} | ${b.part} | ${b.partflag} | ${b.make} |`); prev.quantity += q; continue; }
      inv.set(ik, { branchId: br, partId: pid, quantity: q, binCard: s(b.bincard), rackLocation: s(b.location) });
    }
    if (late.size) for (const [k, q] of late) add("Opening stock — movements after the cutover with no PARTBAL row", `| ${src.db} | ${k.replace(/\|/g, " | ")} | ${qty(q)} |`);
    // Each legacy database is one branch, so its partmast MINQTY / MAXQTY are that branch's stock levels. The part
    // carries the levels of the database its details came from (CPD first); where another database has its own,
    // different levels, they load as its home branch's levels (InventoryStock.minimumStock / maximumStock, which the
    // re-order report prefers to the part's), on a zero-quantity record if the part has none there (user, 2026-12-17).
    // REORDERQTY has no branch column: a differing one is listed, not kept.
    let lvlSet = 0, lvlNewRow = 0, lvlNoneHere = 0, roDiff = 0;
    {
      const home = homeId(src);
      for (const p of src.read("parts")) {
        const key = `${String(p.part).toUpperCase()}|${p.partflag}`;
        const first = partFirst.get(key);
        if (!first || first.src === src || p.make !== first.make) continue;
        const pid = partId.get(key)!;
        const min = p.minqty || 0, max = p.maxqty || 0, ro = p.reorderqty || 0;
        const fMin = first.minqty || 0, fMax = first.maxqty || 0, fRo = first.reorderqty || 0;
        if (!min && !max) { if (fMin || fMax) lvlNoneHere++; continue; }
        if (min !== fMin || max !== fMax) {
          const ik = `${home}|${pid}`;
          let row = inv.get(ik);
          if (!row) { row = { branchId: home, partId: pid, quantity: 0, binCard: null, rackLocation: null }; inv.set(ik, row); lvlNewRow++; }
          row.minimumStock = min;
          row.maximumStock = max || null;
          lvlSet++;
          add("Part levels — branch's own levels kept (differ from the part's)", `| ${src.db} | ${p.part} | ${p.partflag} | ${qty(min)} / ${qty(max)} | ${first.src.db}: ${qty(fMin)} / ${qty(fMax)} |`);
        }
        if (ro !== fRo) { roDiff++; add("Part levels — re-order quantity differs (part's kept)", `| ${src.db} | ${p.part} | ${p.partflag} | ${qty(ro)} | ${first.src.db}: ${qty(fRo)} |`); }
      }
    }
    if (lvlSet || roDiff || lvlNoneHere) counts.push(["Branch stock levels (partmast MINQTY / MAXQTY)", src.db, lvlSet, lvlSet, `${lvlSet} parts whose levels here differ from the part's (from another database) keep them as ${src.name}'s own (${lvlNewRow} on a new zero-quantity record); ${roDiff} re-order quantities differ and are not kept (listed); ${lvlNoneHere} parts have no levels here but the part has some, which ${src.name} now sees as its default`]);
    // With the history, section 24 writes the opening entries (at the start of the movement window) instead.
    for (const r of inv.values()) { bookStock.set(`${r.branchId}|${r.partId}`, r.quantity); stockBranches.add(r.branchId); }
    if (!ALL) for (const r of inv.values()) if (r.quantity !== 0) txRows.push({ branchId: r.branchId, partId: r.partId, type: "ADJUSTMENT", quantity: r.quantity, referenceId: `MIGRATION-OPENING-${cutover}`, notes: null, createdAt: cutoverAt });
    for (const c of chunk([...inv.values()])) await prisma.inventoryStock.createMany({ data: c as Prisma.InventoryStockCreateManyInput[] });
    for (const c of chunk(txRows)) await prisma.stockTransaction.createMany({ data: c as Prisma.StockTransactionCreateManyInput[] });
    const legacyTotals = new Map(src.read("legacy_totals").filter((t) => t.k === "stock_lines").map((t) => [clean(t.s), t]));
    for (const [st, x] of sums) {
      const lt = legacyTotals.get(st);
      if (lt && (lt.n !== x.n || Math.abs(lt.q - x.q) > 0.01 || Math.abs(lt.v - x.v) > 1)) add("Warnings", `- ${src.db} store ${st}: the exported stock (${x.n} lines, ${qty(x.q)}, ₦${money(x.v)}) does not equal legacy's own totals (${lt.n}, ${qty(lt.q)}, ₦${money(lt.v)}).`);
      const loaded = src.stockStores.has(st);
      const k = src.storeKey.get(st);
      add("Opening stock by store location", `| ${src.db} | ${st} | ${k ? gb.get(k)!.name : "?"} | ${loaded ? "loaded" : "**not loaded**"} | ${x.n} | ${qty(x.q)} | ${money(x.v)} | ${x.fixQ ? qty(x.fixQ) : "–"} | ${x.lateQ ? qty(x.lateQ) : "–"} | ${qty(x.cq)} | ${money(x.cv)} | ${loaded ? x.lq : "–"} | ${loaded ? money(x.lv) : "–"} | ${loaded ? money(x.ov) : "–"} |`);
    }
    fractions.forEach((f) => add("Opening stock — fractional quantities rounded", f));
    if (fixRows.length) add("Warnings", `- ${src.db}: this backup predates the 2026-10-07 fix of the MRN store-code fault (hidden CHAR(160) in mrndetail.storelocation; dana_projects/Fix_MRN_Storelocation_NBSP.sql). ${fixRows.length} MRN lines received in ${cutover.slice(0, 4)} never posted to PARTBAL; they were added to stock as the fix did: ${fixed.n} stock lines, ${qty(fixed.q)} units, ₦${money(fixed.v)}${fix.size ? `; ${fix.size} with no PARTBAL row (not added)` : ""}. A backup taken after the fix needs no correction.`);
    if (neg.n) add("Warnings", `- ${src.db}: ${neg.n} stock lines are **negative** at the cutover (${qty(neg.q)} units, ₦${money(neg.v)}). They loaded as negative quantities so the totals reconcile with legacy; correct them in legacy (or at the count) before go-live. Listed under "Opening stock — negative".`);
    if (blocked) add("Warnings", `- ${src.db}: legacy had ${blocked} units blocked (reserved) in the loaded stores. Reservations are not migrated; they belong to open job cards and orders.`);
    const zeroRows = [...inv.values()].filter((r) => r.quantity === 0).length;
    counts.push(["Opening stock lines", src.db, scopeLines + binOnly, inv.size, `stores ${[...src.stockStores].join(", ")}; ${inv.size - zeroRows} with stock, ${zeroRows - lvlNewRow} with no stock but a bin (kept; legacy has ${binOnly} such lines in these stores), ${lvlNewRow} with only the branch's stock levels; ${fractions.length} fractional quantities rounded${lateDocs.size ? `; ${lateDocs.size} documents after the cutover rolled back (${seenLate} stock lines)` : ""}`]);
  }

  // ── 9. Job cards open at the cutover: every one, whatever its age and type (workshop J, PDI P). The migration is a
  //    replica: nothing open in legacy is left behind for the branches to look up there. ──
  const serviceTypes = new Map((await prisma.workshopMaster.findMany({ where: { kind: "SERVICE_TYPE" } })).map((w) => [w.code.toUpperCase(), w.id]));
  const usedNumbers = new Map<string, Set<string>>();
  // Customer orders by legacy database|store|order number (sections 12 and 21), and the counter-sale lines that name
  // their order (legacy csissue.OrderNo, section 16), linked once both are loaded (table 31 review, 2026-12-23).
  const cpoByLegacy = new Map<string, string>();
  const cpoSaleLines: { lineId: string; key: string; partId: string; orderedPartId: string | null }[] = [];
  // A number already used gets the database's label (CPD-, KP1-), then a counter if that is taken too. History
  // (quiet) counts its clashes for one summary line instead of a warning each.
  const clashes = new Map<string, { n: number; example: string }>();
  const number = (kind: string, src: Source, n: string, quiet = false) => {
    const set = usedNumbers.get(kind) ?? usedNumbers.set(kind, new Set()).get(kind)!;
    let x = set.has(n) ? `${src.label}-${n}` : n;
    for (let i = 2; set.has(x); i++) x = `${src.label}-${n}-${i}`;
    set.add(x);
    if (x !== n) {
      if (!quiet) add("Warnings", `- ${kind} ${n} from ${src.db} is already used: loaded as ${x}.`);
      else { const c = clashes.get(`${kind}|${src.db}`) ?? clashes.set(`${kind}|${src.db}`, { n: 0, example: `${n} → ${x}` }).get(`${kind}|${src.db}`)!; c.n++; }
    }
    return x;
  };
  for (const src of sources) {
    const openJobs = src.read("open_jobs");
    // Complaints keyed by type + job: a PDI and a workshop job can share a number. Older exports carry no trantype (J only).
    const byJob = groupBy(src.read("open_job_complaints"), (c) => `${c.trantype ?? "J"}|${c.job}`);
    let loadedJobs = 0;
    const missingService = new Map<string, number>();
    for (const j of openJobs.sort((a, b) => a.jobdate.localeCompare(b.jobdate))) {
      const opened = lagosAt(j.jobdate, j.jobhm, "09:00");
      const readyAt = j.vehicleready ? lagosAt(j.vehicleready, j.readyhm, "12:00") : null;
      const pdi = j.trantype === "P";
      if (j.trantype !== "J" && !pdi) {
        add("Open job cards — not migrated (unknown job type)", `| ${src.db} | ${j.trantype} | ${j.job} | ${j.jobdate} | ${j.customer ?? ""} | ${j.regno ?? ""} | ${j.service ?? ""} |`);
        continue;
      }
      const svc = s(j.service)?.toUpperCase();
      const serviceTypeId = svc ? serviceTypes.get(svc) ?? null : null;
      if (svc && !serviceTypeId) missingService.set(svc, (missingService.get(svc) ?? 0) + 1);
      const lines = byJob.get(`${j.trantype}|${j.job}`) ?? [];
      const promised = j.promisedt ? lagos(j.promisedt, j.promisehm && j.promisehm !== "00:00" ? j.promisehm : "17:00") : null;
      const jc = await prisma.jobCard.create({
        data: {
          jobNumber: number("Job card", src, pdi ? `P${j.job}` : j.job), jobType: pdi ? "PDI" : "SERVICE", pdiRegistration: pdi ? s(j.regno) : null, branchId: homeId(src), customerId: src.customerId.get(j.customer) ?? null, vehicleId: vehicleId.get(String(j.chassis ?? "").toUpperCase()) ?? null,
          // Stage as the app's own phase-0 migration (job-stage.logic stageForLegacyStatus): in progress → repair, ready → billing.
          serviceTypeId, description: s(lines[0]?.troubledesc) ?? `${svc ?? (pdi ? "PDI" : "Workshop")} job`, status: j.vehicleready ? "READY" : "IN_PROGRESS",
          stage: j.vehicleready ? "BILLING" : "REPAIR", stageEnteredAt: readyAt ?? opened,
          mileage: int(j.mileage), promisedAt: promised, readyAt, acFitted: String(j.acfitted ?? "").toUpperCase().startsWith("Y"),
          isRepeat: !!j.repeatjob,
          // Staff, bay and team from the legacy codes (section 2); the codes also stay in the remarks.
          serviceAdvisorId: staffOf(src, j.supervisoratt, "Advisor"), technicianId: staffOf(src, j.mainmechanic, "Technician"),
          deliveryAdvisorId: staffOf(src, j.supervisordel, "Delivery advisor"), bayId: bayOf(src, j.bay), teamId: await teamFor(j.empgroup),
          createdById: madeBy(src, j.userid, "Job cards (open)"),
          ...warrantyAt(vehicleId.get(String(j.chassis ?? "").toUpperCase()) ?? null, opened, int(j.mileage)),
          // Legacy Remarks box (Job.work1) only: no generated text in notes or remarks (user, 2026-12-14).
          remarks: details(s(j.remarks), [naira("parts", j.estpartamt), naira("labour", j.estlabamt), naira("oil", j.estoilamt)].some(Boolean) && `Estimate: ${[naira("parts", j.estpartamt), naira("labour", j.estlabamt), naira("oil", j.estoilamt)].filter(Boolean).join(", ")}`),
          createdAt: opened,
          complaints: { create: lines.map((c) => ({ description: s(c.troubledesc) ?? c.trouble, defectCode: s(c.trouble), spare: c.partamount ?? 0, oil: c.oilamount ?? 0, labour: c.labouramount ?? 0 })) },
        },
      });
      legacyJob.set(`${src.db}|${j.trantype}|${j.job}`, jc.id);
      noteJob(`${src.db}|${j.trantype}|${j.job}`, { id: jc.id, day: String(j.jobdate).slice(0, 10), at: opened, mileage: jc.mileage, branchId: jc.branchId, advisorId: jc.serviceAdvisorId, technicianId: jc.technicianId }, jc.vehicleId, jc.customerId);
      if (s(j.booking)) jobByBooking.set(`${src.db}|${s(j.booking)}`, jc.id);
      if (s(j.est)) jobNamesEst.push({ db: src.db, est: s(j.est)!, jobId: jc.id, job: `${j.trantype} ${j.job}` });
      openJobRef.set(`${src.db}|${j.trantype}|${j.job}`, { id: jc.id, customerId: src.customerId.get(j.customer) ?? null, at: opened, cancelled: false, open: true });
      loadedJobs++;
    }
    for (const [code, n] of missingService) add("Open job cards — service type not in our masters", `| ${src.db} | ${code} | ${n} |`);
    counts.push(["Open job cards", src.db, openJobs.length, loadedJobs, openJobs.length ? `every job open at ${cutover}, whatever its age (${openJobs.filter((j) => j.trantype === "P").length} PDI); their issued parts and labour load with the workshop history (section 15, -AllHistory only); stage from the status as the app's phase-0 migration` : "no workshop in this database"]);

    // ── 10. Service appointments booked for the cutover day or later ──
    const bookings = src.read("bookings");
    let loadedBookings = 0;
    for (const b of bookings) {
      const vin = String(b.chassis ?? "").toUpperCase();
      const vId = vehicleId.get(vin);
      const cId = (s(b.custtype) ?? "I") === "I" ? src.customerId.get(b.customer) ?? ownerOf.get(vin) ?? null : ownerOf.get(vin) ?? null;
      if (!vId || !cId) { add("Appointments — not loaded", `| ${src.db} | ${b.booking} | ${b.bookedfordate} | ${b.regno ?? ""} | ${!vId ? "vehicle not found" : "customer not found"} |`); continue; }
      const svc = s(b.service)?.toUpperCase();
      const est = [b.estpartamount && `parts ₦${money(b.estpartamount)}`, b.estlaboramount && `labour ₦${money(b.estlaboramount)}`].filter(Boolean).join(", ");
      await prisma.serviceAppointment.create({
        data: {
          bookingNumber: number("Booking", src, b.booking), branchId: homeId(src), customerId: cId, vehicleId: vId, serviceTypeId: svc ? serviceTypes.get(svc) ?? null : null,
          scheduledAt: lagos(b.bookedfordate, b.bookedhm && b.bookedhm !== "00:00" ? b.bookedhm : "09:00"), mileage: int(b.mileage),
          acFitted: s(b.acfitted) ? String(b.acfitted).toUpperCase().startsWith("Y") : null, bookingStatus: "BOOKED",
          notes: details(s(b.complaint), est && `Estimate: ${est}`),
          createdById: madeBy(src, b.userid, "Service appointments"),
          createdAt: lagos(b.bookingdate),
        },
      });
      loadedBookings++;
    }
    counts.push(["Service appointments", src.db, bookings.length, loadedBookings, `booked for ${cutover} or later, not converted to a job card or cancelled`]);

    // ── 11. Estimates from the last 30 days with no job card ──
    const [estimates, estParts, estLabour, estComplaints] = ["estimates", "estimate_parts", "estimate_labour", "estimate_complaints"].map((n) => src.read(n));
    const [pBy, lBy, cBy] = [estParts, estLabour, estComplaints].map((rows) => groupBy(rows, (r) => r.estimate));
    let loadedEst = 0;
    for (const e of estimates) {
      const vin = String(e.chassis ?? "").toUpperCase();
      const est = legacyEstimateLines(e, pBy.get(e.estimate) ?? [], lBy.get(e.estimate) ?? [], (p) => {
        const pid = partId.get(`${String(p.part).toUpperCase()}|${p.partflag}`);
        if (!pid) add("Estimates — part not in part master", `| ${src.db} | ${e.estimate} | ${p.part} | ${p.partflag} |`);
        return { referenceId: pid ?? null, partSource: s(p.partflag), description: pid ? partName.get(pid)! : String(p.part) };
      });
      estHow.set(est.how, (estHow.get(est.how) ?? 0) + 1);
      if (est.how === "difference") add("Estimates — legacy total does not follow its lines (difference line added)", `| ${src.db} | ${e.estimate} | ${e.estimatedate} | ${money(est.net)} | ${money(est.linesTotal)} | ${money(est.diff)} |`);
      const lines = [
        ...(cBy.get(e.estimate) ?? []).map((c) => ({ type: "COMPLAINT", description: s(c.troubledesc) ?? c.trouble, quantity: 1, rate: 0, amount: 0 })),
        ...est.lines,
      ].map((l, i) => ({ ...l, sortOrder: i }));
      const created = await prisma.estimate.create({
        data: {
          estimateNumber: number("Estimate", src, e.estimate), estimateDate: lagos(e.estimatedate), branchId: homeId(src), vehicleId: vehicleId.get(vin) ?? null, customerId: ownerOf.get(vin) ?? null,
          description: s(cBy.get(e.estimate)?.[0]?.troubledesc) ?? `${s(e.service) ?? "Workshop"} estimate`, amount: est.amount, vatRate: est.vatRate, status: "Pending",
          remarks: details(s(e.remarks), loginName(src, e.userid) && `Prepared by ${loginName(src, e.userid)}`),
          createdAt: lagos(e.estimatedate), lines: { create: lines },
        },
      });
      estByLegacy.set(`${src.db}|${e.estimate}`, { id: created.id, jobId: null, cancelled: false });
      if (!vehicleId.get(vin)) add("Estimates — no vehicle", `| ${src.db} | ${e.estimate} | ${e.regno ?? ""} | ${e.chassis ?? ""} |`);
      loadedEst++;
    }
    counts.push(["Estimates", src.db, estimates.length, loadedEst, `last 30 days to ${cutover}, no job card, not cancelled; ${estParts.length} part, ${estLabour.length} labour lines`]);

    // ── 12. Customer orders (CPO type C) still open at the cutover ──
    // A line's open quantity = ordered − billed − cancelled. Lines closed in legacy (E executed, C cancelled) load with
    // the rest of the order, any unbilled remainder as cancelled. Picking is not migrated: our picked quantity
    // reserves stock, and legacy reservations are not carried over (the store picks again).
    const orders = src.read("customer_orders"), orderLines = groupBy(src.read("customer_order_lines"), (l) => `${clean(l.storelocation)}|${l.orderid}`);
    const orderSince = src.meta.orderMonths ?? 12;
    let loadedOrders = 0, stale = 0, loadedLines = 0;
    for (const o of orders.sort((a, b) => a.orderdate.localeCompare(b.orderdate))) {
      const ls = orderLines.get(`${clean(o.storelocation)}|${o.orderid}`) ?? [];
      const open = (l: R) => (String(l.status).toUpperCase() === "A" ? (l.qtyordered ?? 0) - (l.qtydelivered ?? 0) - (l.cancelledqty ?? 0) : 0);
      const openLines = ls.filter((l) => open(l) > 0);
      const openValue = openLines.reduce((a, l) => a + open(l) * (l.retailrate ?? 0), 0);
      const cId = src.customerId.get(o.customer);
      // Every open order loads (replica), however old. Only an order whose customer is not in our masters cannot.
      if (!cId) {
        add("Customer orders — not migrated (customer not in our masters)", `| ${src.db} | ${o.orderid} | ${o.orderdate} | ${o.customer} | ${openLines.length} of ${ls.length} | ${qty(openLines.reduce((a, l) => a + open(l), 0))} | ${money(openValue)} | customer not in scope |`);
        continue;
      }
      if (!o.inwindow) stale++;
      const byPart = new Map<string, R>();
      for (const l of ls) {
        const pid = partId.get(`${String(l.part).toUpperCase()}|${l.partflag}`);
        if (!pid) { add("Customer orders — line not loaded", `| ${src.db} | ${o.orderid} | ${l.part} | ${l.partflag} | part not in the part master |`); continue; }
        const ordered = l.qtyordered ?? 0, billed = l.qtydelivered ?? 0;
        // A line must order something (database check): legacy has one CPD line ordered 0 (order 2015000232, history).
        if (ordered <= 0) { add("Customer orders — line not loaded", `| ${src.db} | ${o.orderid} | ${l.part} | ${l.partflag} | ordered quantity ${ordered} |`); continue; }
        const lineStatus = String(l.status).toUpperCase();
        const cancelled = lineStatus === "A" ? l.cancelledqty ?? 0 : ordered - billed;
        if (![ordered, billed, cancelled].every(Number.isInteger)) add("Customer orders — fractional quantities rounded", `| ${src.db} | ${o.orderid} | ${l.part} | ${ordered} / ${billed} / ${cancelled} |`);
        const pickedOpen = Math.max(0, (l.qtypicked ?? 0) - billed);
        if (pickedOpen > 0 && open(l) > 0) add("Customer orders — picked in legacy, not reserved here", `| ${src.db} | ${o.orderid} | ${l.part} | ${qty(Math.min(pickedOpen, open(l)))} |`);
        // Cancel details only where something was cancelled (table 32 review): legacy stamps CancelDate 1900-01-01 on
        // lines never cancelled. A legacy line closed (E) with a remainder had no cancellation: its remark says so.
        const realCancel = lineStatus === "C" && l.canceldate && String(l.canceldate) > "1901";
        const cancelInfo = cancelled > 0 ? {
          cancelledAt: realCancel ? lagos(l.canceldate) : null,
          cancelledById: lineStatus === "C" ? madeBy(src, l.cancelby, "Customer order line cancellations") : null,
          cancelRemark: s(l.cancelremark) ?? (lineStatus === "E" ? `${qty(cancelled)} not billed when legacy closed the line (set by the data migration)` : null),
        } : {};
        const prev = byPart.get(pid);
        if (prev) {
          add("Customer orders — same part on two lines (merged)", `| ${src.db} | ${o.orderid} | ${l.part} | ${l.partflag} |`);
          prev.orderedQuantity = rq(prev.orderedQuantity + ordered); prev.billedQuantity = rq(prev.billedQuantity + billed); prev.cancelledQuantity = rq(prev.cancelledQuantity + cancelled);
          prev.amount = Math.round((prev.amount + ordered * (l.retailrate ?? 0)) * 100) / 100;
          if (cancelled > 0) Object.assign(prev, cancelInfo);
          continue;
        }
        byPart.set(pid, {
          partId: pid, orderedQuantity: rq(ordered), billedQuantity: rq(billed), cancelledQuantity: rq(cancelled), pickedQuantity: 0, retailRate: l.retailrate ?? 0,
          amount: Math.round(ordered * (l.retailrate ?? 0) * 100) / 100, ...cancelInfo, createdAt: lagos(o.orderdate),
        });
      }
      const lines = [...byPart.values()], oid = randomUUID();
      cpoByLegacy.set(`${src.db}|${clean(o.storelocation).toUpperCase()}|${String(o.orderid).trim()}`, oid);
      await prisma.customerOrder.create({
        data: {
          id: oid, cpoNumber: number("Customer order", src, o.orderid), branchId: branchOf(src, o.storelocation) ?? homeId(src), customerId: cId,
          customerRefNo: s(o.referenceno), customerRefDate: o.customerrefdate ? lagos(o.customerrefdate) : null, orderDate: lagos(o.orderdate), validTill: o.validdate ? lagos(o.validdate) : null,
          status: lines.some((l) => l.billedQuantity > 0) ? "PARTLY_BILLED" : "OPEN",
          remarks: s(o.remarks),
          createdById: madeBy(src, o.userid, "Customer orders (open)"),
          // Legacy's stored total: the retail total rounded down to ₦10, as the app rounds (table 31 review, user 2026-12-23).
          totalQuantity: lines.reduce((a, l) => a + l.orderedQuantity, 0), totalAmount: o.amount ?? Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100,
          createdAt: lagos(o.orderdate), lines: { create: lines as Prisma.CustomerOrderLineUncheckedCreateWithoutOrderInput[] },
        },
      });
      add("Customer orders — loaded", `| ${src.db} | ${o.orderid} | ${o.orderdate} | ${o.customer} | ${openLines.length} of ${ls.length} | ${qty(openLines.reduce((a, l) => a + open(l), 0))} | ${money(openValue)} |`);
      loadedOrders++; loadedLines += lines.length;
    }
    counts.push(["Customer orders (CPO type C)", src.db, orders.length, loadedOrders, orders.length ? `active with an open line at ${cutover}; ${loadedLines} lines loaded; every open order loaded whatever its age (${stale} older than ${orderSince} months)` : "none open"]);

    // ── 13. Material in transit: every MIT with no MRN yet, however old (replica); older than 12 months only counted ──
    // An MIT with an MRN is section 18's (purchases history): lines no MRN took load still to come, the MIT partly
    // received and receivable on a further MRN; lines an MRN took short were accepted short. Here they are only counted.
    const mits = src.read("mits"), mitLines = groupBy(src.read("mit_lines"), mitKey);
    const vendorName = new Map(src.read("vendors").map((v) => [v.customer, s(v.custname) ?? v.customer]));
    const mitSince = monthsBefore(cutover, MIT_MONTHS);
    let loadedMits = 0, staleMits = 0, shortMits = 0;
    for (const m of mits.sort((a, b) => a.transitdate.localeCompare(b.transitdate))) {
      const ls = mitLines.get(mitKey(m)) ?? [];
      const invQ = ls.reduce((a, l) => a + (l.qty ?? 0), 0), rcv = ls.reduce((a, l) => a + (l.rcvd ?? 0) + (l.dmgd ?? 0), 0);
      if (m.hasmrn) { shortMits++; continue; }
      if (lagos(m.transitdate) < mitSince) {
        staleMits++;
        add("MITs — never received, older than 12 months (loaded in transit, as legacy has them)", `| ${src.db} | ${m.mit} | ${m.transitdate} | ${vendorName.get(m.vendor) ?? m.vendor ?? ""} | ${m.invoice ?? ""} | ${ls.length} | ${qty(invQ)} | ${qty(rcv)} |`);
      }
      const lines: R[] = [];
      // Checked on the handheld but no MRN made yet (legacy RCVDQTY with no MRN): loads VERIFIED, the count in remarks.
      const counted = ls.filter((l) => (l.rcvd ?? 0) > 0), mitAt = lagosTs(m.created) ?? lagos(m.transitdate);
      const checked = counted.length ? `Handheld counted ${qty(counted.reduce((a, l) => a + (l.rcvd ?? 0), 0))} of ${qty(invQ)}${counted[0].hhback ? ` (uploaded ${counted[0].hhback})` : ""}; no MRN made` : null;
      for (const l of ls) {
        const pid = partId.get(`${String(l.part).toUpperCase()}|${l.partflag}`);
        if (!pid) { add("MITs — line not loaded", `| ${src.db} | ${m.mit} | ${l.part} | ${l.partflag} | part not in the part master |`); continue; }
        lines.push({ partId: pid, caseNumbers: s(l.caseno), quantity: rq(l.qty ?? 0), unitPrice: l.rate ?? 0, amount: l.amount ?? (l.qty ?? 0) * (l.rate ?? 0), orderNumber: s(l.orderno), lineNumber: int(l.li), weight: l.weight ?? null, hsCode: s(l.hscode), orderedQuantity: int(l.orderqty), intRef: s(l.intref), filePartNumber: l.part, newPart: !!l.newpart, createdAt: mitAt });
      }
      if (checked) add("MITs — checked on the handheld, no MRN yet (loaded VERIFIED)", `| ${src.db} | ${m.mit} | ${m.transitdate} | ${m.invoice ?? ""} | ${checked} |`);
      const created = await prisma.materialInTransit.create({
        select: { id: true },
        data: {
          mitNumber: number("MIT", src, String(m.mit)), status: checked ? "VERIFIED" : "IN_TRANSIT", destinationBranchId: branchOf(src, m.storelocation) ?? homeId(src), vendor: vendorName.get(m.vendor) ?? s(m.vendor),
          invoiceNumber: s(m.invoice), invoiceDate: m.invoicedate ? lagos(m.invoicedate) : null, conversionRate: m.conversion || null, physicalReceiptDate: m.physicaldate ? lagos(m.physicaldate) : null,
          transitDate: lagos(m.transitdate), totalCases: int(m.cases) ?? 0, totalQuantity: lines.reduce((a, l) => a + l.quantity, 0), totalAmount: lines.reduce((a, l) => a + l.amount, 0),
          receivedMode: mitMode(m) as any,
          remarks: [s(m.remarks), mitCourier(m), checked].filter(Boolean).join(". ") || null, createdById: madeBy(src, m.userid, "MITs (in transit)"), createdAt: mitAt, lines: { create: lines as Prisma.MaterialInTransitLineUncheckedCreateWithoutMitInput[] },
        },
      });
      mitByLegacy.set(`${src.db}|${mitKey(m)}`, created.id);
      add("MITs — in transit at the cutover (loaded)", `| ${src.db} | ${m.mit} | ${m.transitdate} | ${m.invoice ?? ""} | ${lines.length} | ${qty(invQ)} |`);
      loadedMits++;
    }
    counts.push(["Material in transit (MIT)", src.db, mits.length, loadedMits, mits.length ? `active MITs with a line not received; ${staleMits} of them older than ${MIT_MONTHS} months (loaded, listed), ${shortMits} with an MRN and a line short or still to come: loaded by purchases history (section 18)` : "none"]);
  }

  // ── 14. Stock transfers in transit at the cutover, between any two loaded branches ──
  // The sender's STN (countersale M; customer = receiving store) is matched to the receiver's SRNs (R; customer = sending
  // store). The SRN remarks name the STN by hand ("CPD STN 000197 DT 04.06.2026", "AGAINST KP STN000135", "CPD STN 000 29",
  // or nothing), so match on the number (spaces and leading zeros ignored), then on amount and date. A transfer to a
  // branch whose database is not loaded cannot be checked: it is listed, not loaded.
  const stnNo = (remarks: string) => {
    const m = /STN\D{0,6}(\d[\d ]*)/i.exec(remarks.replace(/\bN0\b/gi, "NO"));
    if (!m) return null;
    let n = "";
    // The first digit group is taken whole ("0000335"); later groups only complete a short one ("000 29").
    for (const g of m[1].trim().split(/\s+/)) { if (n && (n.length >= 6 || (n + g).length > 6)) break; n += g; }
    return n ? Number(n) : null;
  };
  const inTransitStns = new Set<string>(); // db|store|bill of the STNs loaded here, which history skips
  const owned = new Map<string, Source>(); // global key → database that records its receipts
  for (const b of gb.values()) if (b.owner) owned.set(b.key, b.owner);
  // What a document moved: its parts and quantities, order-free, for matching an SRN that doesn't name its STN.
  const signature = (ls: R[], q: string) => [...ls.reduce<Map<string, number>>((m, l) => m.set(`${String(l.part).toUpperCase()}|${l.partflag}`, (m.get(`${String(l.part).toUpperCase()}|${l.partflag}`) ?? 0) + (l[q] ?? 0)), new Map<string, number>())]
    .filter(([, n]) => n !== 0).map(([k, n]) => `${k}|${Math.round(n * 100) / 100}`).sort().join(",");
  // Quantities only: a branch can receive local parts under its own part codes (Quick Service Bay's SUZ-… records).
  const qtys = (ls: R[], q: string) => ls.map((l) => Math.round((l[q] ?? 0) * 100) / 100).filter((n) => n !== 0).sort((a, b) => a - b).join(",");
  type Srn = R & { src: Source; to: string; from: string | undefined; n: number | null; sig: string; qs: string; used: boolean };
  const srns: Srn[] = sources.flatMap((src) => {
    const lines = groupBy(src.read("srn_lines"), (l) => `${clean(l.storelocation)}|${l.bill}`);
    return src.read("srns_in").filter((r) => String(r.cancel ?? "").toUpperCase() !== "Y").map((r) => {
      const ls = lines.get(`${clean(r.storelocation)}|${r.bill}`) ?? [];
      return { ...r, src, to: src.storeKey.get(clean(r.storelocation))!, from: src.storeKey.get(clean(r.customer)), n: xlsStnNo(r.xlsfile) ?? stnNo(String(r.remarks ?? "")), sig: signature(ls, "qty"), qs: qtys(ls, "qty"), used: false };
    });
  });
  const days = (a: string, b: string) => (new Date(a).getTime() - new Date(b).getTime()) / 86400000;
  const pairs = new Map<string, { from: string; to: string; db: string; n: number; cancelled: number; matched: number; loaded: number; unchecked: number; value: number; first: string }>();
  const recent = lagos(cutover); recent.setDate(recent.getDate() - 30);
  type Todo = { t: R; src: Source; from: string; to: string; receiver: Source; pair: R; n: number; sig: string; qs: string; rs: Srn[]; how: string };
  const todo: Todo[] = [];
  for (const src of sources) {
    const stns = [...groupBy(src.read("stns_out"), (l) => `${clean(l.storelocation)}|${l.bill}`).values()].map((ls): R => ({ ...ls[0], lines: ls }));
    for (const t of stns.sort((a, b) => a.billdate.localeCompare(b.billdate))) {
      const from = src.storeKey.get(clean(t.storelocation))!, to = src.storeKey.get(clean(t.customer));
      const pk = `${from}→${to ?? clean(t.customer)}`;
      const pair = pairs.get(pk) ?? pairs.set(pk, { from: gb.get(from)!.name!, to: to ? gb.get(to)!.name! : `unknown store ${clean(t.customer)}`, db: src.db, n: 0, cancelled: 0, matched: 0, loaded: 0, unchecked: 0, value: 0, first: t.billdate }).get(pk)!;
      pair.n++;
      if (String(t.cancel ?? "").toUpperCase() === "Y") { pair.cancelled++; continue; }
      const receiver = to ? owned.get(to) : undefined;
      if (!to || !receiver) {
        pair.unchecked++; pair.value += t.billamount ?? 0;
        if (lagos(t.billdate) >= recent) add("Transfers — to a branch not loaded, last 30 days (receipt not checked, not loaded)", `| ${src.db} | ${t.bill} | ${t.billdate} | ${pair.from} | ${pair.to} | ${money(t.billamount ?? 0)} | ${t.lines.length} |`);
        continue;
      }
      todo.push({ t, src, from, to, receiver, pair, n: Number(String(t.bill).slice(-6)), sig: signature(t.lines, "qtyissued"), qs: qtys(t.lines, "qtyissued"), rs: [], how: "" });
    }
  }
  // Matching passes, strongest evidence first, each over every STN (so a weak match can't take an SRN a stronger one needs):
  //  1. every SRN naming this STN (a delivery can arrive in batches);  2. same parts and quantities;
  //  3. same amount (SRNs naming no STN);  4. same quantities within 3 days, closest amount first (SRNs naming no STN;
  //  local parts are received under the branch's own codes and rates);  5. names this STN and has its parts, but was
  //  booked against another sending branch.
  const near = (x: Srn, t: R, d: number) => days(x.billdate, t.billdate) >= -1 && days(x.billdate, t.billdate) <= d;
  const pool = (m: Todo) => srns.filter((x) => !x.used && x.src === m.receiver && x.to === m.to && x.from === m.from);
  const free = (x: Srn) => x.n === null || x.n === 0;
  const passes: [string | ((x: Srn) => string), (m: Todo) => Srn[]][] = [
    ["STN number", (m) => pool(m).filter((x) => x.n === m.n && near(x, m.t, 90))],
    [(x) => (x.n ? `parts and quantities (the SRN remarks name STN ${x.n})` : "parts and quantities (no STN number in the SRN remarks)"), (m) => (m.sig ? pool(m).filter((x) => x.sig === m.sig && near(x, m.t, 30)).slice(0, 1) : [])],
    ["amount and date (no STN number in the SRN remarks)", (m) => pool(m).filter((x) => free(x) && near(x, m.t, 30) && Math.abs((x.billamount ?? 0) - (m.t.billamount ?? 0)) < 1).slice(0, 1)],
    ["date and quantities only (no STN number; part codes and rates differ, e.g. local parts under the branch's own codes)", (m) => pool(m).filter((x) => free(x) && near(x, m.t, 3) && !!x.qs && x.qs === m.qs)
      .sort((a, b) => Math.abs((a.billamount ?? 0) - (m.t.billamount ?? 0)) - Math.abs((b.billamount ?? 0) - (m.t.billamount ?? 0)) || Math.abs(days(a.billdate, m.t.billdate)) - Math.abs(days(b.billdate, m.t.billdate))).slice(0, 1)],
    [(x) => `STN number and parts; **the SRN names the wrong sender (${x.from ? gb.get(x.from)?.name : "?"})**`, (m) => (m.sig ? srns.filter((x) => !x.used && x.src === m.receiver && x.to === m.to && x.from !== m.from && x.n === m.n && x.sig === m.sig && near(x, m.t, 90)).slice(0, 1) : [])],
  ];
  for (const [how, find] of passes) {
    for (const m of todo.filter((m) => !m.rs.length)) {
      const rs = find(m);
      if (!rs.length) continue;
      rs.forEach((x) => (x.used = true));
      m.rs = rs; m.how = typeof how === "string" ? how : how(rs[0]);
    }
  }
  for (const { t, src, from, to, pair, rs, how } of todo) {
      if (rs.length) {
        rs.forEach((x) => (x.used = true));
        pair.matched++;
        const got = rs.reduce((a, x) => a + (x.billamount ?? 0), 0);
        const diff = got - (t.billamount ?? 0);
        if (how !== "STN number" || rs.length > 1 || Math.abs(diff) >= 1)
          add("Transfers — received, but check the match", `| ${pair.from} → ${pair.to} | ${t.bill} | ${t.billdate} | ${money(t.billamount ?? 0)} | ${rs.map((x) => x.bill).join(", ")} | ${rs.map((x) => x.billdate).join(", ")} | ${money(got)} | matched on ${how}${rs.length > 1 ? ` (${rs.length} SRNs)` : ""}${Math.abs(diff) >= 1 ? `; **received ₦${money(Math.abs(diff))} ${diff < 0 ? "less" : "more"}**` : ""} | ${rs.map((x) => x.remarks ?? "").join(" / ")} |`);
        continue;
      }
      // Not received by the cutover: load as dispatched by the sender, awaiting receipt. Billed rate, VAT and entry time
      // as legacy has them (stnRetail, stnVat, stnTimes).
      const retail = stnRetail(t, t.lines, "qtyissued"), rateOf = (l: R) => stnDisc(l, retail ? l.retailrate : l.dealerrate);
      const vat = stnVat(t, t.lines.reduce((a: number, l: R) => a + (l.qtyissued ?? 0) * rateOf(l), 0));
      const { at: sentAt, created } = stnTimes(t, "12:00");
      const lines = t.lines.map((l: R) => {
        const pid = partId.get(`${String(l.part).toUpperCase()}|${l.partflag}`);
        const q = rq(l.qtyissued ?? 0);
        if (q !== (l.qtyissued ?? 0)) add("Transfers — in transit, fractional quantities rounded", `| ${pair.from} → ${pair.to} | ${src.label}-${t.bill} | ${l.part} | ${l.partflag} | ${l.qtyissued} | ${q}${q === 0 ? " (line left out)" : ""} | ${money((q - (l.qtyissued ?? 0)) * (l.dealerrate ?? 0))} |`);
        // The part ordered, when the sender sent another (an alternate): csissue partordered.
        const asked = s(l.partordered) ? partId.get(`${String(l.partordered).toUpperCase()}|${l.flagordered ?? l.partflag}`) : undefined;
        const amount = Math.round(q * rateOf(l) * 100) / 100;
        return pid ? { id: randomUUID(), requestedPartId: asked ?? pid, partId: pid, isAlternate: !!asked && asked !== pid, quantity: q, unitRate: rateOf(l), amount,
          vatPercent: vat, taxAmount: Math.round(amount * vat) / 100, createdAt: created, orderKey: stnOrderKey(src.db, t.storelocation, l) } : null;
      });
      if (lines.some((l: R | null) => !l)) { add("Transfers — in transit, not loaded", `| ${pair.from} → ${pair.to} | ${t.bill} | ${t.billdate} | ${money(t.billamount ?? 0)} | a part is not in the part master |`); continue; }
      // Part key → its first line, for the STN's cases (section 25): same order as t.lines until the filter below.
      const transitLineBy = new Map<string, string>(), transitExact = new Map<string, string>();
      t.lines.forEach((l: R, i: number) => {
        if (!lines[i] || lines[i].quantity <= 0) return;
        const k = `${String(l.part).toUpperCase()}|${l.partflag}`, x = stnLineKey(l.part, l.partflag, l.orderno, l.partordered, l.flagordered);
        if (!transitLineBy.has(k)) transitLineBy.set(k, lines[i].id);
        if (!transitExact.has(x)) transitExact.set(x, lines[i].id);
      });
      lines.splice(0, lines.length, ...lines.filter((l: R) => l.quantity > 0));
      const orderKeys = lines.map((l: R) => l.orderKey as string | null);
      lines.forEach((l: R) => delete l.orderKey);
      if (!lines.length) { add("Transfers — in transit, not loaded", `| ${pair.from} → ${pair.to} | ${t.bill} | ${t.billdate} | ${money(t.billamount ?? 0)} | every line rounds to quantity 0 |`); continue; }
      // Legacy deducts stock when the STN is made, so the maker also dispatched it.
      const stnBy = madeBy(src, t.userid, "STNs (in transit)");
      const stn = await prisma.stockTransferNote.create({
        data: {
          stnNumber: number("STN", src, `${src.label}-${t.bill}`), sourceBranchId: gb.get(from)!.id!, destinationBranchId: gb.get(to)!.id!, status: "DISPATCHED", documentDate: sentAt, dispatchedAt: sentAt, stockDeducted: true,
          createdById: stnBy, dispatchedById: stnBy, createdAt: created, taxForm: s(t.taxform), legacyGatePassNumber: s(t.gatepass),
          totalQuantity: lines.reduce((a: number, l: R) => a + l.quantity, 0), totalValue: Math.round(lines.reduce((a: number, l: R) => a + l.amount, 0) * 100) / 100,
          taxAmount: Math.round(lines.reduce((a: number, l: R) => a + l.taxAmount, 0) * 100) / 100,
          transportMode: stnTransport(t.transport) as any, remarks: [stnRemarks(t), retail && "Valued at the retail rate (legacy rate type R)"].filter(Boolean).join(". ") || null, lines: { create: lines },
        },
      });
      lines.forEach((l: R, i: number) => { if (orderKeys[i]) stnLineOrders.push({ lineId: l.id, stnId: stn.id, key: orderKeys[i]! }); });
      // The stock left the sender when the STN was made (stockDeducted): its movement out, like a received STN's.
      for (const l of lines as R[]) move(gb.get(from)!.id!, l.partId, "TRANSFER_OUT", -l.quantity, stn.id, sentAt, `Legacy STN ${clean(t.storelocation)} ${t.bill} (in transit)`, stnBy);
      const age = Math.round(days(cutover, t.billdate));
      add("Transfers — in transit at the cutover (loaded as dispatched)", `| ${pair.from} → ${pair.to} | ${src.label}-${t.bill} | ${t.billdate} | ${age > 30 ? `**${age}**` : age} | ${money(t.billamount ?? 0)} | ${t.lines.length} | ${s(t.remarks) ?? ""} |`);
      pair.loaded++;
      inTransitStns.add(`${src.db}|${clean(t.storelocation)}|${t.bill}`);
      stnAnyByLegacy.set(`${src.db}|${clean(t.storelocation)}|${t.bill}`, stn.id);
      stnInfo.set(stn.id, { status: "DISPATCHED", branchId: gb.get(from)!.id!, at: sentAt, lines: transitLineBy, exact: transitExact });
  }
  for (const [, p] of pairs) {
    add("Transfers by route", `| ${p.db} | ${p.from} | ${p.to} | ${p.n} | ${p.cancelled} | ${p.unchecked ? "–" : p.matched} | ${p.unchecked ? "–" : p.loaded} | ${p.unchecked ? `${p.unchecked} not checked (₦${money(p.value)}): receiving database not loaded` : ""} |`);
  }
  // SRNs from a loaded sender that no STN claimed (from the date of the route's first STN, so the window edge is not flagged).
  for (const x of srns.filter((x) => !x.used && x.from && owned.has(x.from))) {
    const pair = pairs.get(`${x.from}→${x.to}`);
    if (pair && x.billdate < pair.first) continue;
    add("Transfers — SRN with no STN found", `| ${x.src.db} | ${gb.get(x.from!)!.name} → ${gb.get(x.to)!.name} | ${x.bill} | ${x.billdate} | ${money(x.billamount ?? 0)} | ${x.remarks ?? ""} |`);
  }
  for (const src of sources) {
    const ps = [...pairs.values()].filter((p) => p.db === src.db);
    counts.push(["Transfers in transit (STNs out)", src.db, ps.reduce((a, p) => a + p.n, 0), ps.reduce((a, p) => a + p.loaded, 0), `STNs in the year to ${cutover}: ${ps.reduce((a, p) => a + p.matched, 0)} matched to the receiver's SRNs, ${ps.reduce((a, p) => a + p.cancelled, 0)} cancelled, ${ps.reduce((a, p) => a + p.unchecked, 0)} to branches not loaded (not checked)`]);
  }

  // ── Notes per database ──
  for (const src of sources) {
    const t = (k: string) => src.read("legacy_totals").find((x) => x.k === k);
    const last = ["last_job", "last_countersale", "last_mrn"].map((k) => t(k)?.s).filter(Boolean).sort().pop();
    if (last && last > cutover) {
      add("Warnings", `- ${src.db}: the backup runs to ${last}, after the shared cutover ${cutover}. Documents after the cutover were left out (${t("orders_after_cutover")?.n ?? 0} customer orders; STNs, SRNs and counter sales by date) and the ${src.read("late_movements").length} stock lines they moved were rolled back, so stock is the book stock at ${cutover}. ${t("parts_created_after_cutover")?.n ?? 0} part(s) created in partmast after the cutover were kept (master data).`);
    }
    const pb = t("partybalance_fy");
    add("Warnings", `- ${src.db}: customer opening balances were **not** migrated. Legacy PartyBalance (year ${pb?.s}, ${pb?.n} rows) totals ₦${money(pb?.v ?? 0)}: the WINFA accounts module is unused and receivables are kept in Tally. Opening balances must come from Tally at go-live.`);
  }

  // A job or receipt whose customer code is in no legacy customer table (the record was deleted in legacy without a
  // trace; the document keeps only the code) gets one placeholder customer per code, so it loads as legacy grouped it
  // without guessing who it was. The vehicle's current owner may be a later owner, so it is not used.
  const placeholders = new Map<string, string>();
  const placeholderFor = async (src: Source, code: string | null) => {
    const k = `${src.db}|${code ?? ""}`;
    let id = placeholders.get(k);
    if (!id) {
      const name = code ? `Deleted customer ${code}` : "No customer on the document";
      id = (await prisma.customer.create({ data: { code: `X-${src.label}-${code ?? "NONE"}`, firstName: "Deleted customer", lastName: code ?? "none", companyName: name, type: "CORPORATE", partyStatus: "CUSTOMER", branchId: homeId(src) } })).id;
      placeholders.set(k, id);
      add("Placeholder customers (customer deleted in legacy)", `| ${src.db} | ${code ?? "(none)"} | ${name} |`);
    }
    return id;
  };

  // ── 15. Workshop history (export.ps1 -AllHistory): every billed or cancelled job card with its complaints, parts and
  // labour, and its job bills. History is a record; only its last 24 months post stock movements (section 24; the opening stock is the book
  // stock at the cutover), no receipts yet, no warranty claims. Jobs open at the cutover are section 9's.
  if (ALL) for (const src of sources) {
    const dir = join(src.dir, "hist");
    if (!existsSync(dir)) { add("Warnings", `- ${src.db}: no history exported (run with -Export -AllHistory).`); continue; }
    if (!readdirSync(dir).some((f) => f.startsWith("jobs_"))) continue; // no workshop in this database
    const years = [...new Set(readdirSync(dir).map((f) => /^jobs_(\d{4})\.json$/.exec(f)?.[1]).filter(Boolean) as string[])].sort();
    const readY = (name: string, y: string): R[] => readJson(join(dir, `${name}_${y}.json`));
    const openKeys = new Set(src.read("open_jobs").map((j) => `${j.trantype}|${j.job}`));
    // Job part returns (legacy requisitionreturnheader / detail, 2026-12-23): each return names the requisition and part
    // it returns. Loaded as the app records a return: a PartReturn on the issue (Completed) and a RETURNED stock movement
    // on the return's own date, so the issue keeps the quantity issued. Cancelled returns are left out (legacy did not
    // count them in the line's qtyreturned).
    const retKey = (r: R) => `${r.t}|${s(r.store)}|${s(r.series)}|${s(r.requisition)}|${String(r.part).toUpperCase()}|${s(r.partflag)}`;
    const retFile = join(dir, "job_returns.json");
    const jobReturns = groupBy((existsSync(retFile) ? (readJson(retFile) as R[]) : []).filter((r) => !r.cancelled), retKey);
    for (const list of jobReturns.values()) {
      for (const r of list) { const x = stnTimes({ entered: r.entered, billdate: r.dt }, "15:00"); r.at = x.at; r.created = x.created; r.left = r.qtyreturn ?? 0; }
      list.sort((a, b) => a.at.getTime() - b.at.getTime());
    }
    // Legacy requisition series = charge type (N 335,727, F 32,482, W 27,185, G 874 KP requisitions; header warranty matches).
    const reqCharge = (p: R) => ({ N: "CUSTOMER", F: "FREE", W: "WARRANTY", G: "GOODWILL" } as Record<string, string>)[String(p.series ?? "").trim().toUpperCase()] ?? charge(p.warranty) ?? "CUSTOMER";
    const charge = (w: any) => ({ N: "CUSTOMER", W: "WARRANTY", Y: "WARRANTY", F: "FREE", G: "GOODWILL" } as Record<string, string>)[String(w ?? "N").trim().toUpperCase()];
    const recentBilled = monthsBefore(cutover, 6);
    const st = { jobs: 0, pdi: 0, cancelled: 0, awaiting: 0, noCustomer: 0, placeholderJobs: 0, noVehicle: 0, complaints: 0, parts: 0, labour: 0, partsCancelled: 0, partsReturned: 0, noPart: 0, oddCharge: 0,
      openParts: 0, openLabour: 0, openOldIssues: 0, issuesCollected: 0, returns: 0, returnsStandIn: 0, returnsNoIssue: 0, returnsAfterCutover: 0, returnedIssues: 0, goodwillSplit: 0, untaxedParts: 0, requisitions: 0, reqCancelled: 0, reqLines: 0, reqLinesCancelled: 0, reqLinesNoPart: 0, slips: 0, issueStoreUnknown: 0, bills: 0, billsCancelled: 0, billsNoJob: 0, billsNoCustomer: 0, secondBill: 0, invoiceLines: 0, billValue: 0, open: 0 };
    const missingParts = new Map<string, number>();
    const firstYear = years[0], lastYear = years[years.length - 1];
    for (const y of years) {
      const jobIds = new Map<string, { id: string; customerId: string | null; at: Date; cancelled?: boolean }>();
      const jobRows: R[] = [];
      const troubles = groupBy(readY("troubles", y), (t) => `${t.t}|${t.job}`);
      const bills = readY("bills", y);
      const billed = new Set(bills.filter((b) => !b.cancelled).map((b) => `${b.t}|${b.job}`));
      for (const j of readY("jobs", y)) {
        const key = `${j.t}|${j.job}`;
        if (openKeys.has(key)) { st.open++; continue; }
        const pdi = j.t === "P";
        const at = lagosAt(j.jobdate, j.jobhm, "09:00");
        const delivered = j.delivered ? lagosAt(j.delivered, j.delhm, "17:00") : null;
        const readyAt = j.ready ? lagosAt(j.ready, j.readyhm, "15:00") : null;
        const billDate = j.billdt ? lagos(j.billdt, "16:00") : null;
        // Billed in the last 6 months and not delivered: the vehicle may still be waiting for collection.
        const awaiting = !j.cancelled && !delivered && billed.has(key) && (billDate ?? at) >= recentBilled;
        const status = j.cancelled ? "CANCELLED" : awaiting ? "BILLED" : "DELIVERED";
        const stage = j.cancelled ? "CANCELLED" : awaiting ? "DELIVERY" : "CLOSED";
        let customerId = j.custtype === "I" || !j.custtype ? src.customerId.get(j.customer) ?? null : null;
        if (!customerId && (j.custtype === "I" || !j.custtype)) { customerId = await placeholderFor(src, s(j.customer) ?? null); st.placeholderJobs++; st.noCustomer++; }
        const vehicle = j.chassis ? vehicleId.get(String(j.chassis).toUpperCase()) ?? null : null;
        const svc = s(j.service)?.toUpperCase();
        const ts = troubles.get(key) ?? [];
        const id = randomUUID();
        jobIds.set(key, { id, customerId, at, cancelled: !!j.cancelled });
        legacyJob.set(`${src.db}|${key}`, id);
        if (s(j.est)) jobNamesEst.push({ db: src.db, est: s(j.est)!, jobId: id, job: `${j.t} ${j.job}` });
        st.jobs++; if (pdi) st.pdi++; if (j.cancelled) st.cancelled++; if (awaiting) st.awaiting++; if (!customerId) st.noCustomer++; if (!vehicle) st.noVehicle++;
        jobRows.push({
          id, jobNumber: number("Job card", src, pdi ? `P${j.job}` : j.job, true), jobType: pdi ? "PDI" : "SERVICE", branchId: homeId(src), customerId, vehicleId: vehicle,
          pdiRegistration: pdi ? s(j.regno) : null,
          serviceTypeId: svc ? serviceTypes.get(svc) ?? null : null, description: s(ts[0]?.troubledesc) ?? `${svc ?? (pdi ? "PDI" : "Workshop")} job`,
          status, stage, stageEnteredAt: delivered ?? billDate ?? at, mileage: int(j.mileage), promisedAt: j.promisedt ? lagosAt(j.promisedt, j.promisehm, "17:00") : null,
          readyAt, billedAt: billDate, deliveredAt: delivered, completedAt: j.complete ? readyAt ?? billDate : null,
          inHouse: j.inhouse === null ? true : !!j.inhouse, isRepeat: !!j.rep, acFitted: String(j.acfitted ?? "").toUpperCase().startsWith("Y"),
          gatePassNumber: null, serviceCharge: j.servicecharge || null, openingSignatureRequired: false,
          serviceAdvisorId: staffOf(src, j.advisor, "Advisor"), technicianId: staffOf(src, j.mechanic, "Technician"),
          deliveryAdvisorId: staffOf(src, j.deladvisor, "Delivery advisor"), bayId: bayOf(src, j.bay), teamId: await teamFor(j.team),
          createdById: madeBy(src, j.userid, "Job cards (history)"),
          ...warrantyAt(vehicle, at, int(j.mileage)),
          remarks: details(s(j.remarks), s(j.gatepass) && `Gate pass ${s(j.gatepass)}`, s(j.booking) && `Booking ${s(j.booking)}`),
          createdAt: at,
        });
        const row = jobRows[jobRows.length - 1];
        noteJob(`${src.db}|${key}`, { id, day: String(j.jobdate).slice(0, 10), at, mileage: row.mileage, branchId: row.branchId, advisorId: row.serviceAdvisorId, technicianId: row.technicianId }, vehicle, customerId);
        if (s(j.booking)) jobByBooking.set(`${src.db}|${s(j.booking)}`, id);
      }
      for (const c of chunk(jobRows, 1000)) await prisma.jobCard.createMany({ data: c as any });
      const complaints: R[] = [];
      for (const [key, ts] of troubles) { const j = jobIds.get(key); if (!j) continue; for (const t of ts) complaints.push({ jobCardId: j.id, description: s(t.troubledesc) ?? s(t.trouble) ?? "Complaint", defectCode: s(t.trouble), spare: t.partamount ?? 0, oil: t.oil ?? 0, labour: t.labouramount ?? 0 }); }
      for (const c of chunk(complaints, 2000)) await prisma.jobComplaint.createMany({ data: c as Prisma.JobComplaintCreateManyInput[] });
      st.complaints += complaints.length;

      // Job bills. Our database allows one active bill per job: a second active legacy bill loads unlinked (listed).
      // Numbers: credit (I) bills keep the legacy number; cash (C) and Z bills, which reuse it, get their letter; PDI bills a P.
      const billIds = new Map<string, string>();
      const activeOn = new Set<string>();
      const invRows: R[] = [];
      for (const b of bills.sort((a, c) => String(a.billdate).localeCompare(String(c.billdate)))) {
        const jk = `${b.t}|${b.job}`, j = jobIds.get(jk);
        if (!j) { st.billsNoJob++; continue; }
        if (!j.customerId) { st.billsNoCustomer++; add("Workshop history — bills not loaded (job card has no customer)", `| ${src.db} | ${b.cashinv}${b.bill} | ${b.billdate} | ${b.t} ${b.job} | ${money(b.billamount ?? 0)} |`); continue; }
        const cancelled = !!b.cancelled;
        const second = !cancelled && activeOn.has(jk);
        if (!cancelled) activeOn.add(jk);
        if (second) { st.secondBill++; add("Workshop history — second active bill on a job (loaded without the job link)", `| ${src.db} | ${b.t} ${b.job} | ${b.cashinv}${b.bill} | ${b.billdate} | ${money(b.billamount ?? 0)} |`); }
        const total = b.billamount ?? 0, tax = (b.fatax ?? 0) + (b.servtax ?? 0), round = b.roundoff ?? 0;
        const id = randomUUID();
        billIds.set(`${b.t}|${b.cashinv}|${b.bill}|${b.billtype}`, id);
        st.bills++; if (cancelled) st.billsCancelled++; else st.billValue += total;
        const base = `${b.t === "P" ? "P" : ""}${b.cashinv === "I" ? "" : b.cashinv}${b.bill}`;
        invRows.push({
          id, invoiceNumber: number("Job bill", src, base, true), customerId: j.customerId, jobCardId: second ? null : j.id, reportBranchId: homeId(src),
          issuedDate: lagos(b.billdate, "16:00"), subtotal: Math.round((total - tax - round) * 100) / 100, tax, vatAmount: tax, vatRate: 0, roundOff: round, total,
          // Legacy never set receipts off against bills (outstanding = bill amount on every bill; receivables are in
          // Tally), so history carries no balance: settled, and the customer's opening balance comes from Tally.
          outstandingAmount: 0, status: cancelled ? "Cancelled" : "Paid",
          cancelledAt: cancelled ? lagos(b.billdate, "16:00") : null, cancelRemark: cancelled ? s(b.cancelremark) : null,
          notes: details(loginName(src, b.userid) && `Prepared by ${loginName(src, b.userid)}`),
          createdAt: lagos(b.billdate, "16:00"),
        });
      }
      for (const c of chunk(invRows, 1000)) await prisma.invoice.createMany({ data: c as any });

      // Parts issued and labour done, each a job card line; billed lines also an invoice line on their bill.
      const lines: R[] = [], invLines: R[] = [], issueRows: R[] = [], returnRows: R[] = [], reqRows: R[] = [], reqLineRows: R[] = [], slipRows: R[] = [];
      const billOf = (r: R) => (r.bill ? billIds.get(`${r.t}|${r.cashinv}|${r.bill}|${r.billtype}`) : undefined);
      // Requisitions (table 40, user 2026-12-23: all history). Each legacy requisition is a PartRequisition: number = series
      // letter + legacy number (numbers repeat across series; P in front for PDI), charge type from the series (N customer,
      // F free, W warranty, G goodwill), the mechanic as engineer, the picking list, Cancelled when legacy cancelled it.
      // Each line is a PartRequisitionLine linked to its issue (when it has one), job card line and returns; amounts as the
      // app works them out (requisitionAmounts): quantity issued x rate, warranty 100/0, goodwill the legacy split.
      const reqIds = new Map<string, string>(), slipIds = new Map<string, string>();
      const m2 = (n: number) => Math.round(n * 100) / 100;
      const lineAt = (p: R, def: Date) => (p.dt ? stnTimes({ entered: p.entered, billdate: p.dt }, "11:00").at : def);
      const requisitionOf = (p: R, j: { id: string; at: Date }) => {
        const key = `${p.t}|${s(p.store)}|${s(p.series)}|${s(p.requisition)}`;
        const known = reqIds.get(key);
        if (known || !migrationUser) return known ?? null;
        const id = randomUUID(); reqIds.set(key, id);
        const day = p.hdt ?? p.dt, x = day ? stnTimes({ entered: p.entered, billdate: day }, "11:00") : { at: j.at, created: j.at };
        reqRows.push({
          id, requisitionNumber: number("Requisition", src, `${p.t === "P" ? "P" : ""}${s(p.series) ?? ""}${s(p.requisition)}`, true), requisitionDate: x.at,
          branchId: branchOf(src, p.store) ?? homeId(src), jobCardId: j.id, chargeType: reqCharge(p), engineerId: staffOf(src, p.mechanic, "Requisition mechanic"),
          pickingListNumber: s(p.picklist), status: p.hcancel ? "CANCELLED" : "ISSUED", createdById: madeBy(src, p.userid, "Job part requisitions") ?? migrationUser,
          // Legacy kept only the cancelled flag; the app requires a date and a user on a cancellation
          // (PartRequisition_cancel_reason_check): the requisition's own date and the migration account.
          cancelReason: p.hcancel ? "Cancelled in legacy (no date or reason recorded)" : null,
          cancelledAt: p.hcancel ? x.at : null, cancelledById: p.hcancel ? migrationUser : null, createdAt: x.created,
        });
        st.requisitions++; if (p.hcancel) st.reqCancelled++;
        return id;
      };
      const reqLine = (p: R, requisitionId: string | null, sparePartId: string | null, description: string, issuedQty: number, partIssuanceId: string | null, at: Date) => {
        if (!requisitionId) return null;
        if (!sparePartId) { st.reqLinesNoPart++; return null; }
        const type = reqCharge(p), rate = m2(p.retailrate ?? 0), amount = issuedQty ? m2(issuedQty * rate) : 0;
        const split = type === "WARRANTY" || type === "GOODWILL";
        const approval = type === "WARRANTY" ? 100 : type === "GOODWILL" ? Math.min(100, Math.max(0, p.approvalpercent ?? 0)) : null;
        const approvedAmount = split ? m2((amount * approval!) / 100) : 0;
        const id = randomUUID();
        reqLineRows.push({
          id, requisitionId, sparePartId, partIssuanceId, partSource: s(p.partflag) ?? "O", description, quantityRequired: rq(p.qtyrequired ?? issuedQty), quantityIssued: rq(issuedQty),
          rate, warrantyRate: p.warrantyrate ? m2(p.warrantyrate) : null, amount, approvalPercent: approval, customerPercent: split ? m2(100 - approval!) : null,
          approvedAmount, customerAmount: type === "CUSTOMER" ? amount : split ? m2(amount - approvedAmount) : 0, createdAt: at,
        });
        st.reqLines++;
        return id;
      };
      for (const p of readY("parts", y)) {
        const j = jobIds.get(`${p.t}|${p.job}`) ?? openJobRef.get(`${src.db}|${p.t}|${p.job}`);
        if (j && "open" in j) st.openParts++;
        if (!j) continue;
        const requisitionId = requisitionOf(p, j);
        if (p.cancelled) {
          st.partsCancelled++;
          // A cancelled requisition keeps its lines as legacy had them; a line cancelled on its own issued nothing.
          const pid = partId.get(`${String(p.part).toUpperCase()}|${p.partflag}`) ?? null;
          if (!p.hcancel) st.reqLinesCancelled++;
          reqLine(p, requisitionId, pid, pid ? partName.get(pid) ?? p.part : p.part, p.hcancel ? p.qtyissued ?? 0 : 0, null, lineAt(p, j.at));
          continue;
        }
        // The line's legacy returns, oldest first, up to its qtyreturned (a part twice on one requisition shares them).
        // Returns dated after the cutover had not happened at the cutover; qtyreturned with no return document behind it
        // becomes one stand-in return, labelled as set by the data migration.
        const issued = p.qtyissued ?? 0, pool = jobReturns.get(retKey(p)) ?? [];
        let want = p.qtyreturned ?? 0;
        const taken: { r: R; q: number }[] = [];
        for (const r of pool) {
          if (want <= 0.0001) break;
          if (r.left <= 0.0001) continue;
          const q = Math.min(r.left, want);
          r.left -= q; want -= q;
          if (r.at > cutoverAt) st.returnsAfterCutover++; else taken.push({ r, q });
        }
        const standIn = want > 0.0001 ? want : 0;
        const qty = issued - taken.reduce((a, x) => a + x.q, 0) - standIn;
        if (qty <= 0) st.partsReturned++;
        const chargeType = charge(p.warranty);
        if (!chargeType) st.oddCharge++;
        const number_ = String(p.part).toUpperCase();
        const sparePartId = partId.get(`${number_}|${p.partflag}`) ?? null;
        if (!sparePartId) { st.noPart++; missingParts.set(`${p.part}|${p.partflag}`, (missingParts.get(`${p.part}|${p.partflag}`) ?? 0) + 1); }
        const rate = p.retailrate ?? 0, amount = Math.round(qty * rate * 100) / 100;
        // The requisition's entry time (requisitionpartheader.TRANTIME) on the line's date; 11:00 when it was entered on another day.
        const createdAt = p.dt ? stnTimes({ entered: p.entered, billdate: p.dt }, "11:00").at : j.at;
        const description = sparePartId ? partName.get(sparePartId) ?? p.part : `${p.part} (${p.partflag}) — not in the part master`;
        const id = randomUUID();
        // In the movement window: a part issue (what the reports name as the job) and its stock movement.
        let partIssuanceId: string | null = null, issueId: string | null = null, requisitionLineId: string | null = null;
        if (!j.cancelled && sparePartId && migrationUser) {
          const iid = randomUUID();
          // The store the requisition drew from (QS for Quick Service Bay jobs), not the job's branch.
          const issueBranch = branchOf(src, p.store) ?? homeId(src);
          if (!branchOf(src, p.store)) st.issueStoreUnknown++;
          const moved = issued > 0 && move(issueBranch, sparePartId, "ISSUED", -issued, iid, createdAt, `Legacy job issue ${p.t} ${p.job}`, loginId(src, p.userid));
          // A job still open at the cutover shows its issued parts on the repair stage from its part issues, whatever
          // their age: an issue before the movement window gets the issue record without a stock movement (the stock
          // left before the window's opening balance).
          if (issued > 0 && (moved || "open" in j)) {
            if (qty > 0) partIssuanceId = iid; else st.returnedIssues++;
            issueId = iid;
            requisitionLineId = reqLine(p, requisitionId, sparePartId, description, issued, iid, createdAt);
            if (!moved) st.openOldIssues++;
            // Legacy raised each requisition for a mechanic (requisitionpartheader.mechanic) and handed the parts over at
            // issue; there was no collection step, so the issue is collected by that mechanic when issued (no signature).
            const receivedById = staffOf(src, p.mechanic, "Requisition mechanic");
            if (receivedById) st.issuesCollected++;
            issueRows.push({ id: iid, branchId: issueBranch, sparePartId, jobCardId: j.id, issuedById: madeBy(src, p.userid, "Job part issues") ?? migrationUser, quantity: rq(issued), partSource: s(p.partflag), issuedAt: createdAt,
              receivedById, receivedAt: receivedById ? createdAt : null,
              notes: details(s(p.requisition) && `Legacy requisition ${s(p.store) ?? ""} ${s(p.series) ?? ""}${s(p.requisition)}`.replace(/\s+/g, " ")), createdAt });
            for (const { r, q } of taken) {
              const rid = randomUUID();
              move(issueBranch, sparePartId, "RETURNED", q, iid, r.at, `Legacy job return ${s(r.series) ?? ""}${s(r.reqreturn)}`, loginId(src, r.userid));
              // The legacy return document becomes a return slip on the requisition, as the app's return flow makes one.
              const sk = `${r.t}|${s(r.store)}|${s(r.series)}|${s(r.reqreturn)}`;
              let returnSlipId = slipIds.get(sk) ?? null;
              if (!returnSlipId && requisitionId) {
                returnSlipId = randomUUID(); slipIds.set(sk, returnSlipId);
                slipRows.push({ id: returnSlipId, returnNumber: number("Job return slip", src, `${r.t === "P" ? "P" : ""}${s(r.series) ?? ""}${s(r.reqreturn)}`, true), returnDate: r.at, branchId: issueBranch,
                  jobCardId: j.id, requisitionId, status: "COMPLETED", createdById: madeBy(src, r.userid, "Job part returns") ?? migrationUser, createdAt: r.created });
                st.slips++;
              }
              returnRows.push({ id: rid, partIssuanceId: iid, returnSlipId, requisitionLineId, returnedById: madeBy(src, r.userid, "Job part returns") ?? migrationUser, quantity: rq(q), status: "Completed",
                rate: r.retailrate ?? rate, amount: Math.round(q * (r.retailrate ?? rate) * 100) / 100,
                reason: `Legacy return ${s(r.store) ?? ""} ${s(r.series) ?? ""}${s(r.reqreturn)}`.replace(/\s+/g, " "), returnedAt: r.at, createdAt: r.created });
              st.returns++;
            }
            if (standIn) {
              move(issueBranch, sparePartId, "RETURNED", standIn, iid, createdAt, `Legacy job return (no document) ${p.t} ${p.job}`, loginId(src, p.userid));
              returnRows.push({ id: randomUUID(), partIssuanceId: iid, requisitionLineId, returnedById: migrationUser, quantity: rq(standIn), status: "Completed", rate, amount: Math.round(standIn * rate * 100) / 100,
                reason: "Returned in legacy with no return document (the requisition line's returned quantity); set by the data migration", returnedAt: createdAt, createdAt });
              st.returnsStandIn++;
              add("Workshop history — job part returns with no legacy return document (stand-in return loaded)", `| ${src.db} | ${p.t} ${p.job} | ${s(p.series) ?? ""}${s(p.requisition)} | ${p.part} | ${issued} | ${p.qtyreturned ?? 0} | ${Math.round(standIn * 100) / 100} |`);
            }
          } else st.returnsNoIssue += taken.length + (standIn ? 1 : 0);
        } else st.returnsNoIssue += taken.length + (standIn ? 1 : 0);
        // No issue record (before the window): the requisition line still loads, as legacy had it.
        if (!issueId) requisitionLineId = reqLine(p, requisitionId, sparePartId, description, issued, null, createdAt);
        if (qty <= 0) continue;
        // VAT (table 41): a billed line is taxable when legacy charged VAT on it (requisitionpartdetail.taxpercentage);
        // legacy sets the rate only at billing, so an unbilled line takes the part's taxable flag, as the app's own lines do.
        const taxable = p.bill ? (p.taxpercentage ?? 0) > 0 : sparePartId ? partTaxable.get(sparePartId) ?? true : true;
        const inv = billOf(p), base = { jobCardId: j.id, kind: "PART", createdById: madeBy(src, p.userid, "Job card lines (parts, by requisition)"), sparePartId, requisitionLineId, description, partSource: p.partflag, rate, taxable, chargeTypeReason: null, createdAt };
        // Goodwill split (legacy approvalpercent / customerpercent): two lines on the same requisition line, as the app's
        // requisitionAmounts charges make them: the approved share as GOODWILL (keeping the issue link), the rest as CUSTOMER.
        const gw = chargeType === "GOODWILL" ? Math.min(100, Math.max(0, p.approvalpercent ?? 100)) : 100;
        const shares = gw > 0 && gw < 100
          ? (() => { const aq = (qty * gw) / 100, aa = Math.round(amount * gw) / 100; st.goodwillSplit++;
              return [{ id, chargeType: "GOODWILL", partIssuanceId, quantity: aq, amount: aa }, { id: randomUUID(), chargeType: "CUSTOMER", partIssuanceId: null, quantity: qty - aq, amount: Math.round((amount - aa) * 100) / 100 }]; })()
          : [{ id, chargeType: gw === 0 ? "CUSTOMER" : chargeType ?? "CUSTOMER", partIssuanceId, quantity: qty, amount }];
        for (const sh of shares) {
          lines.push({ ...base, ...sh });
          if (inv) invLines.push({ invoiceId: inv, jobCardLineId: sh.id, type: "PART", partId: sparePartId, description, quantity: sh.quantity, rate, amount: sh.amount, customerPaid: sh.chargeType === "CUSTOMER", createdAt });
        }
        if (!taxable) st.untaxedParts++;
        st.parts++;
      }
      for (const l of readY("labour", y)) {
        const j = jobIds.get(`${l.t}|${l.job}`) ?? openJobRef.get(`${src.db}|${l.t}|${l.job}`);
        if (j && "open" in j && !l.cancelled) st.openLabour++;
        if (!j || l.cancelled) continue;
        const chargeType = charge(l.warranty);
        if (!chargeType) st.oddCharge++;
        const amount = (chargeType && chargeType !== "CUSTOMER" ? l.warrantylabouramount || l.labouramount : l.labouramount) ?? 0, qty = l.hourscharged || 1;
        const createdAt = l.dt ? lagos(l.dt, "14:00") : j.at, description = `Labour ${s(l.labour) ?? ""}`.trim();
        const id = randomUUID();
        lines.push({ id, jobCardId: j.id, kind: "LABOUR", createdById: madeBy(src, l.userid, "Job card lines (labour, by labour slip)"), operationCode: s(l.labour), description, quantity: qty, rate: Math.round((amount / qty) * 100) / 100, amount, chargeType: chargeType ?? "CUSTOMER", chargeTypeReason: null, createdAt });
        const inv = billOf(l);
        if (inv) invLines.push({ invoiceId: inv, jobCardLineId: id, type: "LABOUR", description, quantity: qty, rate: Math.round((amount / qty) * 100) / 100, amount, customerPaid: (chargeType ?? "CUSTOMER") === "CUSTOMER", createdAt });
        st.labour++;
      }
      for (const c of chunk(reqRows, 2000)) await prisma.partRequisition.createMany({ data: c as any });
      for (const c of chunk(issueRows, 2000)) await prisma.partIssuance.createMany({ data: c as any });
      for (const c of chunk(reqLineRows, 2000)) await prisma.partRequisitionLine.createMany({ data: c as any });
      for (const c of chunk(slipRows, 2000)) await prisma.partReturnSlip.createMany({ data: c as any });
      for (const c of chunk(returnRows, 2000)) await prisma.partReturn.createMany({ data: c as any });
      for (const c of chunk(lines, 2000)) await prisma.jobCardLine.createMany({ data: c as any });
      for (const c of chunk(invLines, 2000)) await prisma.invoiceLine.createMany({ data: c as any });
      st.invoiceLines += invLines.length;
      process.stdout.write(`  ${src.db} history ${y}: ${jobRows.length} jobs, ${lines.length} lines, ${invRows.length} bills\n`);
    }
    // Returns no requisition line took: no line with that part on the requisition, or more than the line's qtyreturned.
    let returnsUnmatched = 0;
    for (const list of jobReturns.values()) for (const r of list) if (r.left > 0.0001) {
      returnsUnmatched++;
      add("Workshop history — job part returns matching no requisition line (not loaded)", `| ${src.db} | ${s(r.series) ?? ""}${s(r.reqreturn)} | ${r.dt} | ${s(r.series) ?? ""}${s(r.requisition)} | ${r.part} | ${Math.round(r.left * 100) / 100} |`);
    }
    for (const [k, n] of [...missingParts].sort((a, b) => b[1] - a[1]).slice(0, 200)) add("Workshop history — issued parts not in the part master (line kept, no part link; top 200)", `| ${src.db} | ${k.replace("|", " | ")} | ${n} |`);
    counts.push(["Workshop history: job cards", src.db, st.jobs + st.open, st.jobs, `${firstYear}–${lastYear}: every billed or cancelled job (${st.pdi} PDI, ${st.cancelled} cancelled; ${st.awaiting} billed in the last 6 months and not delivered, left at delivery); ${st.open} open at the cutover are section 9's. ${st.noCustomer} without a customer (${st.placeholderJobs} linked to a placeholder for a customer deleted in legacy), ${st.noVehicle} without a vehicle in our masters. ${st.complaints} complaints`]);
    counts.push(["Workshop history: parts and labour lines", src.db, st.parts + st.labour + st.partsCancelled + st.partsReturned, st.parts + st.labour, `${st.parts} part lines (issued less returned; ${st.partsCancelled} cancelled and ${st.partsReturned} fully returned left out; ${st.noPart} name a part not in our part master: kept without the link), ${st.labour} labour lines (of them, lines on jobs open at the cutover: ${st.openParts} part, ${st.openLabour} labour; ${st.openOldIssues} of those parts issued before the stock movement window get their issue record without a stock movement, so the repair stage shows them; ${st.issuesCollected} issue records collected by the requisition's mechanic when issued, as legacy handed parts over; ${st.goodwillSplit} goodwill lines split into the approved share and a customer share, ${st.untaxedParts} part lines without VAT (billed lines as legacy charged them, unbilled ones by the part's taxable flag); ${st.requisitions} requisitions (${st.reqCancelled} cancelled) with ${st.reqLines} lines (${st.reqLinesCancelled} lines cancelled on their own load with nothing issued; ${st.reqLinesNoPart} naming a part not in the part master left out) and ${st.slips} return slips; issues keep the quantity issued and ${st.returns} legacy returns load on them as returns on their own date (${st.returnsStandIn} stand-ins for returned quantities with no return document; ${st.returnedIssues} fully returned issues have an issue record but no job card line; ${st.returnsNoIssue} returns on lines with no issue record, ${st.returnsAfterCutover} dated after the cutover and ${returnsUnmatched} matching no requisition line not loaded); part issues come out of the store the requisition drew from, e.g. QS for Quick Service Bay jobs, and ${st.issueStoreUnknown} whose store is not a known store were taken from the job's branch); ${st.oddCharge} with an unknown charge flag loaded as customer. Stock movements for the last 24 months only (section 24)`]);
    counts.push(["Workshop history: job bills", src.db, st.bills + st.billsNoJob + st.billsNoCustomer, st.bills, `${st.bills - st.billsCancelled} active (₦${money(st.billValue)}) + ${st.billsCancelled} cancelled, stored totals, loaded as settled (receivables come from Tally); ${st.invoiceLines} bill lines. ${st.secondBill} second active bills on a job loaded without the job link; ${st.billsNoCustomer} on a job with no customer not loaded (listed)`]);

    // ── 15b. Repeat jobs (legacy repeat, 2026-12-15): each repeat names the earlier job, that job's mechanic, reason codes
    // 1–6 and the reviewer's remarks. Loaded as RepeatJob records like the app's own (repeat-job.logic): code 0 (WorkshopMaster
    // REPEAT_REASON "not a repeat") → NOT_REPEAT, other codes → CONFIRMED. No code (legacy never reviewed it; KP stopped
    // in Jan 2022) → PENDING_REVIEW when the job is within REPEAT_REVIEW_DAYS of the cutover, so the team can still review
    // it, else NOT_REVIEWED (counts as a repeat, kept out of the review queue; decided 2026-12-15). Flagged automatically at opening in legacy (repeatdays / repeatmileage), so source AUTOMATIC; no window recorded.
    {
      const file = join(dir, "repeats.json");
      const repeats: R[] = existsSync(file) ? readJson(file) : [];
      const reasonId = new Map((await prisma.workshopMaster.findMany({ where: { kind: "REPEAT_REASON" }, select: { id: true, code: true } })).map((r) => [r.code, r.id]));
      const rs = { noJob: 0, noPrev: 0, twice: 0, status: new Map<string, number>() };
      const repRows: R[] = [], reasonRows: R[] = [], done = new Set<string>();
      for (const r of repeats) {
        const cur = jobInfo.get(`${src.db}|${r.t}|${r.job}`), prev = jobInfo.get(`${src.db}|${s(r.prevt) ?? "J"}|${s(r.prevjob)}`);
        if (!cur) { rs.noJob++; continue; }
        if (!prev || prev.id === cur.id) { rs.noPrev++; add("Repeat jobs — earlier job not loaded (repeat not recorded)", `| ${src.db} | ${r.t} ${r.job} | ${s(r.prevt) ?? ""} ${s(r.prevjob) ?? "(none)"} |`); continue; }
        if (done.has(cur.id)) { rs.twice++; continue; }
        done.add(cur.id);
        const codes = [...new Set([r.r1, r.r2, r.r3, r.r4, r.r5, r.r6].map(s).filter((c): c is string => !!c && reasonId.has(c)))];
        const status = codes.includes("0") ? "NOT_REPEAT" : codes.length ? "CONFIRMED" : cutoverAt.getTime() - cur.at.getTime() <= REPEAT_REVIEW_DAYS * 86_400_000 ? "PENDING_REVIEW" : "NOT_REVIEWED";
        rs.status.set(status, (rs.status.get(status) ?? 0) + 1);
        const id = randomUUID();
        const mech = staffOf(src, r.prevmech, "Repeat job — previous mechanic") ?? prev.technicianId;
        repRows.push({
          id, jobCardId: cur.id, previousJobId: prev.id, branchId: cur.branchId,
          daysDifference: Math.max(0, Math.round((Date.parse(cur.day) - Date.parse(prev.day)) / 86400000)),
          kmDifference: cur.mileage != null && prev.mileage != null && cur.mileage >= prev.mileage ? cur.mileage - prev.mileage : null,
          previousServiceAdvisorId: prev.advisorId, previousTechnicianIds: mech ? [mech] : [],
          source: "AUTOMATIC", status, remarks: s(r.remarks), reviewedById: status === "PENDING_REVIEW" || status === "NOT_REVIEWED" ? null : madeBy(src, r.userid, "Repeat job reviews"), createdAt: cur.at,
        });
        codes.forEach((c, i) => reasonRows.push({ repeatJobId: id, reasonId: reasonId.get(c)!, position: i + 1 }));
      }
      for (const c of chunk(repRows, 2000)) await prisma.repeatJob.createMany({ data: c as Prisma.RepeatJobCreateManyInput[] });
      for (const c of chunk(reasonRows, 2000)) await prisma.repeatJobReason.createMany({ data: c as Prisma.RepeatJobReasonCreateManyInput[] });
      // The job card keeps its own link to the earlier job too (JobCard.previousJobId, read by older screens).
      await prisma.$executeRawUnsafe(`UPDATE "JobCard" j SET "previousJobId" = r."previousJobId" FROM "RepeatJob" r WHERE r."jobCardId" = j."id" AND j."previousJobId" IS NULL`);
      if (repeats.length) counts.push(["Repeat jobs", src.db, repeats.length, repRows.length, `legacy repeat records: ${[...rs.status].map(([k, n]) => `${k} ${n}`).join(", ")}; ${reasonRows.length} reason codes; ${rs.noPrev} whose earlier job is not loaded (listed), ${rs.noJob} whose job is not loaded, ${rs.twice} second records for the same job`]);
    }

    // ── 15c. Service appointment history (2026-12-15): every legacy booking up to the cutover that section 10 does not
    // load. Converted (bookingstatus C, or named by a job card) → CONVERTED, linked to its job card where legacy names it
    // (servbook.job or Job.booking); cancelled → CANCELLED; neither → NO_SHOW (the customer did not come).
    {
      const file = join(dir, "bookings_hist.json");
      const books: R[] = existsSync(file) ? readJson(file) : [];
      const bs = { noVehicle: 0, noCustomer: 0, linked: 0, status: new Map<string, number>() };
      const rows: R[] = [], links: [string, string][] = [], linkedJobs = new Set<string>();
      for (const b of books) {
        const vin = String(b.chassis ?? "").toUpperCase();
        const vId = vehicleId.get(vin);
        const cId = (s(b.custtype) ?? "I") === "I" ? src.customerId.get(b.customer) ?? ownerOf.get(vin) ?? null : ownerOf.get(vin) ?? null;
        if (!vId) { bs.noVehicle++; continue; }
        if (!cId) { bs.noCustomer++; continue; }
        const jobId = (s(b.job) && jobInfo.get(`${src.db}|${s(b.t) ?? "J"}|${s(b.job)}`)?.id) || jobByBooking.get(`${src.db}|${s(b.booking)}`);
        const cancelled = !!b.cancelled;
        const bookingStatus = !cancelled && (jobId || s(b.bookingstatus)?.toUpperCase() === "C") ? "CONVERTED" : cancelled ? "CANCELLED" : "NO_SHOW";
        bs.status.set(bookingStatus, (bs.status.get(bookingStatus) ?? 0) + 1);
        const id = randomUUID();
        const svc = s(b.service)?.toUpperCase();
        rows.push({
          id, bookingNumber: number("Booking", src, String(b.booking), true), branchId: homeId(src), customerId: cId, vehicleId: vId,
          serviceTypeId: svc ? serviceTypes.get(svc) ?? null : null, scheduledAt: lagosAt(b.bookedfordate, b.bookedhm, "09:00"), mileage: int(b.mileage),
          acFitted: s(b.acfitted) ? String(b.acfitted).toUpperCase().startsWith("Y") : null, bookingStatus,
          // The app requires a reason on a cancelled booking; legacy servbook records none.
          cancelReason: bookingStatus === "CANCELLED" ? "Cancelled in legacy (no reason recorded)" : null,
          status: bookingStatus === "CONVERTED" ? "Completed" : bookingStatus === "CANCELLED" ? "Cancelled" : "No Show",
          createdById: madeBy(src, b.userid, "Service appointments (history)"), createdAt: lagos(b.bookingdate),
        });
        if (jobId && !cancelled && !linkedJobs.has(jobId)) { linkedJobs.add(jobId); links.push([jobId, id]); }
      }
      for (const c of chunk(rows, 2000)) await prisma.serviceAppointment.createMany({ data: c as Prisma.ServiceAppointmentCreateManyInput[] });
      for (const c of chunk(links, 1000)) bs.linked += await prisma.$executeRawUnsafe(`UPDATE "JobCard" j SET "appointmentId" = v.a FROM (VALUES ${c.map(([jid, a]) => `('${jid}', '${a}')`).join(", ")}) v(j, a) WHERE j."id" = v.j AND j."appointmentId" IS NULL`);
      if (books.length) counts.push(["Service appointments (history)", src.db, books.length, rows.length, `bookings up to ${cutover} not open at the cutover: ${[...bs.status].map(([k, n]) => `${k} ${n}`).join(", ")}; ${bs.linked} linked to their job card; ${bs.noVehicle} with a vehicle and ${bs.noCustomer} with a customer not in our masters not loaded`]);
    }
  }

  // ── 15d. Previous owners (2026-12-15): the customers named on a vehicle's job cards, in date order. Each run of jobs
  // under one customer who is not the vehicle's owner now becomes a Previous ownership (from that customer's first job
  // to the next customer's first job), so a customer's page also lists the vehicles they used to bring in. The last
  // run is left out when it is the current owner (their Current ownership is section 7's) or the vehicle has no owner.
  if (ALL) {
    const ownerById = new Map([...vehicleId].map(([vin, id]) => [id, ownerOf.get(vin) ?? null]));
    const prevRows: R[] = [];
    let vehiclesWithPrev = 0;
    for (const [vId, jobs] of vehicleJobs) {
      const runs: { customerId: string; first: Date; last: Date }[] = [];
      for (const j of jobs.sort((a, b) => a.at.getTime() - b.at.getTime())) {
        const r = runs[runs.length - 1];
        if (r && r.customerId === j.customerId) r.last = j.at; else runs.push({ customerId: j.customerId, first: j.at, last: j.at });
      }
      const owner = ownerById.get(vId) ?? null;
      if (!owner || runs[runs.length - 1]?.customerId === owner) runs.pop();
      if (!runs.length) continue;
      vehiclesWithPrev++;
      runs.forEach((r, i) => prevRows.push({ vehicleId: vId, customerId: r.customerId, purchaseDate: r.first, saleDate: runs[i + 1]?.first ?? r.last, status: "Previous" }));
    }
    for (const c of chunk(prevRows, 2000)) await prisma.vehicleOwnership.createMany({ data: c as Prisma.VehicleOwnershipCreateManyInput[] });
    counts.push(["Vehicles — previous owners (from job cards)", dbs, vehicleJobs.size, prevRows.length, `${vehiclesWithPrev} of ${vehicleJobs.size} vehicles with job cards had other customers before their current owner; one Previous ownership per run of job cards under one customer`]);
  }

  // ── 16. Counter sales history (countersale type C) with their lines, and sale returns. Stock movements for
  // the last 24 months only (section 24); no credit note (legacy set returns off against the bill; receivables come from Tally).
  // Numbers: CS + the legacy bill number, as ours; cash (C) bills, which reuse the credit (I) numbers, get CS-C.
  // Loaded sales by database|store|bill, for their cases and packing lists (section 25; legacy CaseHeader CSSTNNo is
  // the bill number alone, so a credit (I) bill wins over a cash (C) bill of the same number).
  const csByLegacy = new Map<string, { csId: string; branchId: string; cancelled: boolean; credit: boolean; lines: Map<string, { id: string; partId: string | null }> }>();
  const csExecMiss = new Map<string, number>(); // db|legacy sales executive code that is no employee → bills
  if (ALL) for (const src of sources) {
    const dir = join(src.dir, "hist");
    const years = existsSync(dir) ? readdirSync(dir).map((f) => /^cs_(\d{4})\.json$/.exec(f)?.[1]).filter(Boolean).sort() as string[] : [];
    if (!years.length) continue;
    const readF = (name: string): R[] => readJson(join(dir, `${name}.json`));
    // Legacy sale forms L (VAT) and X (transfer without VAT). P, Y and Z are purchase forms Lagos sometimes billed with:
    // P and Y charged no VAT (as X), Z charged VAT (as L). They load as the form that behaves the same, with the legacy
    // form in the notes (table 33 review, user 2026-12-23).
    const taxForms: Record<string, string> = { L: "VAT_SALE", X: "TRANSFER_WITHOUT_VAT", P: "TRANSFER_WITHOUT_VAT", Y: "TRANSFER_WITHOUT_VAT", Z: "VAT_SALE" };
    const purchaseForms: Record<string, string> = { P: "Purchase - imported", Y: "Purchase local without VAT", Z: "Purchase - local" };
    const st = { sales: 0, cancelled: 0, value: 0, lines: 0, noPart: 0, noCustomer: 0, oddForm: new Map<string, number>(), gpClash: 0, fractions: 0,
      returns: 0, returnLines: 0, returnValue: 0, returnNoSale: 0, returnLineNoMatch: 0, returnNoBreakdown: 0, returnRaised: 0 };
    // Each sale's lines per part, in bill order, with the quantity sold and legacy's returned quantity: a part billed
    // on two lines of one bill (CPD 11) has its returns spread over both (table 35 review).
    type SalePartLine = { id: string; partId: string | null; qty: number; ret: number; taken: number; label: string };
    const sales = new Map<string, { invoiceId: string; csId: string; customerId: string; branchId: string; lines: Map<string, { id: string; partId: string | null }>; partLines: Map<string, SalePartLine[]> }>();
    const loadedReturned = new Map<string, number>(); // invoice line id → returnedQuantity as loaded
    for (const y of years) {
      const linesBy = groupBy(readF(`csl_${y}`), (l) => `${l.store}|${l.cashinv}|${l.bill}`);
      const inv: R[] = [], csRows: R[] = [], invLines: R[] = [];
      for (const b of readF(`cs_${y}`)) {
        const key = `${b.store}|${b.cashinv}|${b.bill}`;
        const customerId = src.customerId.get(b.customer) ?? null;
        if (!customerId) { st.noCustomer++; add("Counter sales history — not loaded (customer not in our masters)", `| ${src.db} | ${b.store} | ${b.cashinv} ${b.bill} | ${b.billdate} | ${b.customer ?? ""} | ${money(b.billamount ?? 0)} |`); continue; }
        const branchId = branchOf(src, b.store) ?? homeId(src);
        const ls = linesBy.get(key) ?? [];
        let gross = 0, trade = 0, handling = 0;
        const lineIds = new Map<string, { id: string; partId: string | null }>();
        const partLines = new Map<string, SalePartLine[]>();
        // Entered at TRANTIME (on the bill day on all but 3 KP bills; table 33 review), else 13:00.
        const invoiceId = randomUUID(), { at: issued, created } = stnTimes({ entered: b.entered, billdate: b.billdate }, "13:00");
        for (const l of ls) {
          const qty = l.qtyissued ?? 0, rate = l.retailrate ?? 0, g = Math.round(qty * rate * 100) / 100;
          const td = g * (l.discountper ?? 0) / 100, h = (g - td) * (l.handlingper ?? 0) / 100;
          gross += g; trade += td; handling += h;
          const partId_ = partId.get(`${String(l.part).toUpperCase()}|${l.partflag}`) ?? null;
          if (!partId_) st.noPart++;
          const ret = l.qtyreturned ?? 0;
          if (!Number.isInteger(ret)) st.fractions++;
          const id = randomUUID();
          lineIds.set(`${String(l.part).toUpperCase()}|${l.partflag}`, { id, partId: partId_ });
          const pl = partLines.get(`${String(l.part).toUpperCase()}|${l.partflag}`) ?? partLines.set(`${String(l.part).toUpperCase()}|${l.partflag}`, []).get(`${String(l.part).toUpperCase()}|${l.partflag}`)!;
          pl.push({ id, partId: partId_, qty: rq(qty), ret: Math.max(0, Math.min(rq(ret), DECIMAL_QTY ? rq(qty) : Math.floor(qty))), taken: 0, label: `${b.cashinv} ${b.bill} | ${l.part}` });
          loadedReturned.set(id, pl[pl.length - 1].ret);
          if (partId_ && !b.cancelled && s(l.orderno)) cpoSaleLines.push({ lineId: id, key: `${src.db}|${clean(l.store).toUpperCase()}|${String(l.orderno).trim()}`, partId: partId_,
            orderedPartId: s(l.partordered) ? partId.get(`${String(l.partordered).toUpperCase()}|${l.partflagordered ?? l.partflag}`) ?? null : null });
          invLines.push({ id, invoiceId, type: "PART", partId: partId_, partSource: l.partflag, description: partId_ ? partName.get(partId_) ?? l.part : `${l.part} (${l.partflag}) — not in the part master`,
            quantity: qty, rate, amount: g, vatPercent: l.taxper ?? null, tradeDiscountPercent: l.discountper || null, handlingPercent: l.handlingper || null, unitCost: l.dealerrate ?? null,
            // Never more than the quantity sold (whole units only if stock quantities are whole numbers).
            returnedQuantity: Math.max(0, Math.min(rq(ret), DECIMAL_QTY ? rq(qty) : Math.floor(qty))), createdAt: issued });
        }
        const cancelled = !!b.cancelled, total = b.billamount ?? 0, round = b.roundoff ?? 0, cash = b.cashdisc ?? 0;
        if (!cancelled) for (const l of ls) move(branchId, partId.get(`${String(l.part).toUpperCase()}|${l.partflag}`), "ISSUED", -(l.qtyissued ?? 0), invoiceId, issued, `Legacy counter sale ${b.cashinv} ${b.bill}`, loginId(src, b.userid));
        const vat = b.fatax ?? Math.round((total - round - (gross - trade - cash + handling)) * 100) / 100;
        // The cash discount as the app keeps it: a % of the value after trade discount (partsDiscountPercent, used by
        // the counter-sale registers, VAT split and MIS to value each line and each return). Legacy CashDiscPer, or from
        // the amount where the two disagree (KP 33, CPD 2 bills); the bill's VAT rate from its lines (one rate per bill).
        // Table 36 review.
        const cashBase = gross - trade, perLegacy = Number(b.cashdiscper) || 0;
        const cashPercent = cash > 0 && cashBase > 0
          ? (perLegacy > 0 && Math.abs(cash - cashBase * perLegacy / 100) <= 1 ? perLegacy : Math.round(cash / cashBase * 100 * 1e6) / 1e6)
          : 0;
        const vatRate = Math.max(0, ...ls.map((l) => Number(l.taxper) || 0));
        st.sales++; st.lines += ls.length; if (cancelled) st.cancelled++; else st.value += total;
        const formCode = String(b.taxform ?? "L").trim().toUpperCase(), form = taxForms[formCode];
        if (!form || purchaseForms[formCode]) st.oddForm.set(formCode, (st.oddForm.get(formCode) ?? 0) + 1);
        // Gate passes share one series with job cards, STNs and challans: a number another document already holds is
        // kept in the notes and listed (table 33 review).
        const gp = s(b.gatepass);
        const gpUsed = gp ? (usedNumbers.get("Gate pass") ?? usedNumbers.set("Gate pass", new Set()).get("Gate pass")!) : null;
        const gate = gp && !gpUsed!.has(gp) ? (gpUsed!.add(gp), gp) : null;
        if (gp && !gate) { st.gpClash++; add("Counter sales history — gate pass number already used (kept in the notes)", `| ${src.db} | ${b.cashinv} ${b.bill} | ${b.billdate} | ${gp} |`); }
        inv.push({ id: invoiceId, invoiceNumber: number("Counter sale", src, `CS${b.cashinv === "C" ? "C" : ""}${b.bill}`, true), customerId, reportBranchId: branchId,
          issuedDate: issued, subtotal: Math.round(gross * 100) / 100, partsTotal: Math.round(gross * 100) / 100, tradeDiscountAmount: Math.round(trade * 100) / 100,
          handlingAmount: Math.round(handling * 100) / 100, partsDiscountAmount: cash, partsDiscountPercent: Math.min(100, cashPercent), vatAmount: vat, tax: vat, vatRate, roundOff: round, total,
          outstandingAmount: 0, status: cancelled ? "Cancelled" : "Paid",
          cancelledAt: cancelled ? issued : null, cancelRemark: cancelled ? s(b.cancelremark) : null,
          notes: details(s(b.remarks), s(b.customerorder) && `CPO ${s(b.customerorder)}`, s(b.jobno) && `Job ${s(b.jobno)}`,
            purchaseForms[formCode] && `Legacy tax form ${formCode} (${purchaseForms[formCode]})`, s(b.cardref) && `Card / payment reference ${s(b.cardref)}`, gp && !gate && `Legacy gate pass ${gp} (number also used by another document)`),
          createdAt: created });
        const csId = randomUUID();
        const execCode = s(b.salesexecutive)?.toUpperCase();
        const execId = execCode ? staffUser.get(`${src.db}|${execCode}`) ?? null : null;
        if (execCode && !execId) csExecMiss.set(`${src.db}|${execCode}`, (csExecMiss.get(`${src.db}|${execCode}`) ?? 0) + 1);
        csRows.push({ id: csId, invoiceId, branchId, salesExecutiveId: execId ?? (execCode ? null : madeBy(src, b.userid, "Counter sales (no sales executive in legacy: the maker)")), transportMode: stnTransport(b.transport), transporter: s(b.transporter), grNumber: s(b.grno),
          grDate: b.grdate ? lagos(b.grdate) : null, numberOfCases: int(b.cases), gatePassNumber: gate, taxForm: form ?? "VAT_SALE", createdAt: created });
        sales.set(key, { invoiceId, csId, customerId, branchId, lines: lineIds, partLines });
        const legacyKey = `${src.db}|${b.store}|${s(b.bill)}`, credit = b.cashinv !== "C";
        if (credit || !csByLegacy.get(legacyKey)?.credit) csByLegacy.set(legacyKey, { csId, branchId, cancelled, credit, lines: lineIds });
      }
      for (const c of chunk(inv, 1000)) await prisma.invoice.createMany({ data: c as any });
      for (const c of chunk(csRows, 1000)) await prisma.counterSale.createMany({ data: c as any });
      for (const c of chunk(invLines, 2000)) await prisma.invoiceLine.createMany({ data: c as any });
      process.stdout.write(`  ${src.db} counter sales ${y}: ${inv.length} sales, ${invLines.length} lines\n`);
    }
    // Sale returns, against the sale they return (store + sale's cash/credit + bill).
    const rLines = groupBy(readF("csr_lines"), (l) => `${l.store}|${l.cashinv}|${l.billreturn}`);
    for (const r of readF("csr_returns")) {
      const sale = sales.get(`${r.store}|${r.cashinvbill ?? r.cashinv}|${r.bill}`);
      if (!sale) { st.returnNoSale++; add("Counter sales history — returns not loaded (sale not loaded)", `| ${src.db} | ${r.store} | ${r.cashinv} ${r.billreturn} | ${r.dt} | sale ${r.bill} | ${money(r.amount ?? 0)} |`); continue; }
      const ls = rLines.get(`${r.store}|${r.cashinv}|${r.billreturn}`) ?? [];
      const lines: R[] = [];
      let gross = 0, trade = 0, handling = 0;
      for (const l of ls) {
        const pls = (sale.partLines.get(`${String(l.part).toUpperCase()}|${l.partflag}`) ?? []).filter((x) => x.partId);
        if (!pls.length) { st.returnLineNoMatch++; continue; }
        const qty = rq(l.qtyreturned ?? 0), rate = l.retailrate ?? 0, g = Math.round(qty * rate * 100) / 100;
        if (!Number.isInteger(l.qtyreturned ?? 0)) st.fractions++;
        if (qty <= 0) { st.returnLineNoMatch++; continue; }
        const td = g * (l.discountper ?? 0) / 100;
        gross += g; trade += td; handling += (g - td) * (l.handlingper ?? 0) / 100;
        // Spread over the bill's lines of the part: first where legacy shows units returned, then where units are left.
        // The rate is the return's own (legacy credited at it; 9 lines differ from the bill's rate).
        let left = qty;
        const take = (x: SalePartLine, room: number) => { const q = rq(Math.min(left, Math.max(0, room))); if (q <= 0) return; x.taken = rq(x.taken + q); left = rq(left - q); lines.push({ invoiceLineId: x.id, partId: x.partId, quantity: q, rate, amount: Math.round(q * rate * 100) / 100 }); };
        for (const x of pls) if (left > 0) take(x, x.ret - x.taken);
        for (const x of pls) if (left > 0) take(x, x.qty - x.taken);
        if (left > 0) take(pls[pls.length - 1], left); // never happens in legacy (no return above the quantity sold)
      }
      const total = r.amount ?? 0, round = r.roundoff ?? 0;
      // Amounts from the return's own breakdown (CsRetFaTax, every return; table 34 review): the cash discount reversed
      // (the app's discountAmount) and VAT as legacy stored them. Before, VAT was the remainder and took in the cash
      // discount (negative VAT on the returns of zero-value bills). Worked out from the lines only if the row is missing.
      const hasF = r.sale != null, m2 = (n: number) => Math.round(n * 100) / 100;
      const cashDisc = hasF ? m2(r.cashdisc ?? 0) : 0;
      const g2 = hasF ? m2(r.sale) : m2(gross), t2 = hasF ? m2(r.tradedisc ?? 0) : m2(trade), h2 = hasF ? m2(r.handling ?? 0) : m2(handling);
      const vat = hasF ? m2(r.vat ?? 0) : m2(total - round - (gross - trade + handling));
      if (!hasF) st.returnNoBreakdown++;
      // Entered at TRANTIME (on the return day on all but 3 KP returns), else 13:00.
      const { at: retAt, created: retCreated } = stnTimes({ entered: r.entered, billdate: r.dt }, "13:00");
      const retId = randomUUID();
      for (const l of lines) move(sale.branchId, l.partId, "RETURNED", l.quantity, retId, retAt, `Legacy sale return ${r.cashinv} ${r.billreturn}`, loginId(src, r.userid));
      await prisma.counterSaleReturn.create({ data: {
        id: retId, returnNumber: number("Sale return", src, `${r.cashinv === "C" ? "C" : ""}${r.billreturn}`, true), counterSaleId: sale.csId, branchId: sale.branchId, customerId: sale.customerId,
        returnDate: retAt, reason: null,
        grossAmount: g2, discountAmount: cashDisc, tradeDiscountAmount: t2, handlingAmount: h2,
        vatAmount: vat, roundOff: round, total, createdById: madeBy(src, r.userid, "Counter-sale returns"), createdAt: retCreated, lines: { create: lines },
      } as any });
      st.returns++; st.returnLines += lines.length; st.returnValue += total;
    }
    counts.push(["Counter sales history", src.db, st.sales + st.noCustomer, st.sales, `${years[0]}–${years[years.length - 1]}: ${st.sales - st.cancelled} active (₦${money(st.value)}) + ${st.cancelled} cancelled, stored totals, loaded as settled; ${st.lines} lines (${st.noPart} name a part not in our part master: kept without the link; ${st.fractions} fractional quantities (litres) returned${DECIMAL_QTY ? "" : ", held as whole units"}). ${st.noCustomer} with a customer not in our masters not loaded (listed). Purchase tax forms on sales (P/Y as without VAT, Z as VAT sale, form in the notes) or unknown forms (as VAT sale): ${[...st.oddForm].map(([f, n]) => `${f} ${n}`).join(", ") || "none"}. ${st.gpClash} gate pass numbers already used: kept in the notes, listed. Stock movements for the last 24 months only (section 24)`]);
    // A bill line's returned quantity never below the units its returns took (legacy left csissue.qtyreturned at 0 on
    // 3 KP lines returned in 2008–2009; table 35 review, as MRN lines in table 28).
    {
      const raise: [string, number, number, string][] = [];
      for (const sale of sales.values()) for (const pl of sale.partLines.values()) for (const x of pl) if (x.taken > (loadedReturned.get(x.id) ?? 0)) raise.push([x.id, loadedReturned.get(x.id) ?? 0, x.taken, x.label]);
      for (const [id, from, to, label] of raise) {
        await prisma.invoiceLine.update({ where: { id }, data: { returnedQuantity: to } });
        add("Counter sales history — bill line returned quantity raised to match its returns", `| ${src.db} | ${label} | ${qty(from)} | ${qty(to)} |`);
      }
      st.returnRaised = raise.length;
    }
    counts.push(["Counter sale returns history", src.db, st.returns + st.returnNoSale, st.returns, `₦${money(st.returnValue)}, ${st.returnLines} lines (${st.returnLineNoMatch} return lines whose part is not on the sale or not in our part master left out); ${st.returnNoSale} whose sale was not loaded (listed); amounts from legacy's return breakdown (CsRetFaTax), ${st.returnNoBreakdown} without one worked out from the lines; ${st.returnRaised} bill lines' returned quantity raised to match their returns. No credit note; stock movements for the last 24 months only`]);
  }
  // ── 17. Receipts history (rechead). Legacy recorded every receipt as an advance with no bill allocation (the bill is
  // named only in the remarks) and kept receivables in Tally. So receipts load as fully used (no unallocated
  // advance left, which would show as customer credit) and with no allocation; the remarks keep the bill reference.
  if (ALL) for (const src of sources) {
    const dir = join(src.dir, "hist");
    const years = existsSync(dir) ? readdirSync(dir).map((f) => /^rc_(\d{4})\.json$/.exec(f)?.[1]).filter(Boolean).sort() as string[] : [];
    if (!years.length) continue;
    const modeOf = (r: R) => {
      const p = String(r.paymode ?? "").toUpperCase(), ch = String(r.cheque ?? "").trim().toUpperCase();
      if (p === "C") return "CASH";
      if (ch === "POS") return "POS";
      return /^\d{4,}$/.test(ch) && !/^0+$/.test(ch) ? "CHEQUE" : "BANK_TRANSFER";
    };
    const st = { n: 0, value: 0, cancelled: 0, noCustomer: 0, noCustomerValue: 0, placeholder: 0, modes: new Map<string, number>() };
    for (const y of years) {
      const rows: R[] = [];
      for (const r of readJson(join(dir, `rc_${y}.json`)) as R[]) {
        let customerId = src.customerId.get(r.customer) ?? null;
        if (!customerId) { customerId = await placeholderFor(src, s(r.customer) ?? null); st.placeholder++; }
        if (!customerId) { st.noCustomer++; st.noCustomerValue += r.amount ?? 0; add("Receipts history — not loaded (customer not in our masters)", `| ${src.db} | ${r.recno} | ${r.recdt} | ${r.customer ?? ""} | ${money(r.amount ?? 0)} | ${s(r.remarks) ?? ""} |`); continue; }
        const at = lagos(r.recdt, "12:00"), mode = modeOf(r), cancelled = !!r.cancelled;
        st.n++; st.modes.set(mode, (st.modes.get(mode) ?? 0) + 1);
        if (cancelled) st.cancelled++; else st.value += r.amount ?? 0;
        rows.push({ receiptNumber: number("Receipt", src, String(r.recno), true), customerId, branchId: homeId(src), amount: r.amount ?? 0, mode,
          chequeNumber: mode === "CHEQUE" ? s(r.cheque) : null, chequeDate: mode === "CHEQUE" && r.chequedate ? lagos(r.chequedate) : null,
          advanceAmount: 0, status: cancelled ? "CANCELLED" : "ACTIVE", cancelledAt: cancelled ? at : null, issuedAt: at, createdAt: at, issuedById: madeBy(src, r.userid, "Receipts"),
          reference: mode !== "CHEQUE" && s(r.cheque) && s(r.cheque) !== "0" ? s(r.cheque)!.slice(0, 190) : null,
          notes: details(s(r.remarks), s(r.narration), s(r.bank) && `Bank: ${s(r.bank)}`, s(r.financer) && `Financer: ${s(r.financer)}`) });
      }
      for (const c of chunk(rows, 2000)) await prisma.receipt.createMany({ data: c as any });
      process.stdout.write(`  ${src.db} receipts ${y}: ${rows.length}\n`);
    }
    counts.push(["Receipts history", src.db, st.n + st.noCustomer, st.n, `${years[0]}–${years[years.length - 1]}: ${st.n - st.cancelled} active (₦${money(st.value)}) + ${st.cancelled} cancelled; modes ${[...st.modes].map(([m, n]) => `${m} ${n}`).join(", ")}. Loaded fully used, with no allocation (legacy had none; the remarks name the bill). ${st.placeholder} linked to a placeholder customer (customer deleted in legacy). ${st.noCustomer} with a customer not in our masters not loaded (₦${money(st.noCustomerValue)}, listed). Banks kept in the notes (legacy bank codes are not in our bank master)`]);
  }
  // ── 18. Purchases history: MITs (received or cancelled), MRNs and MRN returns. Stock movements: last 24 months (section 24).
  // Every live MRN of an MIT links to it as a Mobis MRN (2026-12-17, user: "receive the rest"): legacy receives an MIT's
  // lines on one or more MRNs. A line no live MRN took is still to come: it loads with nothing short and the MIT loads
  // partly received, so the app can take it on a further MRN. A line an MRN took short was accepted short. Legacy-
  // cancelled MRNs load cancelled (listed); quantities are whole units.
  if (ALL) {
    const vendorIds = new Map((await prisma.customer.findMany({ where: { code: { startsWith: "V-" } }, select: { id: true, code: true } })).map((v) => [v.code!.slice(2), v.id]));
    // Stand-in party for an MRN whose vendor code is no legacy vendor: code X-<db label>-V-<code>, first name "Deleted
    // customer" so the app's placeholder filter (customer-placeholder.ts) hides it; not a vendor, so no picker offers it.
    const standIns = new Map<string, string>();
    const standInVendor = async (src: Source, code: string | null, name: string | null) => {
      const k = `${src.label}|${code ?? ""}`;
      let id = standIns.get(k);
      if (!id) {
        id = (await prisma.customer.create({ data: { code: `X-${src.label}-V-${code ?? "NONE"}`, firstName: "Deleted customer", lastName: code ?? "none",
          companyName: name ?? (code ? `Vendor ${code} (not a vendor in legacy)` : "No vendor on the MRN"), type: "CORPORATE", partyStatus: "CUSTOMER", branchId: homeId(src) } })).id;
        standIns.set(k, id);
      }
      return id;
    };
    for (const src of sources) {
      const dir = join(src.dir, "hist");
      if (!existsSync(join(dir, "p_mrn.json"))) continue;
      const readF = (name: string): R[] => readJson(join(dir, `${name}.json`));
      const vendorName = new Map(src.read("vendors").map((v) => [v.customer, s(v.custname) ?? v.customer]));
      const pk = (part: any, flag: any) => `${String(part).toUpperCase()}|${flag}`;
      const st = { mits: 0, mitCancelled: 0, mitPartial: 0, mitShort: 0, mitNoLiveMrn: 0, pendingQty: 0, mitLines: 0, mitLineRows: 0, overLines: 0, overQty: 0, mitNoPart: 0, mitSkipOpen: 0, mrns: 0, mobis: 0, laterMrn: 0, mrnValue: 0, mrnCancelled: 0, mrnNoVendor: 0, cancelMit: 0, approved: 0, notApproved: 0, splitLines: 0, splitParts: 0, splitMismatch: 0,
        mrnLines: 0, lineNoPart: 0, lineEmpty: 0, fractions: 0, rets: 0, retValue: 0, retNoMrn: 0, retLines: 0, retLineSkip: 0, retFull: 0, retRaised: 0 };
      // MITs. Open ones (no MRN yet) are section 13's: all loaded in transit, however old.
      const openMits = new Set(src.read("mits").filter((m) => !m.hasmrn).map(mitKey));
      // A cancelled MIT's lines are cancelled with it (status C, USERNAME = who cancelled): they load with it, as legacy
      // keeps them. Elsewhere a cancelled line is not part of the MIT.
      const mitHead = new Map(readF("p_mits").map((m) => [mitKey(m), m.status]));
      const mitLinesBy = groupBy(readF("p_mit_lines").filter((l) => l.status !== "C" || mitHead.get(mitKey(l)) === "C"), mitKey);
      // Cancelled MRNs (status C) never close an MIT: the first live MRN does.
      const mrnDates = new Map(readF("p_mrn").filter((m) => m.status !== "C").map((m) => [String(m.mrn), String(m.mrndate)]));
      const mitOfMrn = new Map<string, string>(), firstMrnOf = new Map<string, string>();
      for (const [mit, ls] of mitLinesBy) for (const l of ls) {
        const mrn = s(l.mrn); if (!mrn || !mrnDates.has(mrn) || l.status === "C") continue;
        if (!mitOfMrn.has(mrn)) mitOfMrn.set(mrn, mit);
        const f = firstMrnOf.get(mit);
        if (!f || (mrnDates.get(mrn) ?? "") < (mrnDates.get(f) ?? "") || ((mrnDates.get(mrn) ?? "") === (mrnDates.get(f) ?? "") && mrn < f)) firstMrnOf.set(mit, mrn);
      }
      const mitIds = new Map<string, { id: string; lines: Map<string, string> }>();
      // Each MIT line an MRN took, by MIT|MRN|part (table 26 review, 2026-12-22): legacy keeps one MRN line per part, but the
      // part may sit on several MIT lines (one per case; CPD 6,864 MRN lines over 15,787 MIT lines, 700 MITs). The MRN line
      // is split one per MIT line, as the app records an MRN, so cancelling it takes each MIT line's own quantities back.
      const mitSplit = new Map<string, { id: string; r: number; dmg: number; short: number; price: number }[]>();
      const mitRows: R[] = [], mitLineRows: R[] = [];
      for (const m of readF("p_mits")) {
        const no = String(m.mit), key = mitKey(m);
        if (openMits.has(key)) { st.mitSkipOpen++; continue; }
        const cancelled = m.status === "C", ls = mitLinesBy.get(key) ?? [];
        const id = randomUUID(), lines = new Map<string, string>();
        let pending = 0, shortQ = 0, taken = 0, tq = 0, ta = 0;
        const canceller = cancelled ? ls.map((l) => s(l.username)).find(Boolean) : null;
        for (const l of ls) {
          const pid = partId.get(pk(l.part, l.partflag));
          if (!pid) { st.mitNoPart++; continue; }
          // Taken = on a live MRN. A line no live MRN took is still to come (no short); one an MRN took short was accepted short.
          const onMrn = !!s(l.mrn) && mrnDates.has(String(s(l.mrn)));
          const q = rq(l.qty ?? 0), r = Math.min(rq(l.rcvd ?? 0), q), dmg = Math.min(rq(l.dmgd ?? 0), q - r);
          const rest = Math.max(0, q - r - dmg), short = cancelled || !onMrn ? 0 : rest;
          if ((l.rcvd ?? 0) + (l.dmgd ?? 0) > (l.qty ?? 0)) { st.overLines++; st.overQty += (l.rcvd ?? 0) + (l.dmgd ?? 0) - (l.qty ?? 0);
            add("Purchases history — MIT lines received beyond the invoice (MIT line capped; the MRN keeps the full receipt)", `| ${src.db} | ${no} | ${l.part} | ${qty(l.qty ?? 0)} | ${qty(l.rcvd ?? 0)} | ${qty(l.dmgd ?? 0)} | ${s(l.mrn) ?? ""} |`); }
          if (onMrn) taken++;
          else if (!cancelled) pending += rest;
          shortQ += short;
          const lid = randomUUID();
          if (!lines.has(pk(l.part, l.partflag))) lines.set(pk(l.part, l.partflag), lid);
          if (onMrn) { const sk = `${key}|${s(l.mrn)}|${pk(l.part, l.partflag)}`; (mitSplit.get(sk) ?? mitSplit.set(sk, []).get(sk)!).push({ id: lid, r, dmg, short, price: l.rate ?? 0 }); }
          mitLineRows.push({ id: lid, mitId: id, partId: pid, caseNumbers: s(l.caseno), quantity: q, unitPrice: l.rate ?? 0, amount: l.amount ?? q * (l.rate ?? 0),
            orderNumber: s(l.orderno), lineNumber: int(l.li), weight: l.weight ?? null, hsCode: s(l.hscode), orderedQuantity: int(l.orderqty), intRef: s(l.intref), filePartNumber: l.part, newPart: !!l.newpart,
            receivedQuantity: r, damagedQuantity: dmg, shortQuantity: short, createdAt: lagos(m.transitdate) });
          tq += q; ta += l.amount ?? 0;
        }
        const status = cancelled ? "CANCELLED" : !taken ? "IN_TRANSIT" : pending > 0 ? "PARTIALLY_RECEIVED" : "RECEIVED";
        st.mits++; st.mitLines += lines.size; st.mitLineRows += ls.length;
        if (cancelled) st.mitCancelled++;
        else if (!taken) st.mitNoLiveMrn++;
        else if (pending > 0) { st.mitPartial++; st.pendingQty += pending; }
        else if (shortQ > 0) st.mitShort++;
        if (status === "PARTIALLY_RECEIVED" || status === "IN_TRANSIT")
          add("Purchases history — MITs with lines still to come (receivable on a further MRN)", `| ${src.db} | ${no} | ${m.transitdate} | ${s(m.invoice) ?? ""} | ${status === "IN_TRANSIT" ? "in transit (its MRNs cancelled)" : "partly received"} | ${qty(pending)} |`);
        mitIds.set(key, { id, lines }); mitByLegacy.set(`${src.db}|${key}`, id);
        mitRows.push({ id, mitNumber: number("MIT", src, no, true), status,
          destinationBranchId: branchOf(src, m.store) ?? homeId(src), vendor: vendorName.get(m.vendor) ?? s(m.vendor), invoiceNumber: s(m.invoice),
          invoiceDate: m.invoicedate ? lagos(m.invoicedate) : null, conversionRate: m.conversion || null, physicalReceiptDate: m.physicaldate ? lagos(m.physicaldate) : null,
          // Cancelled: legacy MODDELDATE is the cancellation (set on every cancelled MIT).
          cancelledAt: cancelled ? lagosTs(m.moddel) ?? lagos(m.transitdate) : null, transitDate: lagos(m.transitdate), totalCases: int(m.cases) ?? 0, totalQuantity: tq, totalAmount: ta,
          receivedMode: mitMode(m),
          remarks: [s(m.remarks), s(m.cancelremark), canceller && `Cancelled by ${canceller}`, mitCourier(m)].filter(Boolean).join(". ") || null, createdById: madeBy(src, m.userid, "MITs (history)"), createdAt: lagosTs(m.created) ?? lagos(m.transitdate) });
      }
      for (const c of chunk(mitRows, 1000)) await prisma.materialInTransit.createMany({ data: c as any });
      for (const c of chunk(mitLineRows, 2000)) await prisma.materialInTransitLine.createMany({ data: c as any });

      // Bin moves made on the old handheld while checking an MIT (2011–2019; user 2026-12-17: "Add to bin history").
      // Legacy never wrote them to PartBinHistory, so they join it here as MIT_RECEIPT, dated when the handheld result
      // was uploaded (else picked), by the login that uploaded it. The same part moved twice on one MIT counts once.
      // A handheld with a wrong clock dated 105 moves (11 MITs) before their MIT: then the pick date, else the MIT's date.
      const binSeen = new Set<string>(), binRows: Prisma.PartBinHistoryCreateManyInput[] = [];
      let binNoPart = 0, binNoMit = 0, binRedated = 0;
      const mitDate = new Map(readF("p_mits").map((m) => [mitKey(m), lagos(m.transitdate)]));
      for (const l of readF("p_mit_lines")) {
        const nb = s(l.newbin), ob = s(l.oldbin);
        if (l.status === "C" || !nb || nb === ob || !(l.binup || l.binpick)) continue;
        const key = `${mitKey(l)}|${pk(l.part, l.partflag)}|${ob}|${nb}`;
        if (binSeen.has(key)) continue;
        binSeen.add(key);
        const pid = partId.get(pk(l.part, l.partflag)), mitId = mitByLegacy.get(`${src.db}|${mitKey(l)}`);
        const branchId = branchOf(src, l.store) ?? homeId(src);
        if (!pid) { binNoPart++; continue; }
        if (!mitId) binNoMit++;
        const from = mitDate.get(mitKey(l)), dated = [lagosTs(l.binup), lagosTs(l.binpick)].find((d) => d && (!from || d >= from));
        if (!dated) binRedated++;
        binRows.push({ partId: pid, branchId: branchId as string, oldBin: ob, newBin: nb, changedAt: dated ?? from ?? lagosTs(l.binup ?? l.binpick)!, source: "MIT_RECEIPT",
          mitId: mitId ?? null, changedById: madeBy(src, l.uploadby, "Part bin history (MIT receipt)") });
      }
      for (const c of chunk(binRows, 5000)) await prisma.partBinHistory.createMany({ data: c });
      if (binRows.length || binNoPart) counts.push(["Part bin history: MIT receipt moves", src.db, binRows.length + binNoPart, binRows.length, `bins moved on the old handheld while checking an MIT, not in legacy PartBinHistory; ${binRedated} dated by their MIT (the handheld's clock was before it); ${binNoPart} with a part not in our part master left out${binNoMit ? `, ${binNoMit} whose MIT is not loaded kept without the MIT link` : ""}`]);

      // MRNs and their lines.
      const mrnLinesBy = groupBy(readF("p_mrn_lines"), (l) => `${l.store}|${l.mrn}`);
      // A cancelled MRN's MIT (table 25 review, 2026-12-22): legacy releases the MIT link on cancel (MRNNo is cleared for
      // the new MRN), but the MIT with the same vendor invoice at the store is the one it was raised against (CPD 3 of 4:
      // 2019000144 → MIT 2019000098, 2021000115 / 116 → MIT 2021000073). Loaded as cancelledMitId, as the app keeps it.
      const mitByInvoice = new Map<string, string>();
      for (const m of readF("p_mits")) { const inv = s(m.invoice)?.toUpperCase(); if (inv && !mitByInvoice.has(`${m.store}|${inv}`)) mitByInvoice.set(`${m.store}|${inv}`, mitKey(m)); }
      // Legacy S/E approval of an MIT's receipt (SEApprovedBy = employee code, APPROVALDATETIME; CPD 21 MITs, 2011–2012;
      // user 2026-12-22: copy legacy's approvals as they are). It goes on the MIT's first live MRN, approved by that
      // employee's account (else the code in the remark). Receipts legacy never approved get no status (not queued).
      const mitApproval = new Map(readF("p_mits").filter((m) => s(m.seby)).map((m) => [mitKey(m), { code: s(m.seby)!, at: lagosTs(m.seat) }]));
      const mrnIds = new Map<string, { id: string; vendorId: string; branchId: string; lines: Map<string, { id: string; partId: string; received: number; cost: number }> }>();
      const mrnRows: R[] = [], lineRows: R[] = [], mrnByCode = new Map<string, string>();
      for (const m of readF("p_mrn")) {
        const no = String(m.mrn), key = `${m.store}|${no}`, vName = vendorName.get(m.vendor) ?? s(m.vendor);
        // Cancelled in legacy (status C): loaded cancelled as a vendor MRN with its lines, no stock movement (the
        // migrated book stock already reflects it) and not linked to an MIT. Legacy keeps no cancel date or reason.
        const cancelled = m.status === "C";
        if (cancelled) { st.mrnCancelled++; add("Purchases history — cancelled MRNs (loaded cancelled)", `| ${src.db} | ${m.store} | ${no} | ${m.mrndate} | ${vName ?? ""} | ${money(m.total ?? 0)} |`); }
        const mit = cancelled ? undefined : mitOfMrn.get(no), mitRec = mit ? mitIds.get(mit) : undefined;
        const cancelledMitId = cancelled && s(m.invoice) ? mitByLegacy.get(`${src.db}|${mitByInvoice.get(`${m.store}|${s(m.invoice)!.toUpperCase()}`)}`) ?? null : null;
        const mobis = !!mitRec || !!cancelledMitId;
        let vendorId = vendorIds.get(m.vendor) ?? null;
        // A vendor code that is not a vendor in legacy (KP 3 MRNs, 2005–2018: 2 name none, 1 a customer code): loaded as
        // legacy has it, under the name legacy has for the code (table 25 review, 2026-12-22). A vendor MRN must link a
        // party (MaterialReceiptNote_source_check), so each such code gets one stand-in, made as the deleted-customer
        // placeholders are (section 15): hidden from lists, pickers and search, and never offered as a vendor (user, 2026-12-23).
        if (!mobis && !vendorId) {
          st.mrnNoVendor++;
          vendorId = await standInVendor(src, s(m.vendor), vName ?? s(m.othername));
          add("Purchases history — MRNs whose vendor is not a legacy vendor (linked to a hidden stand-in)", `| ${src.db} | ${m.store} | ${no} | ${m.mrndate} | ${m.vendor ?? ""} | ${s(m.othername) ?? ""} | ${money(m.total ?? 0)} |`);
        }
        if (mobis && !cancelled && firstMrnOf.get(mit!) !== no) st.laterMrn++;
        if (cancelledMitId) st.cancelMit++;
        // Entered at TRANTIME (every MRN; on the MRN date on all but 6), as the STNs (stnTimes).
        const id = randomUUID(), branchId = branchOf(src, m.store) ?? homeId(src), { at, created } = stnTimes({ entered: m.entered, billdate: m.mrndate }, "12:00");
        mrnByCode.set(`${clean(m.store).toUpperCase()},${no}`, id);
        const lines = new Map<string, { id: string; partId: string; received: number; cost: number }>();
        let tr = 0, td = 0, ts = 0, tv = 0;
        for (const l of mrnLinesBy.get(key) ?? []) {
          const pid = partId.get(pk(l.part, l.partflag));
          if (!pid) { st.lineNoPart++; continue; }
          const rec = (l.qtyreceived ?? 0) - (l.qtyrejected ?? 0);
          if (![l.qtyreceived, l.qtyrejected, l.qtyinvoiced].every((x) => Number.isInteger(x ?? 0))) st.fractions++;
          const r = Math.max(0, rq(rec)), dmg = Math.max(0, rq(l.qtyrejected ?? 0)), short = Math.max(0, rq((l.qtyinvoiced ?? 0) - (l.qtyreceived ?? 0)));
          if (r + dmg + short <= 0) { st.lineEmpty++; continue; }
          const amount = Math.round((rec * (l.rate ?? 0) - (l.discount ?? 0)) * 100) / 100;
          if (!cancelled) move(branchId, pid, "RECEIVED", r, id, at, `Legacy MRN ${m.store} ${no}`, loginId(src, m.userid));
          // Prices as the app keeps them (table 26 review): unitPrice in the invoice currency (the MIT line's rate; legacy's MRN
          // rate is already in naira = MIT rate x conversion on 73,775 CPD lines, so else rate / conversion), unitCost the naira
          // landed cost (ActRate: rate with the line's tax, handling and discount). amount stays legacy's naira value.
          const conv = m.conversion || 1, cost = l.actrate || l.rate || 0;
          const priceOf = (mitPrice?: number) => (mitPrice || (conv !== 1 ? Math.round(((l.rate ?? 0) / conv) * 10000) / 10000 : l.rate ?? 0));
          // Line charges with no field of their own, with plain labels.
          const remarks = details(l.discper && `Discount ${l.discper}%`, naira("Cash discount", l.cashdisc), naira("Handling", l.handling));
          // Split over the MIT lines it took when their quantities add up to the MRN line's (all but 3); else one line on the
          // part's first MIT line, as before. Amount, tax and the units returned go to the parts in proportion / in order.
          const sp = mitRec ? mitSplit.get(`${mit}|${no}|${pk(l.part, l.partflag)}`) : undefined;
          const split = !!sp && sp.length > 1 && Math.abs(sp.reduce((a, x) => a + x.r, 0) - r) < 0.01 && Math.abs(sp.reduce((a, x) => a + x.dmg, 0) - dmg) < 0.01;
          if (sp && sp.length > 1) { if (split) { st.splitLines++; st.splitParts += sp.length; } else st.splitMismatch++; }
          // An MIT line that names the MRN but took nothing (0 received, damaged and short) gets no MRN line: the receipt line
          // needs a quantity (MaterialReceiptLine_quantities_check) and the other pieces still add up to the MRN line.
          const pieces = split ? sp!.filter((x) => x.r + x.dmg + x.short > 0) : [];
          if (split) st.splitParts -= sp!.length - pieces.length;
          const parts = pieces.length ? pieces : [{ id: mitRec ? mitRec.lines.get(pk(l.part, l.partflag)) ?? null : null, r, dmg, short, price: sp?.[0]?.price ?? 0 }];
          let retLeft = Math.min(r, Math.max(0, rq(l.qtyreturned ?? 0))), firstId = "";
          parts.forEach((x, i) => {
            const lid = randomUUID(), share = r > 0 ? x.r / r : i === 0 ? 1 : 0, ret = Math.min(retLeft, x.r);
            retLeft -= ret;
            if (!firstId) firstId = lid;
            lineRows.push({ id: lid, mrnId: id, mitLineId: x.id, partId: pid, receivedQuantity: x.r, damagedQuantity: x.dmg, shortQuantity: x.short,
              unitPrice: priceOf(mitRec ? x.price : undefined), unitCost: cost, amount: Math.round(amount * share * 100) / 100, vatPercent: l.taxper ?? 0,
              taxAmount: Math.round((l.tax ?? 0) * share * 100) / 100, returnedQuantity: ret, remarks: i === 0 ? remarks : null });
          });
          // MRN returns name the part: they take the MRN's first line of it.
          if (!lines.has(pk(l.part, l.partflag))) lines.set(pk(l.part, l.partflag), { id: firstId, partId: pid, received: r, cost });
          tr += r; td += dmg; ts += short; tv += amount;
        }
        if (!cancelled) { st.mrns++; if (mobis) st.mobis++; st.mrnLines += lines.size; st.mrnValue += m.total ?? 0; }
        const appr = mitRec && firstMrnOf.get(mit!) === no ? mitApproval.get(mit!) : undefined;
        const apprBy = appr ? staffUser.get(`${src.db}|${appr.code.toUpperCase()}`) ?? null : null;
        if (appr) st.approved++;
        else if (mitRec && (td > 0 || ts > 0)) { st.notApproved++; add("Purchases history — Mobis receipts with damaged or short units that legacy never approved (no approval status)", `| ${src.db} | ${m.store} | ${no} | ${m.mrndate} | MIT ${mit!.split("|")[0]} | ${qty(td)} | ${qty(ts)} |`); }
        if (!cancelled) mrnIds.set(key, { id, vendorId: (vendorId ?? "") as string, branchId: branchId as string, lines });
        mrnRows.push({ id, mrnNumber: number("MRN", src, no, true), source: mobis ? "MOBIS" : "VENDOR", mitId: mitRec ? mitRec.id : null, cancelledMitId, receivingBranchId: branchId,
          vendor: vName ?? s(m.othername) ?? "Not recorded in legacy", vendorId, invoiceNumber: s(m.invoice), invoiceDate: m.invoicedate ? lagos(m.invoicedate) : null,
          taxForm: s(m.formtype), conversionRate: m.conversion || 1, receiptDate: at, totalReceived: tr, totalDamaged: td, totalShort: ts, totalValue: Math.round(tv * 100) / 100,
          taxAmount: m.tax ?? 0, roundOff: m.roundoff ?? 0, netAmount: m.total ?? 0, createdAt: created, receivedById: madeBy(src, m.userid, "MRNs"),
          // Legacy keeps no cancel reason or date for a status-C MRN; the schema requires a reason.
          ...(cancelled && { cancelledAt: at, cancelReason: "Not recorded in legacy" }),
          ...(appr && { discrepancyStatus: "APPROVED", discrepancyApprovedById: apprBy, discrepancyApprovedAt: appr.at ?? at, discrepancyRemark: apprBy ? null : `Approved by ${appr.code}` }),
          // Header charges our MRN has no field for (2004–2017; the net amount is after them) and a cash purchase (invoice
          // type C), with plain labels (table 25 review, 2026-12-22).
          remarks: details(s(m.ppl) && `PPL ref ${s(m.ppl)}`, s(m.po) && `PO ${s(m.po)}`, s(m.jobno) && `Job ${s(m.jobno)}`,
            String(m.invtype ?? "").trim().toUpperCase() === "C" && "Cash purchase", naira("Discount", m.discount), naira("Cash discount", m.cashdisc), naira("Handling", m.handling)) });
      }
      for (const c of chunk(mrnRows, 1000)) await prisma.materialReceiptNote.createMany({ data: c as any });
      for (const c of chunk(lineRows, 2000)) await prisma.materialReceiptLine.createMany({ data: c as any });

      // Edit log (table 27 review, 2026-12-22): legacy's MRN corrections from its activity log (activityEdits), and for
      // each MRN cancelled in legacy the "status Posted -> Cancelled" row the app writes when it cancels (receiptCancel).
      const editRows: R[] = [];
      const ed = { corrected: 0, rows: 0, noMrn: 0, unreadable: 0, cancelled: 0 };
      if (existsSync(join(dir, "p_mrn_activity.json"))) {
        const act = activityEdits(readF("p_mrn_activity"), {
          head: "MrnHead", line: "MrnDetail", rate: "rate", qty: (v) => (Number(v.qtyreceived) || 0) - (Number(v.qtyrejected) || 0),
          headFields: { vendorinvoice: "invoice", formtype: "tax form", conversionfactor: "conversion rate" },
        });
        ed.unreadable = act.unreadable;
        for (const [code, edits] of act.edits) {
          const mrnId = mrnByCode.get(code);
          if (!mrnId) { ed.noMrn++; continue; }
          ed.corrected++;
          for (const e of edits) {
            editRows.push({ mrnId, field: e.field, partNumber: e.partNumber, oldValue: e.oldValue, newValue: e.newValue, reason: "Not recorded in legacy",
              editedById: madeBy(src, e.login, "MRN corrections"), createdAt: e.at });
            ed.rows++;
          }
          add("Purchases history — MRN corrections from the legacy activity log (loaded to the edit log)", `| ${src.db} | ${code} | ${edits.length} | ${[...new Set(edits.map((e) => e.login ?? ""))].join(", ")} | ${edits[0].at.toISOString().slice(0, 10)} |`);
        }
      }
      for (const m of mrnRows.filter((x) => x.cancelledAt)) {
        editRows.push({ mrnId: m.id, field: "status", oldValue: "Posted", newValue: "Cancelled", reason: m.cancelReason, editedById: null, createdAt: m.cancelledAt });
        ed.cancelled++;
      }
      for (const c of chunk(editRows, 2000)) await prisma.materialReceiptNoteEdit.createMany({ data: c as any });
      counts.push(["Purchases history: MRN edit log", src.db, "", editRows.length, `${ed.rows} correction rows on ${ed.corrected} MRNs from legacy's activity log (only the months legacy still keeps; reason "Not recorded in legacy"; listed)${ed.noMrn ? `, ${ed.noMrn} corrected MRNs not loaded` : ""}${ed.unreadable ? `, ${ed.unreadable} log rows unreadable (a comma in a value)` : ""}; ${ed.cancelled} "status Posted -> Cancelled" rows for MRNs cancelled in legacy`]);

      // MRN returns to the vendor. Table 28 review (2026-12-23): entry time from TRANTIME (stnTimes, as MRNs); a line is
      // valued at legacy's rate (its total = qty x rate + tax + round-off on every return) with the landed ActRate kept as
      // unitCost, as MRN lines (table 26); fullReturn as the app sets it: the return takes back all that was still
      // returnable on every line of the MRN (returns taken in date order).
      const retLinesBy = groupBy(readF("p_ret_lines"), (l) => `${l.store}|${l.ret}`);
      const returnedSoFar = new Map<string, number>();
      const retByPart = new Map<string, { lineId: string; q: number; store: any; mrnNo: any }>(), retPartNo = new Map<string, string>();
      const retRows = readF("p_ret").sort((a, b) => `${a.retdate}|${a.entered ?? ""}|${a.ret}`.localeCompare(`${b.retdate}|${b.entered ?? ""}|${b.ret}`));
      for (const r of retRows) {
        const mrn = mrnIds.get(`${r.store}|${r.mrn}`), vendorId = vendorIds.get(r.vendor) ?? mrn?.vendorId;
        if (!mrn || !vendorId) { st.retNoMrn++; add("Purchases history — MRN returns not loaded (MRN or vendor not loaded)", `| ${src.db} | ${r.store} | ${r.ret} | ${r.retdate} | MRN ${r.mrn} | ${money(r.total ?? 0)} |`); continue; }
        const lines: R[] = [];
        for (const l of retLinesBy.get(`${r.store}|${r.ret}`) ?? []) {
          const ml = mrn.lines.get(pk(l.part, l.partflag)), q = rq(l.qty ?? 0);
          if (!ml || q <= 0) { st.retLineSkip++; continue; }
          // Unit cost: legacy's landed rate, else its rate, else (KP 4 lines of 2004 with neither; valued at 0, as legacy)
          // the MRN line's cost (table 29 review, 2026-12-23).
          const cost = l.actrate || l.rate || ml.cost || 0;
          retPartNo.set(ml.partId, String(l.part));
          lines.push({ mrnLineId: ml.id, partId: ml.partId, quantity: q, unitCost: cost, amount: Math.round(q * (l.rate || l.actrate || 0) * 100) / 100, vatPercent: l.taxper ?? 0, taxAmount: l.tax ?? 0 });
        }
        const fullReturn = lines.length > 0 && [...mrn.lines.values()].every((ml) => {
          const q = lines.filter((l) => l.mrnLineId === ml.id).reduce((a, l) => a + l.quantity, 0);
          return rq(q) === rq(Math.max(0, ml.received - (returnedSoFar.get(ml.id) ?? 0)));
        });
        for (const l of lines) returnedSoFar.set(l.mrnLineId, rq((returnedSoFar.get(l.mrnLineId) ?? 0) + l.quantity));
        if (fullReturn) st.retFull++;
        const { at, created } = stnTimes({ entered: r.entered, billdate: r.retdate }, "12:00"), vrId = randomUUID();
        for (const l of lines) move(mrn.branchId, l.partId, "VENDOR_RETURN", -l.quantity, vrId, at, `Legacy MRN return ${r.store} ${r.ret}`, loginId(src, r.userid));
        await prisma.vendorReturn.create({ data: {
          id: vrId, returnNumber: number("MRN return", src, String(r.ret), true), mrnId: mrn.id, branchId: mrn.branchId, vendorId, returnDate: at, taxForm: s(r.formtype), fullReturn,
          remarks: null,
          totalQuantity: lines.reduce((a, l) => a + l.quantity, 0), totalValue: Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100, taxAmount: r.tax ?? 0,
          roundOff: r.roundoff ?? 0, netAmount: r.total ?? 0, createdById: madeBy(src, r.userid, "MRN returns"), createdAt: created, lines: { create: lines },
        } as any });
        st.rets++; st.retLines += lines.length; st.retValue += r.total ?? 0;
        for (const l of lines) retByPart.set(`${mrn.id}|${l.partId}`, { lineId: retByPart.get(`${mrn.id}|${l.partId}`)?.lineId ?? l.mrnLineId,
          q: rq((retByPart.get(`${mrn.id}|${l.partId}`)?.q ?? 0) + l.quantity), store: r.store, mrnNo: r.mrn });
      }
      // Legacy sometimes posted a return without raising the MRN line's QtyReturned (KP 24 lines, 2004-2024; table 28
      // recount 2026-12-23). User: raise the MRN line's returned quantity to the returns loaded, so the receipt agrees
      // with its returns and the app cannot return the same units twice. Listed.
      const loadedRet = new Map<string, number>();
      for (const l of lineRows) loadedRet.set(`${l.mrnId}|${l.partId}`, (loadedRet.get(`${l.mrnId}|${l.partId}`) ?? 0) + (l.returnedQuantity ?? 0));
      for (const [k, x] of retByPart) {
        const diff = rq(x.q - (loadedRet.get(k) ?? 0));
        if (diff <= 0) continue;
        await prisma.materialReceiptLine.update({ where: { id: x.lineId }, data: { returnedQuantity: { increment: diff } } });
        st.retRaised++;
        add("Purchases history — MRN lines whose returned quantity legacy never raised for a return (raised to the returns loaded)", `| ${src.db} | ${x.store} | MRN ${x.mrnNo} | ${retPartNo.get(k.split("|")[1]) ?? ""} | ${qty(loadedRet.get(k) ?? 0)} | ${qty(x.q)} |`);
      }
      // Legacy purchase orders to vendors (orderhead / orderdetail; table 30 review 2026-12-23). User: load each PO line as
      // an Approved purchase request, so the manager's Pending queue is not flooded: legacy's POs were orders already
      // placed. Our request has no vendor, order number or rate, so the notes carry them. Legacy never closed a PO line
      // on receipt (only 1 MRN names a PO), so its outstanding quantity is shown as legacy's. Lines whose PO header is
      // missing (KP 20, 2003) are dated 1 January of the year in their order number, labelled.
      const po = { lines: 0, noPart: 0, noHead: 0, noUser: 0 };
      if (existsSync(join(dir, "p_po_lines.json"))) {
        const poHead = new Map(readF("p_po").map((h) => [`${h.store}|${h.po}`, h]));
        const prRows: R[] = [];
        for (const l of readF("p_po_lines")) {
          const h = poHead.get(`${l.store}|${l.po}`), pid = partId.get(pk(l.part, l.partflag));
          if (!pid) { po.noPart++; add("Purchase requests — legacy PO lines not loaded (part not in our part master)", `| ${src.db} | ${l.store} | ${l.po} | ${l.part} | ${qty(l.qty ?? 0)} |`); continue; }
          const yr = /^(\d{4})/.exec(String(l.po))?.[1];
          const at = h?.orderdate ? lagos(h.orderdate, "12:00") : yr ? lagos(`${yr}-01-01`, "12:00") : null;
          const by = madeBy(src, h?.userid ?? l.userid, "Purchase orders") ?? migrationUser;
          if (!at || !by) { po.noUser++; continue; }
          if (!h) po.noHead++;
          const vendor = h ? vendorName.get(h.vendor) ?? s(h.vendor) : null;
          prRows.push({ sparePartId: pid, requestedById: by, quantity: rq(l.qty ?? 0), status: "Approved", requestDate: at, createdAt: at,
            approvalNotes: details(`Legacy purchase order ${l.po} (store ${l.store}${vendor ? `, to ${vendor}` : ""})`,
              h && String(h.ordertype ?? "").trim().toUpperCase() === "V" && "VOR order",
              l.rate ? `rate ₦${l.rate}` : null, `${qty(l.outstanding ?? 0)} still outstanding in legacy`,
              h && String(h.status ?? "").trim().toUpperCase() !== "A" && `legacy order status ${s(h.status)}`,
              h && s(h.destn) && `consignee ${s(h.destn)}`,
              h && s(h.chassis) && `chassis ${s(h.chassis)}`, h && s(h.model) && `model ${s(h.model)}`, h && s(h.remarks),
              !h && `order header missing in legacy: dated 1 January ${yr} from the order number (generated by the data migration)`) });
          po.lines++;
        }
        for (const c of chunk(prRows, 1000)) await prisma.purchaseRequest.createMany({ data: c as any });
      }
      if (po.lines || po.noPart) counts.push(["Purchases history: purchase requests (legacy POs)", src.db, po.lines + po.noPart + po.noUser, po.lines, `one Approved request per legacy PO line, PO number / vendor / rate / outstanding in the notes; ${po.noHead} lines with no PO header dated from their order number (labelled); ${po.noPart} with a part not in our part master (listed)${po.noUser ? `; ${po.noUser} with no user or date` : ""}`]);
      if (st.mits || st.mitSkipOpen) counts.push(["Purchases history: MITs", src.db, st.mits + st.mitSkipOpen, st.mits, `received or cancelled (${st.mitCancelled} cancelled; ${st.mitPartial} partly received with ${qty(st.pendingQty)} units still to come and ${st.mitNoLiveMrn} whose MRNs were all cancelled, both receivable on a further MRN (listed); ${st.mitShort} received with accepted shortages); ${st.mitLineRows} lines, cancelled MITs' lines included (${st.mitNoPart} with a part not in our part master left out; ${st.overLines} received beyond the invoice by ${qty(st.overQty)} units, capped on the MIT line, listed); ${st.mitSkipOpen} with no MRN yet are section 13's`]);
      counts.push(["Purchases history: MRNs", src.db, st.mrns + st.mrnCancelled, st.mrns + st.mrnCancelled, `₦${money(st.mrnValue)}; ${st.mobis} linked to their MIT as Mobis MRNs (${st.laterMrn} of them a later MRN of the same MIT), the rest vendor MRNs; ${st.mrnLines} lines (${st.lineNoPart} with a part not in our part master and ${st.lineEmpty} with no quantity left out; ${st.fractions} fractional quantities rounded). ${st.mrnCancelled} cancelled in legacy loaded cancelled (no stock movement, listed; ${st.cancelMit} keep the MIT of the same vendor invoice); ${st.mrnNoVendor} whose vendor code is not a legacy vendor linked to a hidden stand-in party (listed). Entry time from TRANTIME. ${st.splitLines} MRN lines split over the ${st.splitParts} MIT lines they took (${st.splitMismatch} whose MIT lines do not add up kept whole on the part's first MIT line). Shortage approval: ${st.approved} approved in legacy (S/E) loaded approved; ${st.notApproved} Mobis receipts with damaged or short units legacy never approved left without a status (listed). Stock movements for the last 24 months only (section 24)`]);
      counts.push(["Purchases history: MRN returns", src.db, st.rets + st.retNoMrn, st.rets, `₦${money(st.retValue)}, ${st.retFull} full returns (everything still returnable on the MRN), ${st.retLines} lines (${st.retLineSkip} left out: part not on the MRN or no quantity); ${st.retNoMrn} whose MRN was not loaded (listed); ${st.retRaised} MRN lines whose returned quantity legacy never raised for a return, raised to the returns loaded (listed). Stock movements for the last 24 months only (section 24)`]);
    }
  }

  // ── 19. Transfers history: every STN (countersale M) the sender recorded, and each SRN (R) the receiver recorded
  // against it, matched across the databases as in section 14 (STN number in the SRN remarks, then same parts and
  // quantities, then same amount). An SRN is a receipt of an STN in our system, so an SRN with no STN found is counted,
  // not loaded. Stock movements: last 24 months (section 24). STNs section 14 loaded as in transit are skipped.
  if (ALL && sources.every((x) => existsSync(join(x.dir, "hist", "t_stn.json")))) {
    const readT = (src: Source, name: string): R[] => readJson(join(src.dir, "hist", `${name}.json`));
    const pkey = (l: R) => `${String(l.part).toUpperCase()}|${l.partflag}`;
    type HSrn = R & { src: Source; to?: string; from?: string; n: number | null; sig: string; lines: R[]; used: boolean };
    const route = new Map<string, HSrn[]>();
    let srnTotal = 0;
    // SRNs cancelled in legacy (cancel Y; KP 34, CPD 12): kept for the end of this section, loaded cancelled (table 25).
    const cancelledSrns: { x: R; src: Source; lines: R[] }[] = [];
    // Loaded SRN by legacy database|store|bill, for the edit log (table 27); "" where a number was used twice at a store.
    const srnByLegacy = new Map<string, string>();
    const srnLoaded = (src: Source, store: any, bill: any, id: string) => {
      const k = `${src.db}|${clean(store).toUpperCase()}|${bill}`;
      srnByLegacy.set(k, srnByLegacy.has(k) ? "" : id);
    };
    // SRN line shortage (table 26 review): legacy's qtyrequired is what was expected, qtyissued what arrived.
    const srnShortOf = (l: R) => Math.max(0, rq((l.qtyreq ?? 0) - (l.qty ?? 0)));
    type Slot = { lid: string; q: number; got: number };
    const spread = (ss: Slot[] | undefined, q: number): { lid: string | null; q: number }[] => {
      if (!ss?.length) return [{ lid: null, q }];
      const out: { lid: string | null; q: number }[] = [];
      let left = q;
      ss.forEach((sl, i) => {
        if (left <= 0) return;
        const take = i === ss.length - 1 ? left : Math.min(left, Math.max(0, rq(sl.q - sl.got)));
        if (take > 0) { sl.got = rq(sl.got + take); out.push({ lid: sl.lid, q: take }); left = rq(left - take); }
      });
      return out.length ? out : [{ lid: ss[0].lid, q }];
    };
    for (const src of sources) {
      const ls = groupBy(readT(src, "t_srn_lines"), (l) => `${clean(l.store)}|${l.bill}|${l.billdate}`);
      for (const r of readT(src, "t_srn")) {
        srnTotal++;
        if (r.cancelled) { cancelledSrns.push({ x: r, src, lines: ls.get(`${clean(r.store)}|${r.bill}|${r.billdate}`) ?? [] }); continue; }
        const lines = ls.get(`${clean(r.store)}|${r.bill}|${r.billdate}`) ?? [];
        const x: HSrn = { ...r, src, to: src.storeKey.get(clean(r.store)), from: src.storeKey.get(clean(r.customer)), n: xlsStnNo(r.xlsfile) ?? stnNo(String(r.remarks ?? "")), sig: signature(lines, "qty"), lines, used: false };
        const k = `${src.db}|${x.to}|${x.from}`;
        (route.get(k) ?? route.set(k, []).get(k)!).push(x);
      }
    }
    for (const xs of route.values()) xs.sort((a, b) => String(a.billdate).localeCompare(String(b.billdate)));
    // Indexes per route: by the STN number the SRN names, by parts and quantities, and by amount (SRNs naming no STN).
    const idx = new Map<string, { byN: Map<number, HSrn[]>; bySig: Map<string, HSrn[]>; byAmt: Map<number, HSrn[]> }>();
    for (const [k, xs] of route) {
      const ix = { byN: new Map<number, HSrn[]>(), bySig: new Map<string, HSrn[]>(), byAmt: new Map<number, HSrn[]>() };
      for (const x of xs) {
        if (x.n) (ix.byN.get(x.n) ?? ix.byN.set(x.n, []).get(x.n)!).push(x);
        if (x.sig) (ix.bySig.get(x.sig) ?? ix.bySig.set(x.sig, []).get(x.sig)!).push(x);
        if (!x.n) { const a = Math.round(x.billamount ?? 0); (ix.byAmt.get(a) ?? ix.byAmt.set(a, []).get(a)!).push(x); }
      }
      idx.set(k, ix);
    }
    const st = { stns: 0, cancelled: 0, received: 0, partial: 0, notChecked: 0, noSrn: 0, inTransit: 0, noRoute: 0, lineNoPart: 0, byNumber: 0, byParts: 0, byAmount: 0, byLater: 0, byLaterSrns: 0,
      srns: 0, srnLines: 0, srnLineNoPart: 0, srnNoStn: 0, retail: 0, vat: 0, cancelBy: 0, srnCancelled: 0, srnCancelBy: 0, srnCancelNoRoute: 0, srnApproved: 0, srnSplit: 0, srnShort: 0, srnShortOnly: 0 };
    // An SRN's header as legacy has it (table 25 review, 2026-12-22): entered at TRANTIME (every SRN; on the SRN date on
    // all but 89, which keep 14:00), its tax form, round-off and header tax (csfatax), and the transport mode and GR
    // number our receipt has no field for, in the remarks with plain labels after legacy's own.
    // Legacy S/E approval of a branch receipt (old BIT screen; KP 47 in 2011, each naming its SRN; user 2026-12-22: copy
    // legacy's approvals as they are): the SRN loads approved by that employee's account (else the code in the remark).
    const srnApproval = new Map<string, { code: string; at: Date | null; used: boolean }>();
    for (const src of sources) if (existsSync(join(src.dir, "hist", "t_srn_approvals.json")))
      for (const a of readT(src, "t_srn_approvals")) if (s(a.srn)) srnApproval.set(`${src.db}|${clean(a.store)}|${s(a.srn)}`, { code: s(a.seby)!, at: lagosTs(a.seat), used: false });
    const srnHead = (x: R, src: Source) => {
      const { at, created } = stnTimes(x, "14:00"), mode = stnTransport(x.transport), gr = s(x.grno) && s(x.grno) !== "." ? s(x.grno) : null;
      const appr = srnApproval.get(`${src.db}|${clean(x.store)}|${x.bill}`), apprBy = appr ? staffUser.get(`${src.db}|${appr.code.toUpperCase()}`) ?? null : null;
      if (appr && !appr.used) { appr.used = true; st.srnApproved++; }
      return { at, fields: { receiptDate: at, createdAt: created, taxForm: s(x.taxform), roundOff: x.roundoff ?? 0, taxAmount: x.tax ?? 0,
        remarks: details(s(x.remarks), mode && `Transport ${mode.toLowerCase().replace("_", " ")}`, gr && `GR No ${gr}`),
        ...(appr && { discrepancyStatus: "APPROVED", discrepancyApprovedById: apprBy, discrepancyApprovedAt: appr.at ?? at, discrepancyRemark: apprBy ? null : `Approved by ${appr.code}` }) } };
    };
    const perDb = new Map<string, { stns: number; value: number }>();
    const near = (x: R, t: R, d: number) => { const g = days(x.billdate, t.billdate); return g >= -1 && g <= d; };
    // Matching runs first, over every STN, so the last pass can look at every STN left without a receipt.
    // Passes 1–3 per STN in date order: the STN number the SRN names, then the same parts and quantities, then the
    // same amount. Pass 4 (leftovers): the sender sometimes delivered first and raised one STN later for a run of
    // deliveries (CPD → KP: STN 2018000638 covers 98 SRNs), so an SRN up to 120 days BEFORE the STN (or 90 after)
    // whose parts and quantities the STN's still-unreceived quantities cover is a receipt of it; several may be.
    const stnLinesOf = new Map(sources.map((src) => [src.db, groupBy(readT(src, "t_stn_lines"), (l) => `${clean(l.store)}|${l.bill}|${l.billdate}`)]));
    const assigned = new Map<string, HSrn[]>();
    const leftovers: { key: string; t: R; route: string; lines: R[] }[] = [];
    for (const src of sources) {
      const ls = stnLinesOf.get(src.db)!;
      for (const t of readT(src, "t_stn").sort((a, b) => String(a.billdate).localeCompare(String(b.billdate)))) {
        const key = `${src.db}|${clean(t.store)}|${t.bill}|${t.billdate}`; // with the date: a few numbers were used twice
        if (inTransitStns.has(`${src.db}|${clean(t.store)}|${t.bill}`) || t.cancelled) continue;
        const from = src.storeKey.get(clean(t.store)), to = src.storeKey.get(clean(t.customer));
        const receiver = to ? owned.get(to) : undefined;
        if (!from || !to || !receiver) continue;
        const lines = ls.get(`${clean(t.store)}|${t.bill}|${t.billdate}`) ?? [];
        const ix = idx.get(`${receiver.db}|${to}|${from}`);
        const n = Number(String(t.bill).slice(-6)), sig = signature(lines, "qty"), amt = Math.round(t.billamount ?? 0);
        const free = (xs?: HSrn[]) => (xs ?? []).filter((x) => !x.used);
        let rs = free(ix?.byN.get(n)).filter((x) => near(x, t, 90));
        if (rs.length) st.byNumber++;
        else if (sig && (rs = free(ix?.bySig.get(sig)).filter((x) => near(x, t, 30)).slice(0, 1)).length) st.byParts++;
        else if ((rs = [amt - 1, amt, amt + 1].flatMap((a) => free(ix?.byAmt.get(a))).filter((x) => near(x, t, 30) && Math.abs((x.billamount ?? 0) - (t.billamount ?? 0)) < 1).slice(0, 1)).length) st.byAmount++;
        rs.forEach((x) => (x.used = true));
        assigned.set(key, rs);
        if (!rs.length) leftovers.push({ key, t, route: `${receiver.db}|${to}|${from}`, lines });
      }
    }
    for (const o of leftovers) {
      const left = new Map<string, number>();
      for (const l of o.lines) left.set(pkey(l), (left.get(pkey(l)) ?? 0) + (l.qty ?? 0));
      const cands = (route.get(o.route) ?? [])
        .filter((x) => !x.used && x.lines.length && (() => { const g = days(x.billdate, o.t.billdate); return g >= -120 && g <= 90; })())
        .sort((a, b) => Math.abs(days(a.billdate, o.t.billdate)) - Math.abs(days(b.billdate, o.t.billdate)));
      const rs: HSrn[] = [];
      for (const x of cands) {
        const need = new Map<string, number>();
        for (const l of x.lines) need.set(pkey(l), (need.get(pkey(l)) ?? 0) + (l.qty ?? 0));
        if (![...need].every(([k, q]) => (left.get(k) ?? 0) >= q - 1e-9)) continue;
        for (const [k, q] of need) left.set(k, (left.get(k) ?? 0) - q);
        x.used = true; rs.push(x);
      }
      if (rs.length) { st.byLater++; st.byLaterSrns += rs.length; assigned.set(o.key, rs.sort((a, b) => String(a.billdate).localeCompare(String(b.billdate)))); }
    }
    for (const src of sources) {
      const ls = stnLinesOf.get(src.db)!;
      const stns = readT(src, "t_stn").sort((a, b) => String(a.billdate).localeCompare(String(b.billdate)));
      const stnRows: R[] = [], stnLines: R[] = [], srnRows: R[] = [], srnLineRows: R[] = [];
      const d = perDb.get(src.db) ?? perDb.set(src.db, { stns: 0, value: 0 }).get(src.db)!;
      for (const t of stns) {
        if (inTransitStns.has(`${src.db}|${clean(t.store)}|${t.bill}`)) { st.inTransit++; continue; }
        const from = src.storeKey.get(clean(t.store)), to = src.storeKey.get(clean(t.customer));
        if (!from || !to) { st.noRoute++; continue; }
        const lines = ls.get(`${clean(t.store)}|${t.bill}|${t.billdate}`) ?? [];
        // Receipts: only where the receiving branch's database is loaded.
        const receiver = owned.get(to);
        const rs: HSrn[] = !t.cancelled && receiver ? assigned.get(`${src.db}|${clean(t.store)}|${t.bill}|${t.billdate}`) ?? [] : [];
        // Table 26 review (2026-12-22): a part can sit on more than one line of one STN (CPD: 4,660 parts on 10,490 lines
        // of 1,650 STNs). Each SRN line is spread over the STN's lines of its part, in line order, up to what each line
        // sent (any excess on the last one): each portion links its own STN line, and an STN line's received quantity is
        // what was spread onto it (the per-part total used to be counted on every line of the part).
        const slots = new Map<string, Slot[]>(), slotOf = new Map<R, Slot>();
        for (const l of lines) {
          const q = rq(l.qty ?? 0);
          if (!partId.get(pkey(l)) || q <= 0) continue;
          const sl: Slot = { lid: randomUUID(), q, got: 0 };
          slotOf.set(l, sl);
          (slots.get(pkey(l)) ?? slots.set(pkey(l), []).get(pkey(l))!).push(sl);
        }
        const portions = new Map<R, { lid: string | null; q: number }[]>();
        for (const x of rs) for (const l of x.lines) portions.set(l, spread(slots.get(pkey(l)), rq(l.qty ?? 0)));
        // Short on the STN line = only what legacy's SRNs declared short (on the line's last portion, as the SRN lines
        // carry it). The rest of a shortfall stays outstanding and can still be received, as legacy allowed a further
        // SRN on an STN (user 2026-12-23: 690 STNs were partly received with nothing left to receive).
        const declaredShort = new Map<string, number>();
        for (const x of rs) for (const l of x.lines) {
          const lid = portions.get(l)?.at(-1)?.lid ?? slots.get(pkey(l))?.at(-1)?.lid;
          if (lid) declaredShort.set(lid, (declaredShort.get(lid) ?? 0) + srnShortOf(l));
        }
        const id = randomUUID(), { at, created } = stnTimes(t, "10:00");
        // Billed rate and VAT as legacy has them (stnRetail, stnVat): over every legacy line, as the bill amount was.
        const retail = stnRetail(t, lines, "qty"), rateOf = (l: R) => stnDisc(l, retail ? l.retailrate : l.dealerrate);
        const vat = stnVat(t, lines.reduce((a, l) => a + (l.qty ?? 0) * rateOf(l), 0));
        if (retail) st.retail++;
        if (vat) st.vat++;
        stnByLegacy.set(`${src.db}|${clean(t.store)}|${t.bill}`, id);
        stnAnyByLegacy.set(`${src.db}|${clean(t.store)}|${t.bill}`, id);
        stnDateByLegacy.set(`${src.db}|${clean(t.store)}|${t.bill}`, at);
        const lineIdBy = new Map<string, string>(), exactBy = new Map<string, string>();
        let tq = 0, tv = 0, tt = 0, short = false;
        for (const l of lines) {
          const pid = partId.get(pkey(l));
          const q = rq(l.qty ?? 0);
          if (!pid || q <= 0) { st.lineNoPart += pid ? 0 : 1; continue; }
          const rec = rs.length ? Math.min(q, slotOf.get(l)!.got) : 0;
          const shortQty = rs.length ? rq(Math.min(q - rec, declaredShort.get(slotOf.get(l)!.lid) ?? 0)) : 0;
          if (rs.length && rec + shortQty < q) short = true; // something still to receive
          const lid = slotOf.get(l)!.lid, rate = rateOf(l), amount = Math.round(q * rate * 100) / 100, tax = Math.round(amount * vat) / 100;
          if (!lineIdBy.has(pkey(l))) lineIdBy.set(pkey(l), lid);
          const xk = stnLineKey(l.part, l.partflag, l.orderno, l.partordered, l.flagordered);
          if (!exactBy.has(xk)) exactBy.set(xk, lid);
          if (!t.cancelled) move(gb.get(from)!.id!, pid, "TRANSFER_OUT", -q, id, at, `Legacy STN ${clean(t.store)} ${t.bill}`, loginId(src, t.userid));
          const asked = s(l.partordered) ? partId.get(pkey({ part: l.partordered, partflag: l.flagordered ?? l.partflag })) : undefined;
          stnLines.push({ id: lid, stnId: id, requestedPartId: asked ?? pid, partId: pid, isAlternate: !!asked && asked !== pid, quantity: q, unitRate: rate, amount, vatPercent: vat || (l.taxper ?? 0),
            taxAmount: tax, receivedQuantity: rec, shortQuantity: shortQty, createdAt: created });
          const ok = stnOrderKey(src.db, t.store, l);
          if (ok) stnLineOrders.push({ lineId: lid, stnId: id, key: ok });
          tq += q; tv += amount; tt += tax;
        }
        const cancelled = !!t.cancelled;
        const cx = cancelled ? stnCancel(t.cancelremark) : null;
        if (cx?.by) st.cancelBy++;
        const status = cancelled ? "CANCELLED" : rs.length ? (short ? "PARTIALLY_RECEIVED" : "RECEIVED") : "RECEIVED";
        stnInfo.set(id, { status, branchId: gb.get(from)!.id!, at, lines: lineIdBy, exact: exactBy });
        st.stns++; d.stns++; d.value += cancelled ? 0 : t.billamount ?? 0;
        if (cancelled) st.cancelled++; else if (rs.length) { if (short) st.partial++; else st.received++; } else if (receiver) {
          // Older than the in-transit check (section 14: the year to the cutover) and no SRN found: taken as received.
          // Legacy keeps no receipt status, so nothing open is closed (user 2026-12-21: keep, and list them).
          st.noSrn++;
          add("Transfers history — STNs with no SRN found (loaded as received)", `| ${src.db} | ${gb.get(from)!.name} → ${gb.get(to)!.name} | ${src.label}-${t.bill} | ${t.billdate} | ${money(t.billamount ?? 0)} | ${lines.length} | ${s(t.remarks) ?? ""} |`);
        } else st.notChecked++;
        stnRows.push({ id, stnNumber: number("STN", src, `${src.label}-${t.bill}`, true), sourceBranchId: gb.get(from)!.id!, destinationBranchId: gb.get(to)!.id!, status,
          documentDate: at, dispatchedAt: at, stockDeducted: true, taxForm: s(t.taxform), transportMode: stnTransport(t.transport), totalQuantity: tq, totalValue: Math.round(tv * 100) / 100,
          taxAmount: Math.round(tt * 100) / 100, legacyGatePassNumber: s(t.gatepass),
          cancelledAt: cx ? cx.at ?? at : null, cancellationReason: cx ? cx.reason : null, cancelledById: cx?.by ? madeBy(src, cx.by, "STN cancellations") : null,
          ...((by) => ({ createdById: by, dispatchedById: by }))(madeBy(src, t.userid, "STNs (history)")),
          remarks: [stnRemarks(t), retail && "Valued at the retail rate (legacy rate type R)"].filter(Boolean).join(". ") || null, createdAt: created });
        // The SRNs: our transfer receipts, against this STN.
        for (const x of rs) {
          const rid = randomUUID(), h = srnHead(x, x.src), rat = h.at;
          let srnQty = 0, srnVal = 0, srnShort = 0;
          for (const l of x.lines) {
            const pid = partId.get(pkey(l)), q = rq(l.qty ?? 0), sh = srnShortOf(l);
            if (!pid || q < 0 || (q === 0 && sh <= 0)) { st.srnLineNoPart += pid ? 0 : 1; continue; }
            const ps = portions.get(l) ?? [{ lid: lineIdBy.get(pkey(l)) ?? null, q }];
            ps.forEach((p, i) => {
              const amount = Math.round(p.q * (l.dealerrate ?? 0) * 100) / 100;
              srnLineRows.push({ mrnId: rid, stnLineId: p.lid, partId: pid, receivedQuantity: p.q, shortQuantity: i === ps.length - 1 ? sh : 0, unitPrice: l.dealerrate ?? 0,
                unitCost: l.dealerrate ?? 0, amount, vatPercent: l.taxper ?? 0 });
              srnVal += amount;
            });
            srnQty += q; srnShort += sh; st.srnLines++;
            if (ps.length > 1) st.srnSplit++;
            if (sh > 0) st.srnShort++;
            if (q === 0) { st.srnShortOnly++; continue; }
            move(gb.get(to)!.id!, pid, "TRANSFER_IN", q, rid, rat, `Legacy SRN ${clean(x.store)} ${x.bill}`, loginId(x.src, x.userid));
          }
          st.srns++;
          // totalValue: the goods received (as on MRNs); netAmount: legacy's bill amount (after tax and round-off).
          srnLoaded(x.src, x.store, x.bill, rid);
          srnRows.push({ id: rid, mrnNumber: number("SRN", x.src, String(x.bill), true), source: "BRANCH_TRANSFER", stnId: id, sourceBranchId: gb.get(from)!.id!,
            receivingBranchId: gb.get(to)!.id!, totalReceived: srnQty, totalShort: srnShort, totalValue: Math.round(srnVal * 100) / 100, netAmount: x.billamount ?? 0, receivedById: madeBy(x.src, x.userid, "SRNs"),
            ...h.fields });
        }
      }
      for (const c of chunk(stnRows, 1000)) await prisma.stockTransferNote.createMany({ data: c as any });
      for (const c of chunk(stnLines, 2000)) await prisma.stockTransferNoteLine.createMany({ data: c as any });
      for (const c of chunk(srnRows, 1000)) await prisma.materialReceiptNote.createMany({ data: c as any });
      for (const c of chunk(srnLineRows, 2000)) await prisma.materialReceiptLine.createMany({ data: c as any });
      process.stdout.write(`  ${src.db} transfers: ${stnRows.length} STNs, ${srnRows.length} SRNs\n`);
    }
    // SRNs no STN claimed: loaded as legacy has them, without an STN (stnReference says what legacy recorded), as long as
    // the sending and receiving stores are known. Summarised by why no STN was found.
    const unclaimed = new Map<string, { n: number; v: number; loaded: number }>();
    const noStnRows: R[] = [], noStnLines: R[] = [];
    for (const xs of route.values()) for (const x of xs) if (!x.used) {
      const why = !x.from ? "sending store not known" : !sources.some((s2) => s2 === owned.get(x.from!)) ? `from ${gb.get(x.from)!.name} (its database is not loaded)` : `from ${gb.get(x.from)!.name}: no STN matched`;
      const k = `${x.src.db}|${why}`; const u = unclaimed.get(k) ?? unclaimed.set(k, { n: 0, v: 0, loaded: 0 }).get(k)!; u.n++; u.v += x.billamount ?? 0;
      const fromId = x.from ? gb.get(x.from)?.id : undefined, toId = x.to ? gb.get(x.to)?.id : undefined;
      if (!fromId || !toId) continue;
      const rid = randomUUID(), h = srnHead(x, x.src), rat = h.at;
      let q = 0, v = 0, sq = 0;
      for (const l of x.lines) {
        const pid = partId.get(pkey(l)), lq = rq(l.qty ?? 0), sh = srnShortOf(l);
        if (!pid || lq < 0 || (lq === 0 && sh <= 0)) { st.srnLineNoPart += pid ? 0 : 1; continue; }
        const amount = Math.round(lq * (l.dealerrate ?? 0) * 100) / 100;
        noStnLines.push({ mrnId: rid, partId: pid, receivedQuantity: lq, shortQuantity: sh, unitPrice: l.dealerrate ?? 0, unitCost: l.dealerrate ?? 0, amount,
          vatPercent: l.taxper ?? 0 });
        q += lq; v += amount; sq += sh; st.srnLines++;
        if (sh > 0) st.srnShort++;
        if (lq === 0) { st.srnShortOnly++; continue; }
        move(toId, pid, "TRANSFER_IN", lq, rid, rat, `Legacy SRN ${clean(x.store)} ${x.bill} (no STN)`, loginId(x.src, x.userid));
      }
      const ref = s(x.remarks) ?? "Not recorded";
      srnLoaded(x.src, x.store, x.bill, rid);
      noStnRows.push({ id: rid, mrnNumber: number("SRN", x.src, String(x.bill), true), source: "BRANCH_TRANSFER", stnId: null, stnReference: ref, sourceBranchId: fromId,
        receivingBranchId: toId, totalReceived: q, totalShort: sq, totalValue: Math.round(v * 100) / 100, netAmount: x.billamount ?? 0, receivedById: madeBy(x.src, x.userid, "SRNs"),
        ...h.fields });
      u.loaded++; st.srnNoStn++;
    }
    // SRNs cancelled in legacy (table 25 review, 2026-12-22): kept, as legacy keeps them (record and lines), cancelled,
    // with no stock movement (legacy's stock ledger skips them; the migrated book stock already reflects it). Legacy's
    // STN link is loose (remarks), and a cancelled SRN claimed no STN, so it loads without one: stnReference keeps what
    // legacy recorded. CancelRemark is stamped "User:supervisor <date time> <reason>" (stnCancel).
    for (const { x, src: xs, lines } of cancelledSrns) {
      const to = xs.storeKey.get(clean(x.store)), from = xs.storeKey.get(clean(x.customer));
      const toId = to ? gb.get(to)?.id : undefined, fromId = from ? gb.get(from)?.id : undefined;
      if (!toId || !fromId) { st.srnCancelNoRoute++; continue; }
      const rid = randomUUID(), h = srnHead(x, xs), cx = stnCancel(x.cancelremark);
      let q = 0, v = 0, sq = 0;
      for (const l of lines) {
        const pid = partId.get(pkey(l)), lq = rq(l.qty ?? 0), sh = srnShortOf(l);
        if (!pid || lq < 0 || (lq === 0 && sh <= 0)) { st.srnLineNoPart += pid ? 0 : 1; continue; }
        const amount = Math.round(lq * (l.dealerrate ?? 0) * 100) / 100;
        noStnLines.push({ mrnId: rid, partId: pid, receivedQuantity: lq, shortQuantity: sh, unitPrice: l.dealerrate ?? 0, unitCost: l.dealerrate ?? 0, amount,
          vatPercent: l.taxper ?? 0 });
        q += lq; v += amount; sq += sh; st.srnLines++;
        if (sh > 0) st.srnShort++;
        if (lq === 0) st.srnShortOnly++;
      }
      if (cx.by) st.srnCancelBy++;
      st.srnCancelled++;
      add("Transfers history — SRNs cancelled in legacy (loaded cancelled)", `| ${xs.db} | ${clean(x.store)} | ${x.bill} | ${x.billdate} | ${gb.get(from!)!.name} | ${money(x.billamount ?? 0)} | ${s(x.cancelremark) ?? ""} |`);
      srnLoaded(xs, x.store, x.bill, rid);
      noStnRows.push({ id: rid, mrnNumber: number("SRN", xs, String(x.bill), true), source: "BRANCH_TRANSFER", stnId: null, stnReference: s(x.remarks) ?? "Not recorded", sourceBranchId: fromId,
        receivingBranchId: toId, totalReceived: q, totalShort: sq, totalValue: Math.round(v * 100) / 100, netAmount: x.billamount ?? 0, receivedById: madeBy(xs, x.userid, "SRNs"), ...h.fields,
        cancelledAt: cx.at ?? h.at, cancelReason: cx.reason ?? "Not recorded in legacy", cancelledById: cx.by ? madeBy(xs, cx.by, "SRN cancellations") : null });
    }
    for (const c of chunk(noStnRows, 1000)) await prisma.materialReceiptNote.createMany({ data: c as any });
    for (const c of chunk(noStnLines, 2000)) await prisma.materialReceiptLine.createMany({ data: c as any });
    // SRN edit log (table 27 review, 2026-12-22): corrections from legacy's activity log (activityEdits; code R,store,I,bill)
    // and, for each SRN cancelled in legacy, the "status Posted -> Cancelled" row the app writes (receiptCancel).
    {
      const srnEdits: R[] = [];
      const se = { corrected: 0, rows: 0, noSrn: 0, unreadable: 0, cancelled: 0 };
      for (const src of sources) {
        if (!existsSync(join(src.dir, "hist", "t_srn_activity.json"))) continue;
        const act = activityEdits(readT(src, "t_srn_activity"), {
          head: "CounterSale", line: "CSIssue", rate: "dealerrate", qty: (v) => Number(v.qtyissued) || 0,
          headFields: { remarks: "remarks", taxform: "tax form" },
        });
        se.unreadable += act.unreadable;
        for (const [code, edits] of act.edits) {
          const [, store, , bill] = code.split(",");
          const mrnId = srnByLegacy.get(`${src.db}|${clean(store)}|${bill}`);
          if (!mrnId) { se.noSrn++; continue; }
          se.corrected++;
          for (const e of edits) {
            srnEdits.push({ mrnId, field: e.field, partNumber: e.partNumber, oldValue: e.oldValue, newValue: e.newValue, reason: "Not recorded in legacy",
              editedById: madeBy(src, e.login, "SRN corrections"), createdAt: e.at });
            se.rows++;
          }
          add("Transfers history — SRN corrections from the legacy activity log (loaded to the edit log)", `| ${src.db} | ${code} | ${edits.length} | ${[...new Set(edits.map((e) => e.login ?? ""))].join(", ")} | ${edits[0].at.toISOString().slice(0, 10)} |`);
        }
      }
      for (const x of noStnRows.filter((r) => r.cancelledAt)) {
        srnEdits.push({ mrnId: x.id, field: "status", oldValue: "Posted", newValue: "Cancelled", reason: x.cancelReason, editedById: x.cancelledById, createdAt: x.cancelledAt });
        se.cancelled++;
      }
      for (const c of chunk(srnEdits, 2000)) await prisma.materialReceiptNoteEdit.createMany({ data: c as any });
      counts.push(["Transfers history: SRN edit log", dbs, "", srnEdits.length, `${se.rows} correction rows on ${se.corrected} SRNs from legacy's activity log (only the months legacy still keeps; reason "Not recorded in legacy"; listed)${se.noSrn ? `, ${se.noSrn} corrected SRNs not loaded or with a reused number` : ""}${se.unreadable ? `, ${se.unreadable} log rows unreadable (a comma in a value)` : ""}; ${se.cancelled} "status Posted -> Cancelled" rows for SRNs cancelled in legacy (canceller and time from the cancel remark)`]);
    }
    for (const [k, u] of [...unclaimed].sort((a, b) => b[1].n - a[1].n)) { const [db, why] = k.split("|"); add("Transfers history — SRNs with no STN (loaded without one)", `| ${db} | ${why} | ${u.n} | ${u.loaded} | ${money(u.v)} |`); }
    for (const [db, d] of perDb) counts.push(["Transfers history: STNs", db, "", d.stns, `₦${money(d.value)} dispatched (not cancelled)`]);
    counts.push(["Transfers history: STNs (all databases)", dbs, st.stns + st.inTransit + st.noRoute, st.stns, `${st.received} received, ${st.partial} received short, ${st.cancelled} cancelled (${st.cancelBy} with the canceller and time from the cancel remark); ${st.retail} valued at the retail rate (legacy rate type R), ${st.vat} with VAT (tax form L / Z); ${st.noSrn} with no SRN found at a loaded branch (listed) and ${st.notChecked} to a branch whose database is not loaded, taken as received (history); matched on STN number ${st.byNumber}, parts ${st.byParts}, amount ${st.byAmount}, later STN covering earlier deliveries ${st.byLater} (${st.byLaterSrns} SRNs). ${st.inTransit} in transit are section 14's; ${st.noRoute} with an unknown store skipped; ${st.lineNoPart} lines with a part not in our part master left out. Stock movements for the last 24 months only (section 24)`]);
    counts.push(["Transfers history: SRNs (all databases)", dbs, srnTotal, st.srns + st.srnNoStn + st.srnCancelled, `${st.srns} against their STN and ${st.srnNoStn} with no STN found (loaded without one, see the list); ${st.srnCancelled} cancelled in legacy loaded cancelled without an STN and with no stock movement (${st.srnCancelBy} with the canceller and time from the cancel remark; listed); ${st.srnLines} lines (${st.srnLineNoPart} with a part not in our part master left out; ${st.srnShort} short as legacy's quantity expected says, ${st.srnShortOnly} of them with nothing received, kept as short; ${st.srnSplit} spread over two or more STN lines of the same part); ${srnTotal - st.srns - st.srnNoStn - st.srnCancelled} not loaded (sending or receiving store not known${st.srnCancelNoRoute ? `, ${st.srnCancelNoRoute} of them cancelled` : ""}). Entry time from TRANTIME; tax form, round-off and header tax as legacy; transport mode and GR No in the remarks. Shortage approval: ${st.srnApproved} of ${srnApproval.size} legacy S/E approvals (old BIT screen) set on their SRN; the rest name an SRN not loaded`]);
    // STN edits (legacy CSSTNEditLog): a changed line's quantity, the tax form, the remarks or the transport mode (user
    // 2026-12-22: our STN edit now covers remarks and transport too). Legacy keeps no reason: the STN's remarks after the
    // edit, where the edit changed them (users wrote the reason there), else "Not recorded in legacy". Legacy repeats the
    // remarks change on every line row of one edit: it loads once.
    const ed = { rows: 0, qty: 0, form: 0, remarks: 0, transport: 0, none: 0, noStn: 0, noPart: 0 };
    const editRows: R[] = [], remarksSeen = new Set<string>();
    for (const src of sources) {
      if (!existsSync(join(src.dir, "hist", "t_stn_edits.json"))) continue;
      for (const e of readT(src, "t_stn_edits")) {
        ed.rows++;
        const stnId = stnAnyByLegacy.get(`${src.db}|${clean(e.store)}|${e.bill}`);
        if (!stnId) { ed.noStn++; continue; }
        const remChanged = (s(e.remold) ?? "") !== (s(e.remnew) ?? "");
        const base = { stnId, reason: (remChanged && s(e.remnew)) || "Not recorded in legacy", editedById: madeBy(src, e.userid, "STN edits"), createdAt: lagosTs(e.edited) ?? undefined };
        let used = false;
        if (s(e.part)) {
          const pid = partId.get(pkey(e));
          if (!pid) ed.noPart++;
          editRows.push({ ...base, partId: pid ?? null, partNumber: String(e.part).toUpperCase(), oldQuantity: e.oldqty ?? 0, newQuantity: e.newqty ?? 0 });
          ed.qty++; used = true;
        }
        if (s(e.tfold) && s(e.tfnew) && s(e.tfold) !== s(e.tfnew)) { editRows.push({ ...base, oldTaxForm: s(e.tfold), newTaxForm: s(e.tfnew) }); ed.form++; used = true; }
        const rk = `${stnId}|${s(e.remold) ?? ""}|${s(e.remnew) ?? ""}`;
        if (remChanged && !remarksSeen.has(rk)) {
          remarksSeen.add(rk);
          editRows.push({ ...base, reason: "Not recorded in legacy", oldRemarks: s(e.remold), newRemarks: s(e.remnew) }); ed.remarks++; used = true;
        }
        const mo = s(e.modeold) ? stnTransport(e.modeold) : null, mn = s(e.modenew) ? stnTransport(e.modenew) : null;
        if (mn && mo !== mn) { editRows.push({ ...base, oldTransportMode: mo, newTransportMode: mn }); ed.transport++; used = true; }
        if (!used && !remChanged) ed.none++;
      }
    }
    for (const c of chunk(editRows, 1000)) await prisma.stockTransferNoteEdit.createMany({ data: c as any });
    if (ed.rows) counts.push(["Transfers history: STN edits (all databases)", dbs, ed.rows, editRows.length, `${ed.qty} quantity changes (${ed.noPart} with a part not in our part master: number kept), ${ed.form} tax form, ${ed.remarks} remarks and ${ed.transport} transport mode changes; ${ed.none} legacy rows changed nothing; ${ed.noStn} on an STN not loaded`]);
  }
  const preNet = new Map<string, number>(); // branchId|partId → net of the stock transactions dated before the window (SANs)
  const histFile = (src: Source, name: string) => join(src.dir, "hist", `${name}.json`);
  const readH = (src: Source, name: string): R[] => (existsSync(histFile(src, name)) ? readJson(histFile(src, name)) : []);
  const pk = (l: R) => partId.get(`${String(l.part).toUpperCase()}|${l.partflag}`);
  const r2 = (n: number) => Math.round(n * 100) / 100;

  // ── 20. Indents history: CPD's I orders (the indents it supplied) and branch B orders no I order answers. Every
  // indent legacy still has active with unsent quantity loads open, whatever its age (user 2026-12-17, as for jobs /
  // CPOs / MITs): an I order as an approved back order, an unanswered B order as submitted (waiting for the supplier),
  // or partly dispatched where some was sent. Quantity legacy cancelled stays cancelled. Each indent is linked to the history STNs its lines name (legacy STNno, also kept in the line remarks).
  if (ALL && superAdmin && sources.some((x) => existsSync(histFile(x, "i_heads")))) {
    const requester = stableId("user:migration");
    const st = { jobLinked: 0, jobMissing: 0, heads: 0, loaded: 0, live: 0, waiting: 0, completed: 0, cancelled: 0, answered: 0, noRoute: 0, sameBranch: 0, noLines: 0, lines: 0, lineNoPart: 0, lineZero: 0, oversupplied: 0, value: 0, stnLinked: 0, stnMissing: 0 };
    const missing = new Map<string, number>();
    // B orders an I order answers: requesting branch key | B order id (INDENTRECNO, or "BI<id>" in the I order's remarks).
    const answered = new Set<string>();
    const all = sources.map((src) => ({ src, heads: readH(src, "i_heads"), lines: groupBy(readH(src, "i_lines"), (l) => `${l.store}|${l.t}|${l.orderid}`) }));
    const indentLineBy = new Map<string, { lineId: string; indentId: string }>(); // db|store|I order|ordered part key → loaded indent line
    // The branch's own B orders (requesting branch key | order id), so an I order can name who asked for it: its own
    // UserID is the supplier's clerk who entered it (the approver here).
    const bOrders = new Map<string, { src: Source; userid: any }>();
    for (const { src, heads } of all) for (const h of heads) if (h.t === "B") bOrders.set(`${src.storeKey.get(h.store) ?? src.homeKey}|${h.orderid}`, { src, userid: h.userid });
    const askedBy = new Map<string, { src: Source; userid: any }>(); // db|store|I order id → the B order that asked for it
    for (const { src, heads, lines } of all) for (const h of heads) {
      if (h.t !== "I") continue;
      const to = src.storeKey.get(clean(h.customer));
      const ids = new Set((lines.get(`${h.store}|I|${h.orderid}`) ?? []).map((l) => s(l.indentrecno)).filter(Boolean) as string[]);
      for (const m of String(h.remarks ?? "").matchAll(/BI\s*(\d{10})/gi)) ids.add(m[1]);
      // The branch's indent file the supplier loaded (BI<number>-1.xls): the only link on some older orders.
      const file = /^BI(\d{10})/i.exec(String(h.xlsfile ?? "").trim());
      if (file) ids.add(file[1]);
      for (const n of ids) {
        answered.add(`${to}|${n}`);
        const bo = bOrders.get(`${to}|${n}`);
        if (bo && !askedBy.has(`${src.db}|${h.store}|${h.orderid}`)) askedBy.set(`${src.db}|${h.store}|${h.orderid}`, bo);
      }
    }
    const perDb = new Map<string, [number, number, number]>();
    for (const { src, heads, lines } of all) {
      const d = perDb.get(src.db) ?? perDb.set(src.db, [0, 0, 0]).get(src.db)!;
      const indRows: R[] = [], lineRows: R[] = [], stnLinks: string[] = [];
      for (const h of heads.sort((a, b) => String(a.orderdate).localeCompare(String(b.orderdate)))) {
        st.heads++; d[0]++;
        const home = src.storeKey.get(h.store) ?? src.homeKey, other = src.storeKey.get(clean(h.customer));
        const [reqKey, srcKey] = h.t === "I" ? [other, home] : [home, other];
        if (h.t === "B" && answered.has(`${reqKey}|${h.orderid}`)) { st.answered++; continue; }
        if (!reqKey || !srcKey) { st.noRoute++; add("Indents history — not loaded (store not a branch)", `| ${src.db} | ${h.t} ${h.orderid} | ${h.orderdate} | ${h.store} → ${h.customer} | ${money(h.amount ?? 0)} |`); continue; }
        if (reqKey === srcKey) { st.sameBranch++; continue; }
        const ls = lines.get(`${h.store}|${h.t}|${h.orderid}`) ?? [];
        const hs = String(h.status ?? "").toUpperCase();
        const at = lagos(h.orderdate, "10:00");
        const id = randomUUID();
        const built: R[] = [];
        for (const l of ls) {
          const pid = pk(l);
          if (!pid) { st.lineNoPart++; const mk = `${src.db} | ${l.part} | ${l.partflag}`; missing.set(mk, (missing.get(mk) ?? 0) + 1); continue; }
          const urgent = Math.max(0, rq(l.urgent ?? 0)), stockOrder = Math.max(0, rq(l.qty ?? 0)), sent = Math.max(0, rq(l.supplied ?? 0));
          if (sent > urgent + stockOrder) st.oversupplied++;
          const req = Math.max(urgent + stockOrder, sent);
          if (req <= 0) { st.lineZero++; continue; }
          const lst = String(l.status ?? "").toUpperCase();
          const legacyCancelled = Math.min(req - sent, Math.max(0, rq(l.cancelled ?? 0)));
          built.push({ l, pid, urgent, stockOrder, req, sent, open: lst === "A" && hs === "A" ? req - sent - legacyCancelled : 0, legacyCancelled, lineStatus: lst });
        }
        if (!built.length) { st.noLines++; add("Indents history — not loaded (no line with a known part and a quantity)", `| ${src.db} | ${h.t} ${h.orderid} | ${h.orderdate} | ${ls.length} |`); continue; }
        // Cancelled: status C, or the Cancelled flag (CPD has one active order flagged cancelled, 2020).
        const isCancelled = hs === "C" || !!h.cancelled;
        const live = !isCancelled && hs === "A" && built.some((b) => b.open > 0);
        const anySent = built.some((b) => b.sent > 0);
        // An unanswered B order nothing was sent against is still waiting for the supplier's approval.
        const waiting = live && h.t === "B" && !anySent;
        const status = isCancelled ? "CANCELLED" : waiting ? "SUBMITTED" : live ? (anySent ? "PARTLY_DISPATCHED" : "APPROVED") : "COMPLETED";
        // Legacy authorises per line (SM on urgent lines); the indent's authoriser is the first line that has one.
        const first = ls.find((l) => s(l.authorisedby)) ?? {};
        // Job cards live in the requesting branch's database.
        const reqDb = owned.get(reqKey);
        // Legacy keeps the job number without its year ("002829" = job 2026002829): the year comes from JobDate.
        const fullJob = (l: R) => { const raw = s(l.jobno); return !raw ? null : raw.length >= 10 || !l.jobdate ? raw : `${String(l.jobdate).slice(0, 4)}${raw}`; };
        built.forEach((b, i) => {
          // Live: the open quantity stays on back order. Otherwise whatever was not sent is cancelled.
          const cancelled = live ? b.legacyCancelled : b.req - b.sent;
          const approved = waiting ? null : b.req - cancelled;
          const lid = randomUUID();
          // The STN lines that supplied it name this I order and the part ordered (stnLineOrders).
          const lk = `${src.db}|${clean(h.store)}|${h.orderid}|${String(b.l.part).trim().toUpperCase()}|${b.l.partflag}`;
          if (h.t === "I" && !indentLineBy.has(lk)) indentLineBy.set(lk, { lineId: lid, indentId: id });
          lineRows.push({
            // Legacy has one urgent column: urgent for a vehicle when the line names one, otherwise urgent for stock.
            id: lid, indentId: id, lineNumber: i + 1, partId: b.pid, partFlag: s(b.l.partflag),
            urgentQuantity: s(b.l.vin) ? b.urgent : 0, stockQuantity: s(b.l.vin) ? 0 : b.urgent, stockOrderQuantity: b.stockOrder, requestedQuantity: b.req,
            approvedQuantity: approved, backOrderQuantity: live && approved !== null ? approved - b.sent : 0, dispatchedQuantity: b.sent, unitRate: b.l.rate ?? 0, amount: r2(b.req * (b.l.rate ?? 0)),
            currentStock: b.l.currstock === null || b.l.currstock === undefined ? null : rq(b.l.currstock), jobNumber: fullJob(b.l), jobDate: b.l.jobdate ? lagos(b.l.jobdate) : null, vin: s(b.l.vin), registrationNumber: s(b.l.regno), vehicleModel: s(b.l.model),
            jobCardId: (() => {
              const j = fullJob(b.l);
              if (!j) return null;
              const jc = reqDb ? legacyJob.get(`${reqDb.db}|J|${j}`) ?? null : null;
              if (jc) st.jobLinked++; else st.jobMissing++;
              return jc;
            })(),
            authorisedBy: s(b.l.authorisedby), authorisedAt: s(b.l.authorisedby) && b.l.approvaldate ? lagos(b.l.approvaldate) : null,
            remarks: s(b.l.stn) ? `STN ${s(b.l.stn)}` : null, cancelledQuantity: cancelled,
            cancelledAt: cancelled > 0 ? (b.l.canceldate && b.l.canceldate > "1900-01-01" ? lagos(b.l.canceldate) : lagos(h.closedate ?? cutover)) : null,
            cancelRemark: cancelled > 0 ? s(b.l.cancelremark) : null,
            cancelledById: cancelled > 0 && s(b.l.cancelby) ? madeBy(src, b.l.cancelby, "Indent line cancellations") : null,
            createdAt: at,
          });
          st.value += b.req * (b.l.rate ?? 0); d[2] += b.req * (b.l.rate ?? 0);
        });
        st.lines += built.length;
        // The STNs that supplied it (legacy STNno on the line; the I order's store is the sender).
        let lastStn: Date | undefined;
        if (h.t === "I") for (const sn of new Set(built.map((b) => s(b.l.stn)).filter(Boolean) as string[])) {
          const stnId = stnByLegacy.get(`${src.db}|${h.store}|${sn}`);
          if (stnId) { stnLinks.push(`('${id}','${stnId}')`); st.stnLinked++; } else st.stnMissing++;
          const sd = stnDateByLegacy.get(`${src.db}|${h.store}|${sn}`);
          if (sd && (!lastStn || sd > lastStn)) lastStn = sd;
        }
        // Who asked: the B order's maker for an I order (when that branch's database is loaded); the I order's own
        // maker is the supplier's clerk, so it approves. A B order's maker asked for it.
        const asker = h.t === "I" ? askedBy.get(`${src.db}|${h.store}|${h.orderid}`) : { src, userid: h.userid };
        const approvedById = h.t === "I" && status !== "CANCELLED" ? loginId(src, h.userid) : null;
        // Legacy keeps no completion date (closedate on 25 of ~30,000): the last STN that supplied it, else the order date.
        const completedAt = status !== "COMPLETED" ? null : h.closedate ? lagos(h.closedate, "17:00") : lastStn ?? lagos(h.orderdate, "17:00");
        indRows.push({
          id, indentNumber: number("Indent", src, `${h.t === "B" ? "B" : ""}${h.orderid}`, true), requestingBranchId: gb.get(reqKey)!.id!, sourceBranchId: gb.get(srcKey)!.id!, status, orderDate: at,
          remarks: s(h.remarks),
          authorisedBy: s(first.authorisedby), authorisedAt: first.approvaldate ? lagos(first.approvaldate) : null, requestedById: (asker ? madeBy(asker.src, asker.userid, "Indents") : null) ?? requester, submittedAt: at,
          approvedById, approvedAt: status === "CANCELLED" || waiting ? null : at,
          cancelledAt: status === "CANCELLED" ? lagos(h.closedate ?? h.orderdate) : null, cancellationReason: status === "CANCELLED" ? s(h.cancelremark) : null,
          completedAt, createdAt: at,
        });
        st.loaded++; d[1]++; if (live) { st.live++; if (waiting) st.waiting++; } else if (status === "CANCELLED") st.cancelled++; else st.completed++;
        if (live) add("Indents history — loaded open (active in legacy with unsent quantity)", `| ${src.db} | ${h.t} ${h.orderid} | ${h.orderdate} | ${status} | ${h.customer} | ${built.filter((b) => b.open > 0).length} of ${built.length} | ${qty(built.reduce((a, b) => a + b.open, 0))} |`);
      }
      for (const c of chunk(indRows, 1000)) await prisma.branchIndent.createMany({ data: c as any });
      for (const c of chunk(lineRows, 2000)) await prisma.branchIndentLine.createMany({ data: c as any });
      for (const c of chunk(stnLinks, 5000)) await prisma.$executeRawUnsafe(`INSERT INTO "_StnIndents" ("A","B") VALUES ${c.join(",")} ON CONFLICT DO NOTHING`);
    }
    for (const [k, n] of [...missing].sort((a, b) => b[1] - a[1]).slice(0, 50)) add("Indents history — lines not loaded (part not in the part master, top 50)", `| ${k} | ${n} |`);
    // STN lines → the indent line they supplied (table 16 review, 2026-12-21). The app reads received / damaged / short
    // per indent line, and "alternate supplied" (APN), from the STN lines linked to it. The STN and indent are linked too
    // where the indent line's own STNno named another STN (it holds one STN; a line can be supplied on several).
    const lineLinks: string[] = [], moreStnLinks = new Set<string>(), noIndent = new Map<string, number>();
    for (const o of stnLineOrders) {
      const il = indentLineBy.get(o.key);
      if (!il) { const db = o.key.split("|")[0]; noIndent.set(db, (noIndent.get(db) ?? 0) + 1); continue; }
      lineLinks.push(`('${o.lineId}','${il.lineId}')`);
      moreStnLinks.add(`('${il.indentId}','${o.stnId}')`);
    }
    for (const c of chunk(lineLinks, 5000)) await prisma.$executeRawUnsafe(`UPDATE "StockTransferNoteLine" AS l SET "indentLineId" = v.il FROM (VALUES ${c.join(",")}) AS v(id, il) WHERE l.id = v.id`);
    for (const c of chunk([...moreStnLinks], 5000)) await prisma.$executeRawUnsafe(`INSERT INTO "_StnIndents" ("A","B") VALUES ${c.join(",")} ON CONFLICT DO NOTHING`);
    counts.push(["STN lines linked to their indent line", dbs, stnLineOrders.length, lineLinks.length,
      `STN lines naming the I order they supplied (csissue OrderNo); ${[...noIndent].map(([db, n]) => `${db} ${n}`).join(", ") || "none"} whose indent or ordered part was not loaded; ${moreStnLinks.size} STN–indent pairs (already linked from the indent lines' STNno, or added here)`]);
    // Picking lists (tables 19–20 review, 2026-12-22; user: load, split per indent). Legacy picks an indent on a picking
    // ticket (TICKETHEAD / TICKETDETAIL, TicketFor I), made by uploading a handheld job (hhdcdownloadhead). Every ticket
    // to the cutover was shipped on an STN (its bill) or cancelled, so they load COMPLETED / CANCELLED and reserve
    // nothing. A ticket covering several indents (CPD 2,715) gives one list per indent, numbered "-1", "-2" in order.
    // Started = the handheld download, done = its upload (else the ticket date); picker = the employee code's name.
    // Each picking line links its indent line (order + part ordered) and the STN line that shipped it.
    // Open handheld jobs at the cutover are listed, not loaded (user: legacy reserves nothing for them).
    const pk2 = { allotted: 0, tickets: 0, lists: 0, lines: 0, split: 0, cancelled: 0, noIndent: 0, lineNoIndent: 0, noPart: 0, zero: 0, merged: 0, noStn: 0, stnLines: 0, open: 0 };
    const stnLineByKey = new Map<string, string[]>();
    for (const o of stnLineOrders) { const k = `${o.stnId}|${o.key}`; (stnLineByKey.get(k) ?? stnLineByKey.set(k, []).get(k)!).push(o.lineId); }
    const pickRows: R[] = [], pickLines: R[] = [], stnLinePick: string[] = [];
    for (const src of sources) {
      const heads = readH(src, "i_pick_heads");
      const plines = groupBy(readH(src, "i_pick_lines"), (l) => `${l.store}|${l.ticket}`);
      for (const h of heads.sort((a, b) => String(a.ticketdate).localeCompare(String(b.ticketdate)) || String(a.ticket).localeCompare(String(b.ticket)))) {
        pk2.tickets++;
        const branchKey = src.storeKey.get(h.store), branchId = branchKey ? gb.get(branchKey)?.id : undefined;
        const cancelled = !!h.cancelled;
        const stnId = !cancelled && s(h.bill) ? stnAnyByLegacy.get(`${src.db}|${h.store}|${s(h.bill)}`) : undefined;
        if (!cancelled && !stnId) pk2.noStn++;
        const created = lagosTs(h.downloaded) ?? lagos(h.ticketdate, "10:00");
        const done = cancelled ? null : lagosTs(h.uploaded) ?? lagos(h.ticketdate, "12:00");
        const createdById = madeBy(src, s(h.downloadby) ?? h.userid, "Picking lists");
        const completedById = cancelled ? null : madeBy(src, s(h.uploadedby) ?? h.userid, "Picking lists");
        const pickerName = s(h.picker) ? staffName.get(`${src.db}|${s(h.picker)!.toUpperCase()}`) ?? s(h.picker) : null;
        const byIndent = new Map<string, { indentId: string; orderno: string; lines: Map<string, R> }>();
        for (const l of plines.get(`${h.store}|${h.ticket}`) ?? []) {
          const op = s(l.partordered) ? l.partordered : l.part, of = s(l.partordered) ? l.flagordered ?? l.partflag : l.partflag;
          const key = `${src.db}|${clean(l.store)}|${s(l.orderno)}|${String(op).trim().toUpperCase()}|${of}`;
          const il = indentLineBy.get(key);
          if (!il) { pk2.lineNoIndent++; continue; }
          const pid = pk(l), rid = pk({ part: op, partflag: of });
          if (!pid || !rid) { pk2.noPart++; continue; }
          const q = rq(l.qtyissued ?? 0);
          if (q <= 0) { pk2.zero++; continue; }
          const g = byIndent.get(il.indentId) ?? byIndent.set(il.indentId, { indentId: il.indentId, orderno: String(s(l.orderno)), lines: new Map() }).get(il.indentId)!;
          const same = g.lines.get(il.lineId);
          // One line per indent line (the app's rule): a part picked twice for the same indent line is added up.
          // Available: the stock legacy allotted to the pick on the handheld (capped at the quantity asked; never below what
          // was picked); else what was picked. Legacy keeps no stock figure at the time of picking.
          const avail = Math.max(q, rq(l.allotted ?? 0));
          if (l.allotted !== null && l.allotted !== undefined) pk2.allotted++;
          if (same) { same.pickedQuantity = rq(same.pickedQuantity + q); same.availableQuantity = rq(same.availableQuantity + avail); pk2.merged++; continue; }
          g.lines.set(il.lineId, { id: randomUUID(), indentLineId: il.lineId, requestedPartId: rid, partId: pid, isAlternate: rid !== pid, availableQuantity: avail, pickedQuantity: q, binLocation: s(l.bin), createdAt: created, _key: key });
        }
        if (!byIndent.size || !branchId) { pk2.noIndent++; continue; }
        if (cancelled) pk2.cancelled++;
        const groups = [...byIndent.values()].sort((a, b) => a.orderno.localeCompare(b.orderno));
        if (groups.length > 1) pk2.split++;
        groups.forEach((g, i) => {
          const id = randomUUID();
          pickRows.push({ id, pickingNumber: number("Picking", src, `${src.label}-${h.ticket}${groups.length > 1 ? `-${i + 1}` : ""}`, true), indentId: g.indentId, branchId,
            status: cancelled ? "CANCELLED" : "COMPLETED", pickerName, stnId: stnId ?? null, createdById, completedById, completedAt: done, createdAt: created });
          for (const l of g.lines.values()) {
            const { _key, ...row } = l;
            pickLines.push({ ...row, pickingListId: id });
            // The STN line that shipped it: same STN, same order and part ordered.
            const sl = stnId ? stnLineByKey.get(`${stnId}|${_key}`)?.shift() : undefined;
            if (sl) { stnLinePick.push(`('${sl}','${row.id}')`); pk2.stnLines++; }
          }
          pk2.lists++; pk2.lines += g.lines.size;
        });
      }
      for (const o of readH(src, "i_pick_open")) {
        pk2.open++;
        add("Picking — handheld jobs open at the cutover (not loaded)", `| ${src.db} | ${o.store} | ${s(o.type) ?? ""} | ${o.downloadno} | ${String(o.downloaded ?? "").slice(0, 16)} | ${s(o.picker) ? staffName.get(`${src.db}|${s(o.picker)!.toUpperCase()}`) ?? s(o.picker) : ""} | ${s(o.orders) ?? ""} | ${o.items ?? ""} | ${qty(o.qty ?? 0)} |`);
      }
    }
    // Picking tickets for a branch from before legacy had indents (TicketFor B: KP 2004–2010, ABJ 2006; neither database
    // holds an indent of any kind before March 2011, and these tickets carry no order number). User 2026-12-22: load
    // them, each on a stand-in indent generated here and labelled as generated because legacy had none. The ticket's
    // STN (its bill, or the STN that names the ticket) is linked; no STN is generated for the rest (an STN moves stock).
    const pb = { tickets: 0, indents: 0, lines: 0, cancelled: 0, stn: 0, noStn: 0, noRoute: 0, noLines: 0, noPart: 0, merged: 0, stnLines: 0 };
    const genIndents: R[] = [], genLines: R[] = [], genStnLinks: string[] = [], genStnLines: string[] = [];
    for (const src of sources) {
      const heads = readH(src, "i_pickb_heads");
      const blines = groupBy(readH(src, "i_pickb_lines"), (l) => `${l.store}|${l.ticket}`);
      for (const h of heads.sort((a, b) => String(a.ticketdate).localeCompare(String(b.ticketdate)) || String(a.ticket).localeCompare(String(b.ticket)))) {
        pb.tickets++;
        const ls = blines.get(`${h.store}|${h.ticket}`) ?? [];
        const srcKey = src.storeKey.get(h.store) ?? src.homeKey, reqKey = src.storeKey.get(clean(h.customer));
        const sourceId = srcKey ? gb.get(srcKey)?.id : undefined, reqId = reqKey ? gb.get(reqKey)?.id : undefined;
        if (!sourceId || !reqId || reqKey === srcKey) {
          pb.noRoute++;
          add("Picking — legacy branch picking tickets not loaded (receiving store not another branch)", `| ${src.db} | ${h.store} | ${h.ticket} | ${h.ticketdate} | ${s(h.customer) ?? ""} | ${ls.length} | ${qty(ls.reduce((a, l) => a + rq(l.qtyissued ?? 0), 0))} |`);
          continue;
        }
        const cancelled = !!h.cancelled;
        const bill = s(h.bill);
        const stnId = !cancelled && bill ? stnAnyByLegacy.get(`${src.db}|${h.store}|${bill}`) : undefined;
        const stnDate = stnId ? stnDateByLegacy.get(`${src.db}|${h.store}|${bill}`) : undefined;
        // One indent line per part asked for (the app's rule: one picking line per indent line, so an alternate picked
        // with it is added to the first part supplied).
        const byReq = new Map<string, { rid: string; pid: string; flag: string | null; asked: number; picked: number; rate: number; bin: string | null }>();
        for (const l of ls) {
          const op = s(l.partordered) ? l.partordered : l.part, of = s(l.partordered) ? l.flagordered ?? l.partflag : l.partflag;
          const pid = pk(l), rid = pk({ part: op, partflag: of });
          if (!pid || !rid) { pb.noPart++; continue; }
          const q = rq(l.qtyissued ?? 0), asked = Math.max(q, rq(l.qtyrequired ?? 0));
          const g = byReq.get(rid);
          if (g) { g.asked = rq(g.asked + asked); g.picked = rq(g.picked + q); pb.merged++; continue; }
          // The rate as legacy priced the ticket: retail for rate type R (119 KP tickets, 2004–2010), else dealer, as on STN lines.
          byReq.set(rid, { rid, pid, flag: s(of), asked, picked: q, rate: Number((String(h.ratetype ?? "").trim().toUpperCase() === "R" ? l.retail : l.rate) ?? 0), bin: s(l.bin) });
        }
        if (!byReq.size) { pb.noLines++; continue; }
        const at = lagos(h.ticketdate, "10:00"), done = lagos(h.ticketdate, "12:00");
        const status = cancelled ? "CANCELLED" : "COMPLETED";
        const indentId = randomUUID(), listId = randomUUID();
        const indentNumber = number("Indent", src, `GEN-${h.ticket}`, true)!;
        const note = cancelled ? "the ticket was cancelled" : stnId ? `shipped on STN ${bill}` : bill ? `its STN ${bill} was not loaded` : "legacy holds no STN for it";
        genIndents.push({
          id: indentId, indentNumber, requestingBranchId: reqId, sourceBranchId: sourceId, status, orderDate: at,
          remarks: `Generated by the data migration: legacy had no indent for picking ticket ${h.ticket} of ${h.ticketdate} (no indents before March 2011); ${note}.`,
          requestedById: requester, submittedAt: at, approvedById: cancelled ? null : loginId(src, h.userid), approvedAt: cancelled ? null : at,
          cancelledAt: cancelled ? lagos(h.ticketdate, "17:00") : null, cancellationReason: cancelled ? s(h.cancelremark) ?? "Legacy picking ticket cancelled" : null,
          completedAt: cancelled ? null : stnDate ?? lagos(h.ticketdate, "17:00"), createdAt: at,
        });
        pickRows.push({ id: listId, pickingNumber: number("Picking", src, `${src.label}-${h.ticket}`, true), indentId, branchId: sourceId, status, pickerName: null,
          stnId: stnId ?? null, createdById: madeBy(src, h.userid, "Picking lists"), completedById: cancelled ? null : madeBy(src, h.userid, "Picking lists"),
          completedAt: cancelled ? null : done, createdAt: at });
        [...byReq.values()].forEach((g, i) => {
          const lineId = randomUUID(), sent = stnId ? g.picked : 0, asked = Math.max(g.asked, sent), notSent = Math.max(0, rq(asked - sent)); // picked beyond the ask raises the request, as section 22
          genLines.push({
            // What was not sent is cancelled, and approved drops to what shipped, as the app records a cancellation
            // (BranchIndentLine_cancelled_check: approved + cancelled within the request).
            id: lineId, indentId, lineNumber: i + 1, partId: g.rid, partFlag: g.flag, stockOrderQuantity: asked, requestedQuantity: asked, approvedQuantity: rq(asked - notSent),
            backOrderQuantity: 0, dispatchedQuantity: sent, unitRate: g.rate, amount: r2(asked * g.rate),
            remarks: stnId ? `STN ${bill}` : null, cancelledQuantity: notSent, cancelledAt: notSent > 0 ? lagos(h.ticketdate, "17:00") : null,
            cancelRemark: notSent > 0 ? (cancelled ? "Legacy picking ticket cancelled" : stnId ? "Not sent on the STN" : "Legacy picking ticket has no STN") : null, createdAt: at,
          });
          if (g.picked > 0) {
            const pickLineId = randomUUID();
            pickLines.push({ id: pickLineId, pickingListId: listId, indentLineId: lineId, requestedPartId: g.rid, partId: g.pid, isAlternate: g.rid !== g.pid,
              availableQuantity: g.picked, pickedQuantity: g.picked, binLocation: g.bin, createdAt: at });
            if (stnId) genStnLines.push(`('${stnId}','${g.pid}','${lineId}','${pickLineId}')`);
            pb.lines++;
          }
        });
        if (stnId) { genStnLinks.push(`('${indentId}','${stnId}')`); pb.stn++; } else if (!cancelled) pb.noStn++;
        if (cancelled) pb.cancelled++;
        pb.indents++;
        add("Picking — indents generated for legacy branch picking tickets (legacy had no indent)", `| ${src.db} | ${h.store} | ${h.ticket} | ${h.ticketdate} | ${s(h.customer) ?? ""} | ${indentNumber} | ${stnId ? bill : cancelled ? "cancelled" : "none"} | ${byReq.size} | ${qty([...byReq.values()].reduce((a, g) => a + g.picked, 0))} |`);
      }
    }
    for (const c of chunk(genIndents, 1000)) await prisma.branchIndent.createMany({ data: c as any });
    for (const c of chunk(genLines, 2000)) await prisma.branchIndentLine.createMany({ data: c as any });
    for (const c of chunk(pickRows, 1000)) await prisma.pickingList.createMany({ data: c as any });
    for (const c of chunk(pickLines, 2000)) await prisma.pickingListLine.createMany({ data: c as any });
    // A picking line needs its indent line on the STN line too (StockTransferNoteLine_source_check): kept where the
    // line already names one, else the picking line's.
    for (const c of chunk(stnLinePick, 5000)) await prisma.$executeRawUnsafe(`UPDATE "StockTransferNoteLine" AS l SET "pickingLineId" = v.pl,
      "indentLineId" = COALESCE(l."indentLineId", p."indentLineId") FROM (VALUES ${c.join(",")}) AS v(id, pl) JOIN "PickingListLine" p ON p.id = v.pl WHERE l.id = v.id`);
    for (const c of chunk(genStnLinks, 5000)) await prisma.$executeRawUnsafe(`INSERT INTO "_StnIndents" ("A","B") VALUES ${c.join(",")} ON CONFLICT DO NOTHING`);
    // The STN line of the part supplied (the first such line not yet linked) gets the generated indent line and picking line.
    for (const c of chunk(genStnLines, 2000)) pb.stnLines += Number(await prisma.$executeRawUnsafe(`UPDATE "StockTransferNoteLine" AS l SET "indentLineId" = v.il, "pickingLineId" = v.pl
      FROM (VALUES ${c.join(",")}) AS v(stn, part, il, pl)
      WHERE l.id = (SELECT x.id FROM "StockTransferNoteLine" x WHERE x."stnId" = v.stn AND x."partId" = v.part AND x."pickingLineId" IS NULL ORDER BY x."createdAt", x.id LIMIT 1)`));
    if (pb.tickets) counts.push(["Picking lists on generated indents (legacy branch picking tickets before indents existed)", dbs, pb.tickets, pb.indents,
      `${pb.indents} stand-in indents generated (number GEN-<ticket>, remarks say why), each with its picking list: ${pb.lines} picking lines (${pb.merged} alternates added to the part asked for, ${pb.noPart} lines with a part not in the part master); ` +
      `${pb.stn} linked to their STN (${pb.stnLines} STN lines linked), ${pb.noStn} with no STN loaded, ${pb.cancelled} cancelled; ${pb.noRoute} not loaded (receiving store not another branch, listed); ${pb.noLines} with no line to load`]);
    if (pk2.tickets) counts.push(["Picking lists (indent picking tickets)", dbs, pk2.tickets, pk2.lists,
      `${pk2.lines} lines (${pk2.allotted} ticket lines with the handheld's allotted quantity as available stock, the rest the picked quantity; ${pk2.merged} repeat picks of an indent line added up; ${pk2.lineNoIndent} ticket lines whose indent line was not loaded, ${pk2.noPart} with a part not in the part master, ${pk2.zero} with nothing picked); ` +
      `${pk2.split} tickets covering several indents split into one list per indent; ${pk2.cancelled} cancelled; ${pk2.noStn} shipped on an STN not loaded; ${pk2.noIndent} tickets with no loaded indent; ` +
      `${pk2.stnLines} STN lines linked to their picking line; ${pk2.open} handheld jobs (indent and CPO) open at the cutover listed, not loaded`]);
    for (const [db, [n, l, v]] of perDb) counts.push(["Indents history", db, n, l, `₦${money(v)} requested on the loaded lines`]);
    counts.push(["Indents history — lines (all databases)", dbs, "", st.lines,
      `${st.completed} completed, ${st.cancelled} cancelled, ${st.live} open (any age; ${st.waiting} branch indents still waiting for the supplier); ${st.answered} branch indents skipped (the supplier's order loaded instead); ` +
      `${st.noRoute} store not a branch, ${st.sameBranch} same branch, ${st.noLines} no usable line; ${st.lineNoPart} lines part not in master, ${st.lineZero} zero quantity, ` +
      `${st.oversupplied} supplied more than ordered (requested raised to supplied); ${st.jobLinked} lines linked to their job card (${st.jobMissing} job numbers not among the loaded job cards); ${st.stnLinked} links to the STNs that supplied them (${st.stnMissing} STN numbers on the lines not found among the loaded STNs)`]);
  }

  // ── 21. Customer orders history (CPO type C): executed, cancelled, or with nothing left to bill. Their counter-sale
  // lines link to them after this section (legacy csissue.OrderNo; table 31 review).
  if (ALL && sources.some((x) => existsSync(histFile(x, "c_heads")))) {
    for (const src of sources) {
      const heads = readH(src, "c_heads"), lines = groupBy(readH(src, "c_lines"), (l) => `${l.store}|${l.orderid}`);
      const st = { loaded: 0, noCustomer: 0, noLines: 0, lines: 0, noPart: 0, merged: 0, value: 0, billed: 0, zero: 0, overBilled: 0 };
      const orderRows: R[] = [], lineRows: R[] = [];
      for (const o of heads.sort((a, b) => String(a.orderdate).localeCompare(String(b.orderdate)))) {
        const cId = src.customerId.get(o.customer);
        if (!cId) { st.noCustomer++; add("Customer orders history — not loaded (customer not loaded)", `| ${src.db} | ${o.orderid} | ${o.orderdate} | ${o.customer} | ${o.custtype ?? ""} | ${money(o.amount ?? 0)} |`); continue; }
        const hs = String(o.status ?? "").toUpperCase();
        const id = randomUUID(), byPart = new Map<string, R>();
        for (const l of lines.get(`${o.store}|${o.orderid}`) ?? []) {
          const pid = pk(l);
          if (!pid) { st.noPart++; continue; }
          const ordered = rq(l.qtyordered ?? 0), legacyBilled = Math.max(0, rq(l.qtydelivered ?? 0)), billed = Math.min(ordered, legacyBilled);
          const ls_ = String(l.status ?? "").toUpperCase();
          // Listed, not silent (table 32 review): a line must order something and never bill more than ordered (database check).
          if (ordered <= 0) { st.zero++; add("Customer orders history — line not loaded", `| ${src.db} | ${o.orderid} | ${l.part} | ${l.partflag} | ordered quantity ${l.qtyordered ?? 0} |`); continue; }
          if (legacyBilled > ordered) { st.overBilled++; add("Customer orders history — billed more than ordered (billed capped)", `| ${src.db} | ${o.orderid} | ${l.part} | ${qty(ordered)} | ${qty(legacyBilled)} |`); }
          if (ls_ === "C" && ordered <= billed) add("Customer orders history — cancelled in legacy with nothing left to cancel", `| ${src.db} | ${o.orderid} | ${l.part} | ${qty(ordered)} | ${qty(legacyBilled)} | ${qty(l.cancelledqty ?? 0)} | ${s(l.cancelremark) ?? ""} |`);
          // Cancel details where something is left (legacy CancelDate / CancelBy / CancelRemark on C lines). A remainder
          // legacy never cancelled (line executed, or order closed or cancelled) is cancelled at the order's close, labelled.
          const rest = ordered - billed, realCancel = ls_ === "C" && l.canceldate && l.canceldate > "1901";
          const cancelInfo = rest > 0 ? {
            cancelledAt: lagos(realCancel ? l.canceldate : o.closedate ?? o.orderdate),
            cancelledById: ls_ === "C" ? madeBy(src, l.cancelby, "Customer order line cancellations") : null,
            cancelRemark: s(l.cancelremark) ?? (ls_ === "C" ? null : `${qty(rest)} not billed when legacy ${ls_ === "E" ? "closed the line" : hs === "C" ? "cancelled the order" : "closed the order"} (set by the data migration)`),
          } : { cancelledAt: null, cancelledById: null, cancelRemark: null };
          const prev = byPart.get(pid);
          if (prev) {
            st.merged++; prev.orderedQuantity = rq(prev.orderedQuantity + ordered); prev.billedQuantity = rq(prev.billedQuantity + billed); prev.cancelledQuantity = rq(prev.orderedQuantity - prev.billedQuantity);
            prev.amount = r2(prev.amount + ordered * (l.retailrate ?? 0)); if (rest > 0) Object.assign(prev, cancelInfo); continue;
          }
          byPart.set(pid, {
            id: randomUUID(), orderId: id, partId: pid, orderedQuantity: ordered, billedQuantity: billed, cancelledQuantity: rest, pickedQuantity: 0, retailRate: l.retailrate ?? 0,
            amount: r2(ordered * (l.retailrate ?? 0)), ...cancelInfo, createdAt: lagos(o.orderdate),
          });
        }
        const ls = [...byPart.values()];
        if (!ls.length) { st.noLines++; continue; }
        const billedQ = ls.reduce((a, l) => a + l.billedQuantity, 0);
        const status = hs === "C" || billedQ === 0 ? "CANCELLED" : ls.every((l) => l.billedQuantity === l.orderedQuantity) ? "BILLED" : "PARTLY_BILLED";
        const closed = lagos(o.closedate ?? o.orderdate, "17:00");
        orderRows.push({
          id, cpoNumber: number("Customer order", src, String(o.orderid), true), branchId: branchOf(src, o.store) ?? homeId(src), customerId: cId, customerRefNo: s(o.referenceno),
          customerRefDate: o.customerrefdate ? lagos(o.customerrefdate) : null, orderDate: lagos(o.orderdate), validTill: o.validdate ? lagos(o.validdate) : null, status,
          remarks: s(o.remarks),
          totalQuantity: ls.reduce((a, l) => a + l.orderedQuantity, 0), totalAmount: o.amount ?? r2(ls.reduce((a, l) => a + l.amount, 0)), createdById: madeBy(src, o.userid, "Customer orders (history)"),
          closedAt: status === "CANCELLED" ? null : closed, cancelledAt: status === "CANCELLED" ? closed : null,
          cancelRemark: status === "CANCELLED" ? s(o.cancelremark) : null,
          createdAt: lagos(o.orderdate),
        });
        lineRows.push(...ls);
        cpoByLegacy.set(`${src.db}|${clean(o.store).toUpperCase()}|${String(o.orderid).trim()}`, id);
        st.loaded++; st.lines += ls.length; st.value += ls.reduce((a, l) => a + l.amount, 0); st.billed += ls.reduce((a, l) => a + l.billedQuantity * l.retailRate, 0);
      }
      for (const c of chunk(orderRows, 1000)) await prisma.customerOrder.createMany({ data: c as any });
      for (const c of chunk(lineRows, 2000)) await prisma.customerOrderLine.createMany({ data: c as any });
      if (heads.length) counts.push(["Customer orders history (CPO type C)", src.db, heads.length, st.loaded,
        `₦${money(st.value)} ordered, ₦${money(st.billed)} billed; ${st.lines} lines (${st.merged} same-part lines merged, ${st.noPart} part not in master, ${st.zero} ordered 0, ${st.overBilled} billed more than ordered: capped); ${st.noCustomer} customer not loaded, ${st.noLines} no usable line`]);
    }
  }

  // Counter-sale invoice lines → the customer order line they billed (table 31 review, 2026-12-23). Legacy names the
  // order on each counter-sale line (csissue.OrderNo, order type C: KP 313 lines, CPD 23,862); the order line is the
  // order's line of the same part, else of the part ordered (csissue.partordered: CPD 960 substitutes). Cancelled bills
  // are not linked.
  if (cpoSaleLines.length) {
    const orderLineOf = new Map((await prisma.customerOrderLine.findMany({ select: { id: true, orderId: true, partId: true } })).map((l) => [`${l.orderId}|${l.partId}`, l.id]));
    const pairs: string[] = [];
    let noOrder = 0, noLine = 0, subst = 0;
    for (const x of cpoSaleLines) {
      const oid = cpoByLegacy.get(x.key);
      if (!oid) { noOrder++; continue; }
      // The order line of the part billed, else (a substitute billed) of the part the order asked for.
      const lid = orderLineOf.get(`${oid}|${x.partId}`) ?? (x.orderedPartId ? orderLineOf.get(`${oid}|${x.orderedPartId}`) : undefined);
      if (!lid) { noLine++; continue; }
      if (!orderLineOf.has(`${oid}|${x.partId}`)) subst++;
      pairs.push(`('${x.lineId}', '${lid}')`);
    }
    for (const c of chunk(pairs, 5000)) await prisma.$executeRawUnsafe(`UPDATE "InvoiceLine" AS l SET "customerOrderLineId" = v.ol FROM (VALUES ${c.join(",")}) AS v(il, ol) WHERE l.id = v.il`);
    counts.push(["Counter-sale lines linked to their customer order line", sources.map((x) => x.db).join(", "), cpoSaleLines.length, pairs.length,
      `legacy csissue.OrderNo on the sale line (${subst} substitutes linked to the line of the part ordered); ${noOrder} name an order not loaded, ${noLine} a part not on the order (left unlinked)`]);
  }

  // ── 22. Estimates history: every estimate section 11 does not load. Converted ones link to their job card;
  // review status LEGACY (no approval trail). Status: Approved (converted), Cancelled, or Closed (never converted).
  if (ALL && sources.some((x) => existsSync(histFile(x, "e_est")))) {
    for (const src of sources) {
      const ests = readH(src, "e_est");
      if (!ests.length) continue;
      const [pBy, lBy, tBy] = ["e_parts", "e_labour", "e_troubles"].map((n) => groupBy(readH(src, n), (r) => String(r.estimate)));
      const st = { loaded: 0, converted: 0, jobMissing: 0, cancelled: 0, closed: 0, noVehicle: 0, lines: 0, noPart: 0, value: 0 };
      const estRows: R[] = [], lineRows: R[] = [];
      for (const e of ests) {
        const id = randomUUID(), vin = String(e.chassis ?? "").toUpperCase();
        const job = s(e.job);
        const jobId = job ? legacyJob.get(`${src.db}|J|${job}`) ?? null : null;
        const cancelled = !["0", "N", ""].includes(String(e.cancelled ?? "0").trim().toUpperCase());
        const status = cancelled ? "Cancelled" : job ? "Approved" : "Closed";
        if (job && !jobId) { st.jobMissing++; add("Estimates history — job card not loaded (estimate loaded without the link)", `| ${src.db} | ${e.estimate} | ${job} |`); }
        if (cancelled) st.cancelled++; else if (job) st.converted++; else st.closed++;
        let order = 0;
        for (const t of tBy.get(String(e.estimate)) ?? []) lineRows.push({ id: randomUUID(), estimateId: id, type: "COMPLAINT", description: s(t.troubledesc) ?? s(t.trouble) ?? "Complaint", quantity: 1, rate: 0, amount: 0, sortOrder: order++ });
        const est = legacyEstimateLines(e, pBy.get(String(e.estimate)) ?? [], lBy.get(String(e.estimate)) ?? [], (p) => {
          const pid = pk(p);
          if (!pid) st.noPart++;
          return { referenceId: pid ?? null, partSource: s(p.partflag), description: pid ? partName.get(pid)! : String(p.part) };
        });
        estHow.set(est.how, (estHow.get(est.how) ?? 0) + 1);
        if (est.how === "difference") add("Estimates — legacy total does not follow its lines (difference line added)", `| ${src.db} | ${e.estimate} | ${e.estimatedate} | ${money(est.net)} | ${money(est.linesTotal)} | ${money(est.diff)} |`);
        for (const l of est.lines) lineRows.push({ id: randomUUID(), estimateId: id, ...l, sortOrder: order++ });
        const vehicle = vehicleId.get(vin) ?? null;
        if (!vehicle) st.noVehicle++;
        estRows.push({
          id, estimateNumber: number("Estimate", src, String(e.estimate), true), estimateDate: lagos(e.estimatedate), branchId: homeId(src), vehicleId: vehicle, customerId: ownerOf.get(vin) ?? null,
          jobCardId: jobId, reviewStatus: "LEGACY", description: s(tBy.get(String(e.estimate))?.[0]?.troubledesc) ?? `${s(e.service) ?? "Workshop"} estimate`, amount: est.amount, vatRate: est.vatRate, status,
          remarks: details(s(e.remarks), loginName(src, e.userid) && `Prepared by ${loginName(src, e.userid)}`),
          createdAt: lagos(e.estimatedate),
        });
        st.loaded++; st.value += est.net;
        estByLegacy.set(`${src.db}|${e.estimate}`, { id, jobId, cancelled });
      }
      for (const c of chunk(estRows, 1000)) await prisma.estimate.createMany({ data: c as any });
      for (const c of chunk(lineRows, 5000)) await prisma.estimateLine.createMany({ data: c as any });
      st.lines = lineRows.length;
      counts.push(["Estimates history", src.db, ests.length, st.loaded,
        `₦${money(st.value)}; ${st.converted} converted (linked to the job card; ${st.jobMissing} job not loaded), ${st.closed} never converted (Closed), ${st.cancelled} cancelled; ${st.lines} lines (${st.noPart} parts not in master, loaded by number); ${st.noVehicle} vehicle not loaded`]);
    }
  }

  // ── 22b. Estimate ↔ job link-up. A job card that names an estimate (Job.EstimateNo / estimate) gets it when the
  // estimate itself names no job; an estimate that names another job keeps that one (listed). Then each job card's
  // estimates are numbered as revisions in date order, so the job card shows the latest (the app shows the highest
  // version) and keeps the earlier ones. ──
  {
    const st = { named: 0, already: 0, linked: 0, otherJob: 0, missing: 0, cancelled: 0 };
    const missingByDb = new Map<string, number>();
    for (const r of jobNamesEst) {
      st.named++;
      const e = estByLegacy.get(`${r.db}|${r.est}`);
      if (!e) { st.missing++; missingByDb.set(r.db, (missingByDb.get(r.db) ?? 0) + 1); continue; }
      if (e.jobId === r.jobId) { st.already++; continue; }
      if (e.jobId) { st.otherJob++; add("Estimates — job card names an estimate linked to another job (kept on that job)", `| ${r.db} | ${r.job} | ${r.est} |`); continue; }
      await prisma.estimate.update({ where: { id: e.id }, data: { jobCardId: r.jobId, ...(e.cancelled ? {} : { status: "Approved" }) } });
      e.jobId = r.jobId; st.linked++; if (e.cancelled) st.cancelled++;
    }
    const versioned: number = await prisma.$executeRawUnsafe(`UPDATE "Estimate" e SET version = x.rn FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY "jobCardId" ORDER BY "estimateDate", "createdAt", "estimateNumber") rn FROM "Estimate" WHERE "jobCardId" IS NOT NULL) x WHERE x.id = e.id AND e.version <> x.rn`);
    const per: R[] = await prisma.$queryRawUnsafe(`SELECT COUNT(*)::int jobs, COUNT(*) FILTER (WHERE n > 1)::int multi FROM (SELECT "jobCardId", COUNT(*) n FROM "Estimate" WHERE "jobCardId" IS NOT NULL GROUP BY 1) x`);
    counts.push(["Estimates — linked to their job cards", dbs, st.named, st.already + st.linked, `${st.named} job cards name an estimate in legacy: ${st.already} already linked from the estimate's side, ${st.linked} linked here (the estimate named no job${st.cancelled ? `; ${st.cancelled} of them cancelled in legacy, kept cancelled` : ""}), ${st.otherJob} name an estimate linked to another job (listed), ${st.missing} name an estimate no longer in legacy (${[...missingByDb].map(([d, n]) => `${d} ${n}`).join(", ")}). ${per[0].jobs} job cards now have an estimate, ${per[0].multi} of them more than one (numbered as revisions by date; ${versioned} renumbered)`]);
  }

  // ── 23. Stock adjustment notes (SAN) history: one ADJUSTMENT stock transaction per line, signed (A adds, S subtracts),
  // dated the SAN date, for the stock adjustment register and parts reports. Record only: stock is not changed (the
  // opening stock at the cutover already includes them). Cancelled SANs are not loaded.
  if (ALL && sources.some((x) => existsSync(histFile(x, "a_san")))) {
    for (const src of sources) {
      const heads = readH(src, "a_san");
      if (!heads.length) continue;
      const lines = groupBy(readH(src, "a_san_lines"), (l) => `${l.store}|${l.t}|${l.san}`);
      const st = { loaded: 0, cancelled: 0, noBranch: 0, lines: 0, noPart: 0, fraction: 0, add: 0, sub: 0, addValue: 0, subValue: 0 };
      const rows: R[] = [];
      for (const h of heads) {
        if (h.cancelled) { st.cancelled++; continue; }
        const branchId = branchOf(src, h.store);
        if (!branchId) { st.noBranch++; add("Stock adjustments history — not loaded (store not a branch)", `| ${src.db} | ${h.t} ${h.san} | ${h.sandate} | ${h.store} |`); continue; }
        const sign = String(h.t).toUpperCase() === "S" ? -1 : 1;
        const sanBy = madeBy(src, h.userid, "Stock adjustment notes (SAN)");
        for (const l of lines.get(`${h.store}|${h.t}|${h.san}`) ?? []) {
          const pid = pk(l);
          if (!pid) { st.noPart++; add("Stock adjustments history — line not loaded (part not in the part master)", `| ${src.db} | ${h.t} ${h.san} | ${l.part} | ${l.partflag} | ${qty(l.qty ?? 0)} |`); continue; }
          const q = rq(l.qty ?? 0);
          if (q !== (l.qty ?? 0)) st.fraction++;
          if (q === 0) continue;
          rows.push({
            id: randomUUID(), branchId, partId: pid, type: "ADJUSTMENT", quantity: sign * q, referenceId: `LEGACY-SAN-${src.db}-${h.store}-${h.t}-${h.san}`,
            rate: l.rate ?? null, notes: s(h.remarks),
            recordedById: sanBy, createdAt: lagos(h.sandate),
          });
          if (sign > 0) { st.add += q; st.addValue += l.amount ?? 0; } else { st.sub += q; st.subValue += l.amount ?? 0; }
          st.lines++;
        }
        st.loaded++;
      }
      for (const c of chunk(rows, 5000)) await prisma.stockTransaction.createMany({ data: c as any });
      for (const r of rows) if (stockBranches.has(r.branchId)) { const k = `${r.branchId}|${r.partId}`; preNet.set(k, (preNet.get(k) ?? 0) + r.quantity); }
      counts.push(["Stock adjustment notes history (SAN)", src.db, heads.length, st.loaded,
        `${st.lines} lines: +${st.add} units (₦${money(st.addValue)}), −${st.sub} units (₦${money(st.subValue)}); ${st.cancelled} cancelled not loaded, ${st.noBranch} store not a branch, ${st.noPart} lines part not in master, ${st.fraction} fractional quantities rounded; stock not changed`]);
    }
  }

  // ── 25. Cases and packing lists of the history STNs (legacy CaseHeader CB / PB with CaseDetail) and of the history
  // counter sales (CC / PC, CPD 2011 to March 2024). A case's lines point at the STN or bill lines of the same part;
  // the document's packing list (one per STN or bill) gathers its cases. Counter-sale case and packing numbers get a
  // CS prefix, as the bills do: legacy reused every CC number for a CB case.
  if (ALL && sources.some((x) => existsSync(histFile(x, "k_heads")))) {
    // Legacy DispMode (table 23 review, 2026-12-22): 1 = by road (KP's transit screen wrote "BY ROAD" for CPD's code-1 packing
    // lists, 628 of 637; 9,140 of 10,287 STNs say road), 3 = by courier (7,772 of 9,637 STNs say courier). 0 and 2 (CPD 191 / 24)
    // match no one mode: left blank, the code kept in the remarks.
    const dispatchMode = (m: any) => ({ "1": "ROAD", "3": "COURIER" } as Record<string, string>)[String(m ?? "").trim()] ?? null;
    const dispCode = (m: any) => (s(m) && !dispatchMode(m) ? `Legacy dispatch mode code ${s(m)}` : null);
    // Packing time: PackingTime holds the time on 1899-12-30 (CPD 20,582 of 20,586); else the default hour.
    const packAt = (h: R, hm: string) => lagos(h.casedate, /^\d{2}:\d{2}/.test(String(h.packtime ?? "")) && String(h.packtime).slice(0, 5) !== "00:00" ? String(h.packtime).slice(0, 5) : hm);
    const gpUsed = new Set<string>();
    for (const src of sources) {
      const heads = readH(src, "k_heads");
      if (!heads.length) continue;
      // Per store: KP has case CB 2012000001 at both A and QS (table 21 review, 2026-12-22).
      const lines = groupBy(readH(src, "k_lines"), (l) => `${l.store}|${l.t}|${l.caseno}`);
      // A packing list whose header names no STN or bill takes it from a case it holds (CaseDetail PB / PC rows).
      const caseDoc = new Map<string, string>();
      for (const h of heads) if ((h.t === "CB" || h.t === "CC") && s(h.doc)) caseDoc.set(`${h.store}|${h.t}|${h.caseno}`, s(h.doc)!);
      const packDoc = new Map<string, string>();
      for (const k of readH(src, "k_packlinks")) {
        const doc = caseDoc.get(`${k.store}|${k.t === "PB" ? "CB" : "CC"}|${k.caseno}`), key = `${k.store}|${k.t}|${k.packid}`;
        if (doc && !packDoc.has(key)) packDoc.set(key, doc);
      }
      const docOf = (h: R) => s(h.doc) ?? ((h.t === "PB" || h.t === "PC") ? packDoc.get(`${h.store}|${h.t}|${h.caseno}`) ?? null : null);
      const st = { packing: 0, cases: 0, caseLines: 0, cancelled: 0, sale: 0, noStn: 0, dupPacking: 0, lineNoMatch: 0, gpClash: 0, exact: 0, docFromCase: 0 };
      const sc = { packing: 0, cases: 0, caseLines: 0, cancelled: 0, noSale: 0, dupPacking: 0, lineNoMatch: 0, gpClash: 0 };
      const packRows: R[] = [], caseRows: R[] = [], caseLines: R[] = [];
      const packOf = new Map<string, string>(); // STN id or counter sale id → packing list id
      const isPacking = (t: string) => t === "PB" || t === "PC";
      const sorted = heads.sort((a, b) => (isPacking(a.t) ? 0 : 1) - (isPacking(b.t) ? 0 : 1) || String(a.casedate).localeCompare(String(b.casedate)));
      for (const h of sorted) {
        if (h.t === "CC" || h.t === "PC") {
          const sale = csByLegacy.get(`${src.db}|${h.store}|${docOf(h)}`);
          if (!sale) { sc.noSale++; continue; }
          const at = h.casedate ? (h.t === "PC" ? packAt(h, "15:00") : lagos(h.casedate, "15:00")) : new Date();
          const cancelled = !!h.cancelled || sale.cancelled;
          if (h.t === "PC") {
            // A second packing list of the bill: the app has one per bill and a packing list must name its document
            // (PackingList_one_document), so its number, gate pass and waybill go in the first one's remarks (listed).
            const second = packOf.has(sale.csId);
            if (second) {
              sc.dupPacking++;
              const first = packRows.find((x) => x.id === packOf.get(sale.csId));
              if (first) first.remarks = details(first.remarks, `Second packing list CS${h.caseno} in legacy`, s(h.gatepass) && `gate pass ${s(h.gatepass)}`, s(h.waybill) && `waybill ${s(h.waybill)}`);
              add("Packing lists — second packing list of a document in legacy (kept in the first one's remarks)", `| ${src.db} | bill ${docOf(h)} | CS${h.caseno} | ${s(h.gatepass) ?? ""} | ${h.casedate ?? ""} |`);
              continue;
            }
            const id = randomUUID();
            const gp = s(h.gatepass), gate = gp && !gpUsed.has(gp) ? (gpUsed.add(gp), gp) : null;
            if (gp && !gate) sc.gpClash++;
            if (!second) packOf.set(sale.csId, id);
            packRows.push({
              id, packingNumber: number("Packing list", src, `CS${h.caseno}`, true), counterSaleId: second ? null : sale.csId, branchId: sale.branchId,
              status: cancelled ? "CANCELLED" : "DISPATCHED", dispatchMode: dispatchMode(h.dispmode), gatePassNumber: gate, waybillNumber: s(h.waybill), courierName: s(h.courier),
              consignmentWeight: h.weight || null, courierDate: h.courierdate && h.courierdate > "1900-01-01" ? lagos(h.courierdate) : null, packingDate: at, dispatchedAt: cancelled ? null : at,
              createdById: madeBy(src, h.userid, "Packing lists"),
              remarks: details(second && `Second packing list of bill ${docOf(h)} in legacy`, s(h.cancelremark), s(h.grno) && `GR ${s(h.grno)}`, dispCode(h.dispmode)),
              createdAt: at,
            });
            sc.packing++;
            continue;
          }
          const id = randomUUID();
          const byLine = new Map<string, number>();
          for (const l of lines.get(`${h.store}|CC|${h.caseno}`) ?? []) {
            if (l.cancelled) continue;
            const line = sale.lines.get(`${String(l.part).toUpperCase()}|${l.partflag}`), q = rq(l.qty ?? 0);
            if (!line || q <= 0) { sc.lineNoMatch++; continue; }
            byLine.set(line.id, rq((byLine.get(line.id) ?? 0) + q));
          }
          caseRows.push({ id, caseNumber: number("Case", src, `CS${h.caseno}`, true), counterSaleId: sale.csId, branchId: sale.branchId,
            status: cancelled ? "CANCELLED" : "DISPATCHED", packerName: s(h.packer), weight: null,
            totalQuantity: rq([...byLine.values()].reduce((a, q) => a + q, 0)), createdById: madeBy(src, h.userid, "Cases"), createdAt: at, _doc: sale.csId });
          for (const [invoiceLineId, quantity] of byLine) caseLines.push({ caseId: id, invoiceLineId, quantity });
          sc.cases++; sc.caseLines += byLine.size; if (cancelled) sc.cancelled++;
          continue;
        }
        if (h.t !== "CB" && h.t !== "PB") continue;
        // History STNs and those in transit at the cutover (table 21 review, 2026-12-22: the receiver's SRN marks the cases received).
        if (!s(h.doc) && docOf(h)) st.docFromCase++;
        const stnId = stnAnyByLegacy.get(`${src.db}|${h.store}|${docOf(h)}`);
        const stn = stnId ? stnInfo.get(stnId) : undefined;
        if (!stnId || !stn) { st.noStn++; continue; }
        const at = h.casedate ? (h.t === "PB" ? packAt(h, "09:00") : lagos(h.casedate, "09:00")) : stn.at;
        // Legacy never sets Cancelled; a cancelled STN cancels its packing list (as the app does) and its cases.
        const cancelled = !!h.cancelled || stn.status === "CANCELLED";
        if (h.t === "PB") {
          // A second packing list of the STN (CPD 2013): the app has one per STN and a packing list must name its document
          // (PackingList_one_document), so its number, gate pass and waybill go in the first one's remarks (listed).
          const second = packOf.has(stnId);
          if (second) {
            st.dupPacking++;
            const first = packRows.find((x) => x.id === packOf.get(stnId));
            if (first) first.remarks = details(first.remarks, `Second packing list ${h.caseno} in legacy`, s(h.gatepass) && `gate pass ${s(h.gatepass)}`, s(h.waybill) && `waybill ${s(h.waybill)}`);
            add("Packing lists — second packing list of a document in legacy (kept in the first one's remarks)", `| ${src.db} | STN ${docOf(h)} | ${h.caseno} | ${s(h.gatepass) ?? ""} | ${h.casedate ?? ""} |`);
            continue;
          }
          const id = randomUUID();
          const gp = s(h.gatepass), gate = gp && !gpUsed.has(gp) ? (gpUsed.add(gp), gp) : null;
          if (gp && !gate) st.gpClash++;
          if (!second) packOf.set(stnId, id);
          packRows.push({
            id, packingNumber: number("Packing list", src, String(h.caseno), true), stnId: second ? null : stnId, branchId: stn.branchId,
            status: cancelled ? "CANCELLED" : "DISPATCHED", dispatchMode: dispatchMode(h.dispmode), gatePassNumber: gate, waybillNumber: s(h.waybill), courierName: s(h.courier),
            consignmentWeight: h.weight || null, courierDate: h.courierdate && h.courierdate > "1900-01-01" ? lagos(h.courierdate) : null, packingDate: at, dispatchedAt: cancelled ? null : stn.at,
            createdById: madeBy(src, h.userid, "Packing lists"),
            remarks: details(second && `Second packing list of STN ${docOf(h)} in legacy`, s(h.cancelremark), s(h.grno) && `GR ${s(h.grno)}`, dispCode(h.dispmode)),
            createdAt: at,
          });
          st.packing++;
          continue;
        }
        const id = randomUUID();
        const byLine = new Map<string, number>();
        for (const l of lines.get(`${h.store}|CB|${h.caseno}`) ?? []) {
          if (l.cancelled) continue;
          // The exact STN line (order + part ordered), else the first line of the part (table 22 review, 2026-12-22).
          const exact = stn.exact.get(stnLineKey(l.part, l.partflag, l.orderno, l.partordered, l.flagordered));
          const lineId = exact ?? stn.lines.get(`${String(l.part).toUpperCase()}|${l.partflag}`), q = rq(l.qty ?? 0);
          if (!lineId || q <= 0) { st.lineNoMatch++; continue; }
          if (exact) st.exact++;
          byLine.set(lineId, (byLine.get(lineId) ?? 0) + q);
        }
        const status = cancelled ? "CANCELLED" : stn.status === "CANCELLED" ? "CANCELLED" : ["RECEIVED", "PARTIALLY_RECEIVED"].includes(stn.status) ? "RECEIVED" : "DISPATCHED";
        caseRows.push({ id, caseNumber: number("Case", src, String(h.caseno), true), stnId, branchId: stn.branchId, status, packerName: s(h.packer), weight: null,
          totalQuantity: [...byLine.values()].reduce((a, q) => a + q, 0), createdById: madeBy(src, h.userid, "Cases"), createdAt: at, _doc: stnId });
        for (const [stnLineId, quantity] of byLine) caseLines.push({ caseId: id, stnLineId, quantity });
        st.cases++; st.caseLines += byLine.size; if (cancelled) st.cancelled++;
      }
      for (const c of caseRows) { c.packingListId = packOf.get(c._doc) ?? null; delete c._doc; }
      for (const c of chunk(packRows, 1000)) await prisma.packingList.createMany({ data: c as any });
      for (const c of chunk(caseRows, 1000)) await prisma.transferCase.createMany({ data: c as any });
      for (const c of chunk(caseLines, 5000)) await prisma.transferCaseLine.createMany({ data: c as any });
      counts.push(["Cases and packing lists (STNs)", src.db, heads.length, st.cases + st.packing,
        `${st.cases} cases (${st.cancelled} cancelled; ${st.caseLines} lines, ${st.exact} legacy lines on their exact STN line by order and part ordered, the rest on the first line of the part; ${st.lineNoMatch} legacy lines whose part is not on the STN or with no quantity left out), ${st.packing} packing lists (${st.docFromCase} naming no STN, which their case gave; ${st.dupPacking} second packing lists of an STN kept in the first one's remarks (listed); ${st.gpClash} gate pass numbers already used left blank); ${st.noStn} whose STN was not loaded (unknown store, part not in the part master, or not an STN)`]);
      if (sc.cases + sc.packing + sc.noSale > 0) counts.push(["Cases and packing lists (counter sales)", src.db, sc.cases + sc.packing + sc.noSale + sc.dupPacking, sc.cases + sc.packing,
        `${sc.cases} cases CC (${sc.cancelled} cancelled; ${sc.caseLines} lines, ${sc.lineNoMatch} legacy lines whose part is not on the bill or with no quantity left out), ${sc.packing} packing lists PC (${sc.dupPacking} second packing lists of a bill kept in the first one's remarks (listed); ${sc.gpClash} gate pass numbers already used left blank); ${sc.noSale} whose bill was not loaded. Numbers prefixed CS`]);
    }
  }

  // ── 26. Challans (2026-12-14): the branch's consumable issues to cost-centre parties (legacy challanhead /
  // challandetail, e.g. diesel, petrol, gloves to "DANA WORKSHOP (CONSUMABLES)") and their returns (ChallanRetHead /
  // ChallanRetDetail), as the app's dispatch challans. Every challan loads; stock movements (ISSUED / RETURNED, as the
  // app writes them) only in the movement window, like the other documents. Without them the consumables opened
  // negative (live check 2026-12-14: diesel −51,398 against 60,946 out on challans). Legacy keeps each return twice
  // (qtyreturned on the challan line and the return tables): the return tables are used. Challan numbers repeat
  // between stores, so a challan from another store than the database's own gets the store code in front (QS…).
  // The gate pass comes from the shared gate pass series (job cards, STNs, counter sales): a number already used gets
  // the database label. Cancelled challans and lines are not loaded.
  if (ALL && sources.some((x) => existsSync(histFile(x, "ch_heads")))) {
    for (const src of sources) {
      const heads = readH(src, "ch_heads");
      if (!heads.length) continue;
      const home = src.home; // the database's own store (A): its challans keep their numbers
      const lines = groupBy(readH(src, "ch_lines"), (l) => `${l.store}|${l.challan}`);
      const st = { loaded: 0, cancelled: 0, noBranch: 0, noLines: 0, lines: 0, noPart: 0, qtyOut: 0, value: 0, rets: 0, retLines: 0, retNoMatch: 0, retQty: 0, noChallan: 0, placeholder: 0, standIn: 0, retAfterCutover: 0, lineRefs: 0 };
      const challanRows: R[] = [], lineRows: R[] = [];
      const byLegacy = new Map<string, { id: string; branchId: string; number: string; at: Date; userid: any; lines: Map<string, { id: string; partId: string; part: string; rate: number; out: number; legacyRet: number; row: R }> }>();
      for (const h of heads) {
        if (h.cancelled) { st.cancelled++; continue; }
        const branchId = branchOf(src, h.store);
        if (!branchId) { st.noBranch++; add("Challans — not loaded (store not a branch)", `| ${src.db} | ${h.store} | ${h.challan} | ${h.dt} |`); continue; }
        // When the challan was entered (challanhead.TRANTIME, table 43 review); 10:00 when entered on another day.
        const id = randomUUID(), { at, created } = stnTimes({ entered: h.entered, billdate: h.dt }, "10:00");
        const ls = new Map<string, { id: string; partId: string; part: string; rate: number; out: number; legacyRet: number; row: R }>();
        const refs: string[] = []; // order / ticket a line was issued against (challandetail OrderNo, Ticket; table 44 review)
        for (const l of lines.get(`${h.store}|${h.challan}`) ?? []) {
          if (l.cancelled) continue;
          const pid = pk(l), q = rq(l.qty ?? 0);
          if (!pid) { st.noPart++; add("Challans — line not loaded (part not in the part master)", `| ${src.db} | ${h.store} ${h.challan} | ${l.part} | ${l.partflag} | ${qty(l.qty ?? 0)} |`); continue; }
          if (q <= 0) continue;
          const key = `${String(l.part).toUpperCase()}|${l.partflag}`;
          const prev = ls.get(key);
          if (prev) { prev.out = rq(prev.out + q); prev.legacyRet = rq(prev.legacyRet + (l.returned ?? 0)); prev.row.quantity = prev.out; prev.row.amount = Math.round(prev.out * prev.rate * 100) / 100; }
          else {
            const lid = randomUUID(), row: R = { id: lid, challanId: id, partId: pid, quantity: q, returnedQuantity: 0, rate: l.rate ?? 0, amount: Math.round(q * (l.rate ?? 0) * 100) / 100 };
            ls.set(key, { id: lid, partId: pid, part: String(l.part), rate: l.rate ?? 0, out: q, legacyRet: rq(l.returned ?? 0), row }); lineRows.push(row);
          }
          for (const ref of [s(l.orderno) && `Order ${s(l.orderno)}`, s(l.lticket) && `Ticket ${s(l.lticket)}`]) if (ref && !refs.includes(ref)) refs.push(ref);
          move(branchId, pid, "ISSUED", -q, id, at, undefined, loginId(src, h.userid));
          st.lines++; st.qtyOut += q; st.value += q * (l.rate ?? 0);
        }
        if (!ls.size) { st.noLines++; continue; }
        let customerId = src.customerId.get(h.customer) ?? null;
        if (!customerId) { customerId = await placeholderFor(src, s(h.customer)); st.placeholder++; }
        const no = number("Challan", src, `${h.store === home ? "" : h.store}${h.challan}`, true);
        challanRows.push({
          id, challanNumber: no, branchId, customerId, challanDate: at, gatePassNumber: number("Gate pass", src, s(h.gatepass) ?? `CH${no}`, true),
          remarks: details(s(h.engineer) && `Engineer ${s(h.engineer)}`, s(h.machine) && `Machine ${s(h.machine)}`, s(h.ticket) && `Ticket ${s(h.ticket)}`, s(h.jobno) && `Job ${s(h.jobno)}`,
            s(h.transport) && `Transport: ${({ ROAD: "road", COURIER: "courier", AIR: "air", SEA: "sea", HAND_DELIVERY: "by hand" } as Record<string, string>)[stnTransport(h.transport) ?? ""] ?? s(h.transport)}`,
            ...refs.filter((r) => r !== (s(h.ticket) && `Ticket ${s(h.ticket)}`))),
          totalQuantity: rq([...ls.values()].reduce((a, l) => a + l.out, 0)), totalAmount: Math.round([...ls.values()].reduce((a, l) => a + l.out * l.rate, 0) * 100) / 100,
          createdById: madeBy(src, h.userid, "Challans"), createdAt: created,
        });
        byLegacy.set(`${h.store}|${h.challan}`, { id, branchId, number: no, at, userid: h.userid, lines: ls });
        if (refs.length) st.lineRefs++;
        st.loaded++;
      }
      // Returns, matched to their challan line by part.
      const retLines = groupBy(readH(src, "ch_ret_lines"), (l) => `${l.store}|${l.ret}`);
      const retRows: R[] = [], retLineRows: R[] = [], lateRet = new Map<string, number>();
      // Legacy return documents with no line (KP 2: 2018000003, 2022000001): their challan line holds the returned quantity
      // (qtyreturned), so the stand-in below takes the document's number, date and user (table 45 review).
      const emptyRet = new Map<string, { r: R; at: Date; created: Date }>();
      for (const r of readH(src, "ch_ret_heads")) {
        if (r.cancelled) continue;
        const ch = byLegacy.get(`${r.store}|${r.challan}`);
        // A return dated after the cutover had not happened at the cutover: not loaded, but it is part of the line's qtyreturned.
        if (lagos(r.dt, "15:00") > cutoverAt) {
          st.retAfterCutover++;
          for (const l of retLines.get(`${r.store}|${r.ret}`) ?? []) {
            const line = !l.cancelled && ch?.lines.get(`${String(l.part).toUpperCase()}|${l.partflag}`);
            if (line) lateRet.set(line.id, rq((lateRet.get(line.id) ?? 0) + (l.qty ?? 0)));
          }
          continue;
        }
        if (!ch) { st.noChallan++; add("Challan returns — not loaded (challan not loaded)", `| ${src.db} | ${r.store} | ${r.ret} | ${r.dt} | ${r.challan} |`); continue; }
        // When the return was entered (ChallanRetHead.TRANTIME, table 45 review); 15:00 when entered on another day.
        const id = randomUUID(), { at, created } = stnTimes({ entered: r.entered, billdate: r.dt }, "15:00");
        if (!(retLines.get(`${r.store}|${r.ret}`) ?? []).some((l) => !l.cancelled && (l.qty ?? 0) > 0)) {
          const key = `${r.store}|${r.challan}`;
          if (!emptyRet.has(key)) emptyRet.set(key, { r, at, created });
          else add("Challan returns — not loaded (return document with no line)", `| ${src.db} | ${r.store} | ${r.ret} | ${r.dt} | ${r.challan} |`);
          continue;
        }
        let tq = 0, ta = 0;
        for (const l of retLines.get(`${r.store}|${r.ret}`) ?? []) {
          if (l.cancelled) continue;
          const line = ch.lines.get(`${String(l.part).toUpperCase()}|${l.partflag}`), q = rq(l.qty ?? 0);
          if (!line || q <= 0) { if (q > 0) { st.retNoMatch++; add("Challan returns — line not loaded (part not on the challan)", `| ${src.db} | ${r.store} ${r.ret} | challan ${r.challan} | ${l.part} | ${l.partflag} | ${qty(l.qty ?? 0)} |`); } continue; }
          const row = lineRows.find((x) => x.id === line.id)!;
          row.returnedQuantity = rq(row.returnedQuantity + q);
          const amount = Math.round(q * line.rate * 100) / 100;
          retLineRows.push({ returnId: id, challanLineId: line.id, partId: line.partId, quantity: q, rate: line.rate, amount });
          move(ch.branchId, line.partId, "RETURNED", q, id, at, undefined, loginId(src, r.userid));
          tq += q; ta += amount; st.retLines++; st.retQty += q;
        }
        if (!tq) continue;
        retRows.push({ id, returnNumber: number("Challan return", src, `${r.store === home ? "" : r.store}${r.ret}`, true), challanId: ch.id, branchId: ch.branchId, returnDate: at,
          fullReturn: !!r.fullreturn, reason: null, totalQuantity: rq(tq), totalAmount: Math.round(ta * 100) / 100, createdById: madeBy(src, r.userid, "Challan returns"), createdAt: created });
        st.rets++;
      }
      // A line can show more returned than issued only if legacy did: keep legacy's figure, list it.
      // Legacy also keeps each return on the challan line (qtyreturned). A returned quantity with no return document behind it
      // (KP: 2 lines, 2018 and 2022) gets one stand-in return per challan, dated on the challan, labelled as generated by the
      // migration (table 44 review; as job part returns, section 15). Where the documents return more than the line says
      // (KP: 4 full returns whose line shows 1 or 3), the documents stand.
      for (const [key, ch] of byLegacy) {
        const short = [...ch.lines.values()].map((line) => ({ line, q: rq(line.legacyRet - line.row.returnedQuantity - (lateRet.get(line.id) ?? 0)) })).filter((x) => x.q > 0);
        const doc = emptyRet.get(key);
        emptyRet.delete(key);
        if (!short.length) { if (doc) add("Challan returns — not loaded (return document with no line)", `| ${src.db} | ${doc.r.store} | ${doc.r.ret} | ${doc.r.dt} | ${doc.r.challan} |`); continue; }
        const id = randomUUID(), at = doc?.at ?? ch.at;
        let tq = 0, ta = 0;
        for (const { line, q } of short) {
          line.row.returnedQuantity = rq(line.row.returnedQuantity + q);
          const amount = Math.round(q * line.rate * 100) / 100;
          retLineRows.push({ returnId: id, challanLineId: line.id, partId: line.partId, quantity: q, rate: line.rate, amount });
          move(ch.branchId, line.partId, "RETURNED", q, id, at, `Legacy challan return (${doc ? "document with no line" : "no document"}) ${ch.number}`, loginId(src, doc ? doc.r.userid : ch.userid));
          tq += q; ta += amount; st.retQty += q;
          add("Challan returns — returned quantity with no legacy return line (stand-in loaded)", `| ${src.db} | ${ch.number} | ${doc ? `${doc.r.store} ${doc.r.ret}` : "none"} | ${line.part} | ${qty(line.out)} | ${qty(line.legacyRet)} | ${qty(q)} |`);
        }
        const home2 = doc && doc.r.store === home;
        retRows.push({ id, returnNumber: number("Challan return", src, doc ? `${home2 ? "" : doc.r.store}${doc.r.ret}` : `SI${ch.number}`, true), challanId: ch.id, branchId: ch.branchId, returnDate: at,
          fullReturn: doc ? !!doc.r.fullreturn : [...ch.lines.values()].every((l) => l.row.returnedQuantity >= l.row.quantity),
          reason: doc ? "Legacy return document with no line: the quantity is the challan line's returned quantity; set by the data migration"
            : "Returned in legacy with no return document (the challan line's returned quantity); set by the data migration",
          totalQuantity: rq(tq), totalAmount: Math.round(ta * 100) / 100, createdById: doc ? madeBy(src, doc.r.userid, "Challan returns") : migrationUser, createdAt: doc?.created ?? ch.at });
        st.standIn++;
      }
      for (const { r } of emptyRet.values()) add("Challan returns — not loaded (return document with no line)", `| ${src.db} | ${r.store} | ${r.ret} | ${r.dt} | ${r.challan} |`);
      for (const row of lineRows) if (row.returnedQuantity > row.quantity) add("Challan returns — more returned than issued (as legacy)", `| ${src.db} | ${row.challanId} | ${row.quantity} | ${row.returnedQuantity} |`);
      for (const c of chunk(challanRows, 1000)) await prisma.dispatchChallan.createMany({ data: c as any });
      for (const c of chunk(lineRows, 5000)) await prisma.dispatchChallanLine.createMany({ data: c as any });
      for (const c of chunk(retRows, 1000)) await prisma.dispatchChallanReturn.createMany({ data: c as any });
      for (const c of chunk(retLineRows, 5000)) await prisma.dispatchChallanReturnLine.createMany({ data: c as any });
      counts.push(["Challans (consumable issues)", src.db, heads.length, st.loaded, `${st.cancelled} cancelled in legacy (not loaded), ${st.noLines} with no line to load, ${st.noBranch} with an unknown store; ${st.lines} lines, ${qty(st.qtyOut)} units, ₦${money(st.value)} at retail rate; ${st.noPart} lines with a part not in our part master left out; ${st.placeholder} to a party in no legacy customer table (placeholder customer). ${st.lineRefs} challans carry the order / ticket their lines were issued against in remarks. Returns: ${st.rets} (${st.retLines} lines; ${qty(st.retQty)} units with the stand-ins), ${st.standIn} stand-in returns for returned quantities on challan lines with no return line (on the legacy return document where one exists with no line, else numbered SI…), ${st.retAfterCutover} dated after the cutover not loaded, ${st.noChallan} whose challan was not loaded, ${st.retNoMatch} lines whose part is not on the challan. Stock movements for the last ${MOVE_MONTHS} months only (section 24)`]);
    }
  }

  // ── 25b. Indent status trail (TransferStatusHistory; table 18 review, 2026-12-22). Legacy keeps no status log, and
  // the indent page draws its progress bar from this trail, so a migrated indent showed no step done. Each migrated
  // indent gets one entry per stage it reached, dated by the legacy document that reached it: submitted (order date,
  // the requester), approved (the I order's entry, its clerk), picked (first picking list, as the app records it), STN created,
  // packed and dispatched (its first STN not cancelled and that STN's packing list), SRN created (first SRN not
  // cancelled), then received + completed (the completion date) or cancelled (the cancel date and reason). Entries
  // follow the app's stage order; legacy dates are kept as they are, even where a step was recorded out of order.
  if (ALL) {
    const trail = `
      WITH ind AS (SELECT i.* FROM "BranchIndent" i WHERE NOT EXISTS (SELECT 1 FROM "TransferStatusHistory" h WHERE h."indentId" = i."id")),
      stn AS (SELECT si."A" AS "indentId", s."id", s."stnNumber", s."documentDate", s."dispatchedAt", s."createdById", s."dispatchedById"
              FROM "_StnIndents" si JOIN "StockTransferNote" s ON s."id" = si."B" WHERE s."status" <> 'CANCELLED'),
      fs AS (SELECT DISTINCT ON ("indentId") * FROM stn ORDER BY "indentId", "documentDate", "stnNumber"),
      fp AS (SELECT DISTINCT ON (stn."indentId") stn."indentId", p."packingDate", p."createdById", p."packingNumber"
             FROM stn JOIN "PackingList" p ON p."stnId" = stn."id" ORDER BY stn."indentId", p."packingDate"),
      fr AS (SELECT DISTINCT ON (stn."indentId") stn."indentId", m."receiptDate", m."receivedById", m."mrnNumber"
             FROM stn JOIN "MaterialReceiptNote" m ON m."stnId" = stn."id" AND m."cancelledAt" IS NULL ORDER BY stn."indentId", m."receiptDate"),
      fk AS (SELECT DISTINCT ON ("indentId") "indentId", "createdAt", "createdById", "pickingNumber" FROM "PickingList" ORDER BY "indentId", "createdAt"),
      ev AS (
        SELECT i."id", 1 AS o, 'SUBMITTED' AS st, COALESCE(i."submittedAt", i."orderDate") AS at, i."requestedById" AS actor, NULL::text AS rem FROM ind i
        UNION ALL SELECT i."id", 2, 'APPROVED', i."approvedAt", i."approvedById", NULL FROM ind i WHERE i."approvedAt" IS NOT NULL
        UNION ALL SELECT i."id", 3, 'PICKED', k."createdAt", k."createdById", 'Picking list ' || k."pickingNumber" FROM ind i JOIN fk k ON k."indentId" = i."id"
        UNION ALL SELECT i."id", 4, 'STN_CREATED', s."documentDate", s."createdById", 'STN ' || s."stnNumber" FROM ind i JOIN fs s ON s."indentId" = i."id"
        UNION ALL SELECT i."id", 5, 'PACKED', p."packingDate", p."createdById", 'Packing list ' || p."packingNumber" FROM ind i JOIN fp p ON p."indentId" = i."id"
        UNION ALL SELECT i."id", 6, CASE WHEN i."status" = 'PARTLY_DISPATCHED' THEN 'PARTLY_DISPATCHED' ELSE 'DISPATCHED' END, COALESCE(s."dispatchedAt", s."documentDate"), s."dispatchedById", NULL
                  FROM ind i JOIN fs s ON s."indentId" = i."id"
        UNION ALL SELECT i."id", 7, 'MRN_CREATED', r."receiptDate", r."receivedById", 'SRN ' || r."mrnNumber" FROM ind i JOIN fr r ON r."indentId" = i."id"
        UNION ALL SELECT i."id", 8, 'RECEIVED', i."completedAt", NULL, NULL FROM ind i JOIN fs s ON s."indentId" = i."id" WHERE i."status" = 'COMPLETED' AND i."completedAt" IS NOT NULL
        UNION ALL SELECT i."id", 9, 'COMPLETED', i."completedAt", NULL, NULL FROM ind i WHERE i."status" = 'COMPLETED' AND i."completedAt" IS NOT NULL
        UNION ALL SELECT i."id", 9, 'CANCELLED', i."cancelledAt", i."cancelledById", i."cancellationReason" FROM ind i WHERE i."status" = 'CANCELLED' AND i."cancelledAt" IS NOT NULL
      )
      INSERT INTO "TransferStatusHistory" ("id", "indentId", "fromStatus", "toStatus", "actorId", "remarks", "createdAt")
      SELECT md5(random()::text || clock_timestamp()::text || ev."id" || ev.o)::uuid::text, ev."id",
             COALESCE(LAG(ev.st) OVER (PARTITION BY ev."id" ORDER BY ev.o), 'DRAFT')::"IndentStatus", ev.st::"IndentStatus", ev.actor, ev.rem, ev.at
      FROM ev WHERE ev.at IS NOT NULL`;
    const made = await prisma.$executeRawUnsafe(trail);
    const per = await prisma.$queryRawUnsafe<{ s: string; n: bigint }[]>(`SELECT "toStatus"::text AS s, COUNT(*) AS n FROM "TransferStatusHistory" GROUP BY 1 ORDER BY 1`);
    const indents = await prisma.branchIndent.count();
    counts.push(["Indent status trail (from legacy dates)", dbs, indents, made, per.map((r) => `${r.s} ${Number(r.n)}`).join(", ")]);
  }

  // ── 24. Stock movements of the last MOVE_MONTHS months (collected by sections 15–19), and one STOCKED opening
  // entry per stock holding at the window start: book stock at the cutover less the window's movements, i.e. the true
  // stock at the window start. Old SANs (section 23, before the window) are records for the SAN register and do NOT
  // reduce the opening: doing so produced ~2,900 false negative openings (e.g. −743 where the real stock was 21).
  // Stock reports absorb them as an untracked balance before their dates (only reports dated before the window see it).
  // Legacy movements not migrated as documents (unmatched SRNs, legacy posting faults) end up in it; challans are section 26's.
  if (ALL) {
    const net = new Map<string, number>();
    for (const m of moves) { const k = `${m.branchId}|${m.partId}`; net.set(k, (net.get(k) ?? 0) + m.quantity); }
    const keys = new Set([...bookStock.keys(), ...net.keys(), ...preNet.keys()]);
    const opening: R[] = [];
    let neg = 0, negQ = 0, zero = 0;
    const negatives: { branchId: string; partId: string; q: number; book: number; net: number }[] = [];
    for (const k of keys) {
      const [branchId, partId_] = k.split("|");
      const q = rq((bookStock.get(k) ?? 0) - (net.get(k) ?? 0));
      if (q === 0) { zero++; continue; }
      if (q < 0) { neg++; negQ += q; negatives.push({ branchId, partId: partId_, q, book: bookStock.get(k) ?? 0, net: net.get(k) ?? 0 }); }
      opening.push({ id: randomUUID(), branchId, partId: partId_, type: "STOCKED", quantity: q, referenceId: `MIGRATION-OPENING-${cutover}`, createdAt: moveSince,
        notes: null });
    }
    for (const c of chunk(opening, 5000)) await prisma.stockTransaction.createMany({ data: c as any });
    for (const c of chunk(moves, 5000)) await prisma.stockTransaction.createMany({ data: c as any });
    const label: Record<string, string> = { ISSUED: "issues (jobs + counter sales)", RETURNED: "sale returns", RECEIVED: "MRN receipts", VENDOR_RETURN: "MRN returns", TRANSFER_OUT: "STNs out", TRANSFER_IN: "SRNs in" };
    counts.push(["Stock movements (last 24 months)", dbs, "", moves.length,
      `${moveSince.toISOString().slice(0, 10)} to ${cutover}: ${[...moveStats].map(([t, x]) => `${label[t] ?? t} ${x.n} (${x.q > 0 ? "+" : ""}${x.q} units${x.fractions ? `, ${x.fractions} fractional rounded` : ""})`).join("; ")}`]);
    counts.push(["Opening entries (STOCKED, at the window start)", dbs, keys.size, opening.length,
      `one per stock holding so its movements add up to the book stock at ${cutover}; ${zero} need none; ${neg} negative (${rq(negQ)} units, listed: legacy's book stock is lower than its own movements imply)`]);
    // Legacy never lets stock go below zero, so a negative opening means legacy's book disagrees with its own
    // documents (seen: a year end that carried 0.0 forward from a closing 0.0999). Loaded as legacy has it.
    if (negatives.length) {
      const parts = new Map((await prisma.sparePart.findMany({ where: { id: { in: negatives.map((x) => x.partId) } }, select: { id: true, partNumber: true, partFlag: true, name: true } })).map((x) => [x.id, x]));
      const branches = new Map((await prisma.branch.findMany({ where: { id: { in: negatives.map((x) => x.branchId) } }, select: { id: true, code: true } })).map((x) => [x.id, x.code]));
      for (const x of negatives.sort((a, b) => a.q - b.q))
        add("Opening stock — negative at the window start (loaded as legacy has it)", `| ${branches.get(x.branchId) ?? ""} | ${parts.get(x.partId)?.partNumber ?? ""} (${parts.get(x.partId)?.partFlag ?? ""}) | ${parts.get(x.partId)?.name ?? ""} | ${rq(x.book)} | ${rq(x.net)} | ${x.q} |`);
    }
  }

  const estAll = [...estHow.values()].reduce((a, n) => a + n, 0);
  counts.push(["Estimates — amounts", dbs, estAll, estAll, `every estimate's total equals legacy's net amount: lines (parts, labour, service charge, discounts) + VAT as our app works it out + legacy's round-off on a 0% line. VAT found per estimate: ${[...estHow].map(([h, n]) => `${h} ${n}`).join(", ")} ("difference": legacy's total does not follow its own lines, the difference is a listed line)`]);
  // Job card staff, bay and team: how many job cards carry each, and the legacy codes that matched nothing.
  const jl: R[] = await prisma.$queryRawUnsafe(`SELECT (status IN ('IN_PROGRESS','READY')) AS open, COUNT(*)::int n, COUNT("serviceAdvisorId")::int adv, COUNT("technicianId")::int tech,
    COUNT("deliveryAdvisorId")::int del, COUNT("bayId")::int bay, COUNT("teamId")::int team FROM "JobCard" GROUP BY 1 ORDER BY 1 DESC`);
  for (const r of jl) counts.push([`Job cards — staff, bay and team linked (${r.open ? "open" : "history"})`, dbs, r.n, r.n, `advisor ${r.adv}, technician ${r.tech}, delivery advisor ${r.del}, bay ${r.bay}, team ${r.team} of ${r.n} job cards; legacy codes that match nothing are listed (field left empty, the code stays in the remarks)`]);
  for (const [field, m] of jobLinkMiss) for (const [code, n] of [...m].sort((a, b) => b[1] - a[1])) add("Job cards — legacy code that matches nothing (field left empty)", `| ${field} | ${code} | ${n} |`);
  // "Made by" (section 2c): per document type, how many records name their maker, and the logins that matched no one.
  for (const st of [...madeByStats.values()].sort((x, y) => x.doc.localeCompare(y.doc) || x.db.localeCompare(y.db))) {
    const missed = [...st.miss.values()].reduce((a, n) => a + n, 0);
    counts.push([`Made by — ${st.doc}`, st.db, st.total, st.matched, `maker from the legacy login (UserID → UserHead employee code → the employee's account): ${st.matched} linked, ${st.blank} with no login in legacy, ${missed} whose login matches no employee (${st.miss.size} logins, listed)`]);
    for (const [login, n] of [...st.miss].sort((x, y) => y[1] - x[1])) add("Made by — legacy login that matches no employee (field left empty)", `| ${st.doc} | ${st.db} | ${login} | ${loginWhy(st.db, login)} | ${n} |`);
  }
  for (const [k, n] of [...csExecMiss].sort((x, y) => y[1] - x[1])) { const [db, code] = k.split("|"); add("Counter sales — legacy sales executive that is no employee (executive left empty)", `| ${db} | ${code} | ${n} |`); }
  add("Notes and remarks — legacy text only", ["| Record | Our field | Filled from (legacy remarks first, then legacy details with plain labels; no generated wording, user 2026-12-14) |", "|---|---|---|",
    "| Service appointments | notes | servbook.complaint (empty on every legacy booking); Estimate: parts / labour amounts |",
    "| Job cards, open | remarks | Job.work1 (the Remarks box); Estimate: parts / labour / oil amounts |",
    "| Job cards, history | remarks | Job.work1; Gate pass; Booking |",
    "| Estimates | remarks | estimate.Remarks; Prepared by (no creator field) |",
    "| Job bills | notes, cancelRemark | Prepared by (no creator field); jobbill.CancelRemark |",
    "| Counter sales | invoice notes | countersale.Remarks; CPO; Job |",
    "| Receipts | notes, reference | rechead.remarks, Narration, Bank, Financer; reference = cheque/transfer ref for non-cheque modes |",
    "| MITs | remarks | Remarks + CancelRemark |",
    "| MRNs | remarks | PO; Job |",
    "| STNs, SRNs | remarks, cancellationReason | countersale.Remarks / CancelRemark |",
    "| SRNs with no STN | stnReference (required) | SRN Remarks, else \"Not recorded\" |",
    "| Indents | remarks, cancellationReason, line remarks, line cancelRemark | CUSTOMERORDERHEAD remarks / CancelRemark; line STN number and CancelRemark |",
    "| Customer orders | remarks, cancelRemark | remarks / CancelRemark |",
    "| Stock adjustments (SAN) | notes | StockAdjustHead.Remarks |",
    "| Packing lists | remarks | CaseHeader.CancelRemark; GR |",
    "| Challans | remarks | Engineer; Machine; Ticket; Job; Transport (legacy challanhead has no remarks column) |",
    "| Sale returns, MRN returns, part issues, job card lines, stock movements, opening balances | — | legacy has no remarks: left empty |"].join("\n"));
  add("Made by — records with no user field (maker in the notes as Prepared by)", ["| Record | Legacy column | Why |", "|---|---|---|",
    "| Estimates (open and history) | estimate.UserID | Estimate has only reviewedById (the reviewer), no creator: remarks say Prepared by |",
    "| Job bills and counter-sale bills (Invoice) | jobbill.UserID, countersale.UserID | Invoice has serviceAdvisorId, cancelledById and tallyPostedById, no creator: job bill notes say Prepared by; a counter sale's maker shows as its sales executive only when legacy names no executive |"].join("\n"));

  // ── 26b. Stock takes (2026-12-23, table 47 review; user decision: all legacy history). One stock take per legacy batch
  // (PSTBatchHead; TranType S = stock audit), the app's unit (batch number = the count). Its count document(s)
  // (PhysicalStockHead, the PST document; KP 2 and CPD 6 batches have two) set the status: L locked → CONFIRMED (an audit:
  // COMPLETED, audits never confirm); legacy posted no stock adjustment from a count after 2012 (PSTADJUSTMENT), so a
  // locked count without one says so in its remarks. Counts left open in legacy close, labelled (user decision 2026-12-23):
  // M completed but never locked → CONFIRMED, A active → CANCELLED, so nothing holds parts or freezes stock at go-live.
  // A count on a cancelled batch (CPD RE 2020) is cancelled; a locked count on a cancelled batch (KP 2024 annual) stands.
  // A batch with no count takes its own status. Lines, sheets and counts: tables 48–50 (stockTakeOf / stockDocOf). ──
  const stockTakeOf = new Map<string, { id: string; branchId: string; at: Date; status: string }>(); // `${db}|${store}|${trantype}|${batch}`
  const stockDocOf = new Map<string, string>(); // `${db}|${store}|${trantype}|${doc}` → stock take id
  const stockSheetOf = new Map<string, { id: string; stockTakeId: string }>(); // `${db}|${store}|${trantype}|${download}`
  if (ALL && sources.some((x) => existsSync(histFile(x, "st_batches")))) {
    // A legacy datetime "yyyy-mm-dd hh:mm:ss"; midnight (no time taken) gets the default.
    const at19 = (v: any, def: string) => (v ? lagosAt(String(v).slice(0, 10), String(v).slice(11, 16), def) : null);
    const binLink = new Map<string, string>(); // bin history key → stock take id
    for (const src of sources) {
      const batches = readH(src, "st_batches");
      if (!batches.length) continue;
      const home = src.home;
      const docs = groupBy(readH(src, "st_docs"), (d) => `${clean(d.store)}|${d.trantype}|${d.batch}`);
      const adjusted = new Set(readH(src, "st_adjusted").map((a) => `${clean(a.store)}|${a.trantype}|${a.doc}`));
      const binUpd = groupBy(readH(src, "st_binupd"), (u) => `${clean(u.store)}|${u.trantype}|${u.doc}`);
      // Legacy Auditormast names no audit: KP's 3 auditors were set up on the day of its one audit (22 March 2012).
      const auditors = readH(src, "st_auditors").filter((a) => !a.cancelled).map((a) => s(a.name)).filter(Boolean).join(", ") || null;
      const st = { loaded: 0, noBranch: 0, active: 0, completed: 0, confirmed: 0, cancelled: 0, leftOpen: 0, audits: 0, counted: 0, twoDocs: 0, noAdjust: 0, binsUpdated: 0, odd: 0 };
      const rows: R[] = [];
      for (const b of batches.sort((x, y) => String(x.dt).localeCompare(String(y.dt)))) {
        const store = clean(b.store), tt = String(b.trantype ?? "").trim().toUpperCase();
        const branchId = branchOf(src, store);
        if (!branchId) { st.noBranch++; add("Stock takes — not loaded (store not a branch)", `| ${src.db} | ${store} | ${tt} | ${b.batch} | ${b.dt} |`); continue; }
        const ds = (docs.get(`${store}|${b.trantype}|${b.batch}`) ?? []).sort((x, y) => String(x.dt).localeCompare(String(y.dt)));
        const doc = ds[ds.length - 1], audit = tt === "S";
        const bs = String(b.status ?? "").trim().toUpperCase();
        let code = String((doc ?? b).status ?? "").trim().toUpperCase();
        if (bs === "C" && code === "A") code = "C";
        if (!["A", "M", "L", "C"].includes(code)) { st.odd++; add("Stock takes — unknown legacy status (loaded as cancelled)", `| ${src.db} | ${store} | ${b.batch} | ${code} |`); code = "C"; }
        const id = randomUUID(), createdAt = at19(b.dt, "09:00")!;
        const by = (v: any) => madeBy(src, v, "Stock takes");
        const statusAt = at19((doc ?? b).statusdt, "17:00"), statusBy = by((doc ?? b).statusby);
        const r: R = {
          id, batchNumber: number("Stock take", src, `${store === home ? "" : store}${s(b.batch)}`, true), branchId,
          type: audit ? "AUDIT" : String(b.psttype ?? "").trim().toUpperCase() === "A" ? "ANNUAL" : "PERPETUAL",
          auditLevel: audit ? ({ "1": "INTERNAL", "2": "AUDIT_HEAD", "3": "VISITING_MANAGEMENT" } as Record<string, string>)[String(b.psttype ?? "").trim()] ?? null : null,
          auditors: audit ? auditors : null,
          createdById: by(b.userid), createdAt,
        };
        const notes: any[] = [
          ds.length && `Legacy PST document ${ds.map((d) => `${s(d.doc)} (${String(d.dt).slice(0, 10)})`).join(", ")}`,
          ds.some((d) => d.hhdc) && "counted with the handheld",
          ...ds.map((d) => s(d.remarks)),
          b.xlupload && "parts loaded from an Excel file (legacy XLS upload)",
        ];
        if (code === "L") {
          r.status = audit ? "COMPLETED" : "CONFIRMED";
          r.completedAt = statusAt ?? createdAt; r.completedById = statusBy;
          if (!audit) {
            r.confirmedAt = at19(doc?.sedt, "17:00") ?? statusAt ?? createdAt; r.confirmedById = doc?.seby ? by(doc.seby) : statusBy;
            if (!ds.length) notes.push("Locked in legacy with no count");
            else if (!ds.some((d) => adjusted.has(`${store}|${b.trantype}|${d.doc}`))) { notes.push("Locked in legacy without posting stock adjustments"); st.noAdjust++; }
          }
          st[audit ? "completed" : "confirmed"]++;
        } else if (code === "M") {
          r.status = audit ? "COMPLETED" : "CONFIRMED";
          r.completedAt = statusAt ?? createdAt; r.completedById = statusBy;
          if (!audit) { r.confirmedAt = cutoverAt; r.confirmedById = migrationUser; }
          notes.push("Left open in legacy (completed, never locked); closed by the data migration");
          st.leftOpen++; st[audit ? "completed" : "confirmed"]++;
        } else if (code === "A") {
          r.status = "CANCELLED"; r.cancelledAt = cutoverAt; r.cancelledById = migrationUser;
          r.cancelRemark = "Left open in legacy (active); closed by the data migration";
          st.leftOpen++; st.cancelled++;
        } else {
          r.status = "CANCELLED"; r.cancelledAt = at19(b.statusdt, "17:00") ?? createdAt; r.cancelledById = by(b.statusby);
          r.cancelRemark = s(b.cancelremarks) ?? "Cancelled in legacy (no reason recorded)";
          st.cancelled++;
        }
        r.remarks = details(...notes);
        const upd = ds.flatMap((d) => binUpd.get(`${store}|${b.trantype}|${d.doc}`) ?? []);
        if (upd.length) { r.binsUpdatedAt = at19(upd.map((u) => String(u.dt)).sort().pop(), "17:00"); st.binsUpdated++; }
        for (const u of upd) binLink.set(`${src.db}|${store}|${histPartKey(u.part, u.partflag)}|${String(u.dt).slice(0, 10)}`, id);
        r.updatedAt = [r.createdAt, r.completedAt, r.confirmedAt, r.cancelledAt, r.binsUpdatedAt, ...ds.map((d) => at19(d.lastdt, "17:00"))]
          .filter((x): x is Date => x instanceof Date && x <= cutoverAt).sort((x, y) => +y - +x)[0] ?? createdAt;
        rows.push(r);
        stockTakeOf.set(`${src.db}|${store}|${b.trantype}|${b.batch}`, { id, branchId, at: createdAt, status: r.status });
        for (const d of ds) stockDocOf.set(`${src.db}|${store}|${b.trantype}|${d.doc}`, id);
        if (audit) st.audits++;
        if (ds.length) st.counted++;
        if (ds.length > 1) st.twoDocs++;
        st.loaded++;
      }
      // Count documents whose batch was not loaded (none in KP / CPD).
      for (const [k, ds] of docs) if (!stockTakeOf.has(`${src.db}|${k}`)) for (const d of ds) add("Stock takes — count document not loaded (batch not loaded)", `| ${src.db} | ${d.store} | ${d.doc} | batch ${d.batch} | ${d.dt} |`);
      for (const c of chunk(rows, 1000)) await prisma.stockTake.createMany({ data: c as any });
      // Count sheets (PSTDownloadHEAD, the handheld downloads; table 48 review). Legacy downloaded every sheet to the handheld;
      // P = a part range, B = a bin range, M = parts picked one by one. A sheet neither uploaded nor cancelled (on a stock take
      // that is closed) loads as legacy left it: the handheld lists only sheets of ACTIVE stock takes. Legacy names who
      // cancelled a sheet (no field): in the cancel remark.
      const sheets = readH(src, "st_sheets");
      const ss = { loaded: 0, noTake: 0, uploaded: 0, cancelled: 0, open: 0, both: 0 };
      const sheetRows: R[] = [];
      for (const h of sheets.sort((x, y) => String(x.dt).localeCompare(String(y.dt)))) {
        const store = clean(h.store);
        const take = stockTakeOf.get(`${src.db}|${store}|${h.trantype}|${h.batch}`);
        if (!take) { ss.noTake++; add("Stock take sheets — not loaded (stock take not loaded)", `| ${src.db} | ${store} | ${h.sheet} | batch ${h.batch} | ${h.dt} |`); continue; }
        const on = String(h.sheeton ?? "").trim().toUpperCase(), range = (w: string) => `${w} ${s(h.pfrom) ?? "…"} to ${s(h.pto) ?? "…"}`;
        const id = randomUUID(), uploadedAt = at19(h.uploaddt, "17:00"), cancelledAt = at19(h.canceldt, "17:00");
        sheetRows.push({
          id, sheetNumber: number("Stock take sheet", src, `${store === home ? "" : store}${s(h.sheet)}`, true), stockTakeId: take.id,
          checkerId: staffOf(src, h.checker, "Stock take sheet checker"),
          criteria: details(on === "B" ? range("Bins") : on === "P" ? range("Parts") : on === "M" ? "Parts picked one by one" : s(h.pfrom) && range("Range"),
            s(h.parttype) && `part type ${s(h.parttype)}`, s(h.source) && `source ${s(h.source)}`, s(h.category) && `category ${s(h.category)}`, h.withstock && "only parts with stock"),
          showSystemStock: !!h.showstock, lineCount: Number(h.parts) || 0, countedCount: uploadedAt ? Number(h.uploaded) || 0 : null,
          issuedById: madeBy(src, h.downloadby, "Stock take sheets"), issuedAt: at19(h.dt, "09:00") ?? take.at,
          uploadedAt, uploadedById: uploadedAt ? madeBy(src, h.uploadby, "Stock take sheets") : null,
          cancelledAt, cancelRemark: cancelledAt ? details(s(h.cancelremarks), s(h.cancelby) && `cancelled by ${s(h.cancelby)}`) ?? "Cancelled in legacy (no reason recorded)" : null,
        });
        stockSheetOf.set(`${src.db}|${store}|${h.trantype}|${h.sheet}`, { id, stockTakeId: take.id });
        if (uploadedAt) ss.uploaded++;
        if (cancelledAt) ss.cancelled++;
        if (uploadedAt && cancelledAt) ss.both++;
        if (!uploadedAt && !cancelledAt) ss.open++;
        ss.loaded++;
      }
      for (const c of chunk(sheetRows, 1000)) await prisma.stockTakeSheet.createMany({ data: c as any });
      counts.push(["Stock take sheets (StockTakeSheet)", src.db, sheets.length, ss.loaded, `legacy handheld downloads: ${ss.uploaded} uploaded, ${ss.cancelled} cancelled (${ss.both} of them uploaded first), ${ss.open} neither (left as legacy; their stock takes are closed); ${ss.noTake} whose stock take was not loaded`]);
      // Stock take lines (table 49 review): one per part on the stock take. The batch's parts (PSTBatchDetail: bin and system
      // stock when selected, the last sheet) with the count's result (PhysicalStockDetail: counted and damaged quantity, bins
      // found, stock when counted, dealer rate, remarks, scan time) and the adjustment posted (PSTADJUSTMENT, 2011–2012).
      // A counted part missing from the batch, or a part legacy added from a sheet (NewPart, never downloaded otherwise), is
      // "added during count". A batch with two count documents takes the later one's result (KP 2, CPD 6 re-counts); a
      // part twice in one document (CPD 160) adds up. A line cancelled on its own in a live count (status C; CPD 20) is a
      // part removed from the count and does not load, as the app deletes removed parts; a cancelled batch keeps its lines.
      // A part number not in our part master (legacy wrongpart) keeps its number with no part link. Inserted per stock take.
      const sl = { lines: 0, counted: 0, added: 0, removed: 0, noTake: 0, unknownPart: 0, merged: 0, adjusted: 0, recounted: 0 };
      const linesOf = groupBy(readH(src, "st_lines"), (l) => `${clean(l.store)}|${l.trantype}|${l.batch}`);
      const countedOf = groupBy(readH(src, "st_counted"), (c) => `${clean(c.store)}|${c.trantype}|${c.batch}`);
      // Counts (table 50 review): a counted line's counts add up to its counted quantity, as in the app. Legacy scans
      // (PhyStkUploadLog) usually do on their own (KP 375,573 / CPD 245,931 lines); where corrections (PhyStkTranLog) were
      // made they are added as correction rows (KP 1,185 / CPD 586). KP often wrote a correction into the scan as well
      // (14,363 lines, 79,280 corrections): those corrections load as history with no change, so nothing counts twice.
      // Lines whose scans and corrections do not add up (KP 944 / CPD 4,885, mostly re-counts) get one balancing correction,
      // and a counted line with no scan (KP 397 / CPD 191) one stand-in count, both labelled as set by the migration.
      // Scans of parts with no count result (KP 2,498 / CPD 27,862) do not load.
      const scansOf = groupBy(readH(src, "st_scans"), (x) => `${clean(x.store)}|${x.trantype}|${x.batch}`);
      const corrOf = groupBy(readH(src, "st_corrections"), (x) => `${clean(x.store)}|${x.trantype}|${x.batch}`);
      const sc = { counts: 0, scans: 0, corrections: 0, inScan: 0, balanced: 0, standIn: 0, skipped: 0 };
      for (const k of new Set([...linesOf.keys(), ...countedOf.keys()])) {
        const take = stockTakeOf.get(`${src.db}|${k}`);
        if (!take) { sl.noTake += (linesOf.get(k)?.length ?? 0); continue; }
        const [store, tt] = k.split("|");
        const pkey = (part: any, flag: any) => { const hk = histPartKey(part, flag); const pid = hk ? partId.get(hk) : undefined; return { pid: pid ?? null, key: pid ?? `?${String(part ?? "").toUpperCase()}|${flag ?? ""}` }; };
        // The count's result per part: the later document wins; rows of one document add up.
        const docsIn = groupBy(countedOf.get(k) ?? [], (c) => String(c.doc));
        const docOrder = [...docsIn.keys()].sort((a, b) => String(docsIn.get(a)![0].docdt).localeCompare(String(docsIn.get(b)![0].docdt)) || a.localeCompare(b));
        if (docOrder.length > 1) sl.recounted++;
        const res = new Map<string, R>();
        for (const d of docOrder) {
          const mine = new Map<string, R>();
          for (const c of docsIn.get(d)!) {
            const { key } = pkey(c.part, c.partflag), prev = mine.get(key);
            if (!prev) mine.set(key, { ...c });
            else { prev.qty = (Number(prev.qty) || 0) + (Number(c.qty) || 0); prev.damaged = (Number(prev.damaged) || 0) + (Number(c.damaged) || 0); prev.bin = [s(prev.bin), s(c.bin)].filter(Boolean).join("/") || null; prev.remarks = details(prev.remarks, c.remarks); sl.merged++; }
          }
          for (const [key, c] of mine) res.set(key, c);
        }
        const rows: R[] = [], seen = new Set<string>(), countRows: R[] = [];
        const scansIn = groupBy(scansOf.get(k) ?? [], (x) => pkey(x.part, x.partflag).key);
        const corrIn = groupBy(corrOf.get(k) ?? [], (x) => `${x.doc}|${pkey(x.part, x.partflag).key}`);
        const usedScans = new Set<string>();
        const sheetOf = (v: any) => (s(v) && stockSheetOf.get(`${src.db}|${store}|${tt}|${s(v)}`)?.id) || null;
        const countsFor = (row: R, key: string, c: R) => {
          const scans = scansIn.get(key) ?? [], corr = corrIn.get(`${c.doc}|${key}`) ?? [];
          usedScans.add(key);
          const final = rq(c.qty), finalD = rq(c.damaged), when = row.countedAt ?? take.at;
          const sumQ = (xs: R[], f: (x: R) => number) => rq(xs.reduce((a, x) => a + f(x), 0));
          const scanQ = sumQ(scans, (x) => Number(x.qty) || 0), corrQ = sumQ(corr, (x) => (Number(x.newqty) || 0) - (Number(x.oldqty) || 0));
          const inScan = !!corr.length && Math.abs(scanQ + corrQ - final) >= 0.001 && Math.abs(scanQ - final) < 0.001;
          if (!scans.length) {
            countRows.push({ id: randomUUID(), lineId: row.id, sheetId: row.sheetId, binLocation: row.countedBins, quantity: final, damagedQuantity: finalD,
              remarks: "Counted in legacy with no scan record; set by the data migration", correction: false, countedAt: when, recordedById: null });
            sc.standIn++; sc.counts++; return;
          }
          for (const x of scans) {
            countRows.push({ id: randomUUID(), lineId: row.id, sheetId: sheetOf(x.sheet), binLocation: s(x.bin) ?? s(x.finalbin), quantity: rq(x.qty), damagedQuantity: rq(x.damaged),
              remarks: details(x.notscanned && "not scanned", s(x.remarks)), correction: false, countedAt: at19(x.scandt, "12:00") ?? when,
              recordedById: staffOf(src, x.checker, "Stock take count checker") });
            sc.scans++; sc.counts++;
          }
          for (const x of corr) {
            const dq = (Number(x.newqty) || 0) - (Number(x.oldqty) || 0), dd = (Number(x.newdmg) || 0) - (Number(x.olddmg) || 0);
            countRows.push({ id: randomUUID(), lineId: row.id, sheetId: null, binLocation: null, quantity: inScan ? 0 : rq(dq), damagedQuantity: inScan ? 0 : rq(dd),
              remarks: details(`Legacy correction ${qty(Number(x.oldqty) || 0)} → ${qty(Number(x.newqty) || 0)}`, (x.olddmg != null || x.newdmg != null) && dd && `damaged ${qty(Number(x.olddmg) || 0)} → ${qty(Number(x.newdmg) || 0)}`,
                s(x.newremarks) !== s(x.oldremarks) && s(x.newremarks), inScan && "already in the scanned quantity"),
              correction: true, countedAt: at19(x.dt, "12:00") ?? when, recordedById: null });
            sc.corrections++; sc.counts++;
          }
          if (inScan) sc.inScan++;
          const got = rq(scanQ + (inScan ? 0 : corrQ));
          const gotD = rq(sumQ(scans, (x) => Number(x.damaged) || 0) + (inScan ? 0 : sumQ(corr, (x) => (Number(x.newdmg) || 0) - (Number(x.olddmg) || 0))));
          if (Math.abs(got - final) >= 0.001 || Math.abs(gotD - finalD) >= 0.001) {
            countRows.push({ id: randomUUID(), lineId: row.id, sheetId: null, binLocation: null, quantity: rq(final - got), damagedQuantity: rq(finalD - gotD),
              remarks: "Balance to legacy's final count (its scans and corrections do not add up); set by the data migration", correction: true, countedAt: when, recordedById: migrationUser });
            sc.balanced++; sc.counts++;
          }
        };
        const line = (pid: string | null, part: any, l: R | null, c: R | undefined, key: string) => {
          if (!pid) sl.unknownPart++;
          const adj = c?.adjtype ? (String(c.adjtype).trim().toUpperCase() === "M" ? -1 : 1) * (Number(c.adjqty) || 0) : null;
          if (adj !== null) sl.adjusted++;
          if (c) sl.counted++;
          const added = !l || !!l.added;
          if (added) sl.added++;
          rows.push({
            id: randomUUID(), stockTakeId: take.id, partId: pid, partNumber: s(part) ?? "?",
            binLocation: s(l?.bin) ?? (l ? null : s(c?.bin)), systemStock: rq(l ? l.stock : c?.stock), addedDuringCount: added,
            sheetId: (l && s(l.sheet) && stockSheetOf.get(`${src.db}|${store}|${tt}|${s(l.sheet)}`)?.id) || null,
            countedQuantity: c ? rq(c.qty) : null, damagedQuantity: rq(c?.damaged), countedBins: s(c?.bin) ?? null, remarks: s(c?.remarks) ?? null,
            countedAt: c ? at19(c.scandt, "12:00") : null, stockAtCount: c ? rq(c.stock) : null, notRequired: false,
            dealerRate: c && take.status !== "CANCELLED" && c.rate != null ? Number(c.rate) : null, adjustedQuantity: adj === null ? null : rq(adj),
          });
          if (c) countsFor(rows[rows.length - 1], key, c);
          sl.lines++;
        };
        for (const l of linesOf.get(k) ?? []) {
          if (String(l.status ?? "").trim().toUpperCase() === "C" && take.status !== "CANCELLED") { sl.removed++; continue; }
          const { pid, key } = pkey(l.part, l.partflag);
          if (seen.has(key)) { sl.merged++; continue; }
          seen.add(key);
          line(pid, l.part, l, res.get(key), key);
        }
        for (const [key, c] of res) if (!seen.has(key)) { seen.add(key); line(pkey(c.part, c.partflag).pid, c.part, null, c, key); }
        for (const [key, xs] of scansIn) if (!usedScans.has(key)) sc.skipped += xs.length;
        for (const c of chunk(rows, 5000)) await prisma.stockTakeLine.createMany({ data: c as any });
        for (const c of chunk(countRows, 5000)) await prisma.stockTakeCount.createMany({ data: c as any });
      }
      counts.push(["Stock take counts (StockTakeCount)", src.db, [...scansOf.values()].reduce((a, x) => a + x.length, 0) + [...corrOf.values()].reduce((a, x) => a + x.length, 0), sc.counts, `${sc.scans} scans and ${sc.corrections} corrections on counted lines (${sc.inScan} lines whose corrections legacy had already written into the scan: kept as history with no change); ${sc.balanced} balancing corrections and ${sc.standIn} stand-in counts set by the migration so each line's counts add up to its counted quantity; ${sc.skipped} scans of parts with no count result not loaded`]);
      counts.push(["Stock take lines (StockTakeLine)", src.db, [...linesOf.values()].reduce((a, x) => a + x.length, 0), sl.lines, `${sl.counted} counted (${sl.recounted} stock takes counted twice: the later count kept), ${sl.added} added during the count, ${sl.adjusted} with the stock adjustment legacy posted (2011–2012); ${sl.unknownPart} part numbers not in our part master (number kept, no link); ${sl.removed} parts removed from a live count not loaded; ${sl.merged} duplicate rows folded; ${sl.noTake} lines of a stock take not loaded`]);
      counts.push(["Stock takes (StockTake)", src.db, batches.length, st.loaded, `one per legacy batch (PSTBatchHead), ${st.counted} with a count document (${st.twoDocs} with two), ${st.audits} stock audits; ${st.confirmed} confirmed (locked in legacy; ${st.noAdjust} of them never posted stock adjustments, as legacy after 2012), ${st.completed} completed audits, ${st.cancelled} cancelled; ${st.leftOpen} left open in legacy closed by the migration (labelled); ${st.binsUpdated} updated bins; ${st.noBranch} with a store that is not a branch${st.odd ? `, ${st.odd} with an unknown status` : ""}`]);
    }
    // Stock-taking bin changes (section 4e) → their stock take.
    const byTake = new Map<string, string[]>();
    let unlinked = 0;
    for (const b of binFromCount) { const t = binLink.get(b.key); if (t) (byTake.get(t) ?? byTake.set(t, []).get(t)!).push(b.id); else unlinked++; }
    for (const [stockTakeId, ids] of byTake) for (const c of chunk(ids, 5000)) await prisma.partBinHistory.updateMany({ where: { id: { in: c } }, data: { stockTakeId } });
    if (binFromCount.length) counts.push(["Part bin history — stock take link", dbs, binFromCount.length, binFromCount.length - unlinked, `stock-taking bin changes linked to their stock take through PSTBinLocationUpdate; ${unlinked} with no matching update`]);
  }

  // ── 27. Year-end closing stock (2026-12-17, user: every frozen year). Legacy Year End froze each year's closing
  // stock per store at that day's dealer rate as the next year's PARTBAL opnstock / opnamt (export.ps1 "yearend").
  // Our ledger only rebuilds year-ends inside the movement window, so each frozen year loads as one company
  // YearEndSnapshot (all loaded branches, as the app saves one when the books close), with legacy's figures as they
  // are: one "Closing stock at dealer rate" section in the Current Stock Balance columns with a Branch column. No FIFO section (legacy valued at dealer rate only) and no party section (party balances are Tally's). The opening of legacy's first year loads as the year before's snapshot (KP 2003).
  // Then the books close up to the last year frozen in every database, as legacy has it. This is the last write: the
  // books-closed triggers refuse anything dated on or before that day.
  if (ALL) {
    const branchName = new Map((await prisma.branch.findMany({ select: { id: true, name: true } })).map((b) => [b.id, b.name]));
    const columns = [["group", "Branch"], ["partNumber", "Part Number"], ["description", "Description"], ["flag", "Flag"], ["category", "Category"], ["bin", "Bin"],
      ["quantity", "Stock"], ["rate", "Rate"], ["value", "Value"]].map(([key, label]) => ({ key, label }));
    const lastFrozen: number[] = [];
    type YearLine = { group: string; partNumber: string; description: string; flag: string; category: string | null; bin: string | null; quantity: number; rate: number; value: number };
    const yearRows = new Map<string, YearLine[]>();
    const yearFrom = new Map<string, Set<string>>();
    for (const src of sources) {
      const dir = join(src.dir, "hist");
      const years = existsSync(dir) ? (readdirSync(dir).map((f) => /^yearend_(\d{4})\.json$/.exec(f)?.[1]).filter(Boolean) as string[]).sort() : [];
      const frozenRows = readH(src, "yearend_frozen");
      // The last year of the unbroken run of frozen years (legacy freezes them in order).
      let last: number | undefined;
      for (const f of frozenRows.map((x) => ({ y: Number(String(x.fayear).slice(0, 4)), frozen: !!x.frozen })).sort((a, b) => a.y - b.y)) {
        if (!f.frozen) break;
        last = f.y;
      }
      if (last !== undefined) lastFrozen.push(last);
      if (!years.length) continue;
      const st = { rows: 0, loaded: 0, noBranch: 0, noPart: 0, zeroQty: 0 };
      const ids = new Set<string>();
      const perYear = new Map<string, R[]>();
      for (const y of years) {
        const rows = readH(src, `yearend_${y}`);
        perYear.set(y, rows);
        for (const r of rows) { const k = histPartKey(r.part, s(r.partflag) ?? "O"); const pid = k ? partId.get(k) : undefined; if (pid) ids.add(pid); }
      }
      const parts = new Map<string, { partNumber: string; name: string; partFlag: string; priceCategoryCode: string | null }>();
      for (const c of chunk([...ids], 5000))
        for (const p of await prisma.sparePart.findMany({ where: { id: { in: c } }, select: { id: true, partNumber: true, name: true, partFlag: true, priceCategoryCode: true } })) parts.set(p.id, p);
      const noBranch = new Map<string, number>();
      for (const y of years) {
        // branch → part (or legacy number when not in the part master) → summed closing
        const byBranch = new Map<string, Map<string, { partNumber: string; description: string; flag: string; category: string | null; bin: string | null; quantity: number; value: number }>>();
        for (const r of perYear.get(y)!) {
          st.rows++;
          const branchId = branchOf(src, r.store);
          if (!branchId) { const k = `${y}|${s(r.store)}`; noBranch.set(k, (noBranch.get(k) ?? 0) + 1); st.noBranch++; continue; }
          const flag = s(r.partflag) ?? "O";
          const k = histPartKey(r.part, flag);
          const pid = k ? partId.get(k) : undefined;
          const p = pid ? parts.get(pid) : undefined;
          if (!p) st.noPart++;
          const key = pid ?? `${String(r.part ?? "").trim().toUpperCase()}|${flag}`;
          const lines = byBranch.get(branchId) ?? byBranch.set(branchId, new Map()).get(branchId)!;
          const line = lines.get(key) ?? lines.set(key, {
            partNumber: p?.partNumber ?? String(r.part ?? "").trim(), description: p?.name ?? "", flag: p?.partFlag ?? flag,
            category: p?.priceCategoryCode ?? null, bin: s(r.bin) ?? null, quantity: 0, value: 0,
          }).get(key)!;
          line.quantity += Number(r.qty ?? 0);
          line.value += Number(r.amt ?? 0);
          if (!line.bin && s(r.bin)) line.bin = s(r.bin)!;
        }
        for (const [branchId, lines] of byBranch) {
          const group = branchName.get(branchId) ?? branchId;
          const rows = [...lines.values()].sort((a, b) => a.partNumber.localeCompare(b.partNumber) || a.flag.localeCompare(b.flag)).map((l) => {
            if (!l.quantity) st.zeroQty++;
            return { group, ...l, quantity: r2(l.quantity), rate: l.quantity ? r2(l.value / l.quantity) : 0, value: r2(l.value) };
          });
          (yearRows.get(y) ?? yearRows.set(y, []).get(y)!).push(...rows);
          (yearFrom.get(y) ?? yearFrom.set(y, new Set()).get(y)!).add(src.db);
          st.loaded += rows.length;
        }
      }
      for (const [k, n] of noBranch) { const [y, store] = k.split("|"); add("Year-end closing stock — not loaded (store not a branch)", `| ${src.db} | ${y} | ${store} | ${n} |`); }
      const used = years.filter((y) => perYear.get(y)!.length);
      counts.push(["Year-end closing stock (YearEndSnapshot)", src.db, st.rows, st.loaded, `${used[0]}–${used[used.length - 1]}: lines in the company snapshot of each frozen year (and of the year before the first, from its opening), legacy's closing quantity and value (PARTBAL opnstock / opnamt of the next year); ${st.noPart} lines of parts in no Part Master kept under the legacy number; ${st.zeroQty} lines with a value but no quantity, as legacy has them${st.noBranch ? `; ${st.noBranch} lines of stores not loaded as branches` : ""}`]);
    }
    for (const [y, rows] of [...yearRows].sort(([a], [b]) => a.localeCompare(b))) {
      await prisma.yearEndSnapshot.create({
        data: {
          closedUpTo: new Date(`${y}-12-31T00:00:00Z`), branchId: null, branchName: null,
          sections: [{ key: "stock-dealer", title: "Closing stock at dealer rate", columns, rows,
            totals: { quantity: r2(rows.reduce((a, x) => a + x.quantity, 0)), value: r2(rows.reduce((a, x) => a + x.value, 0)) }, truncated: false }],
          takenById: null, takenByName: `Legacy Year End (migrated from ${[...yearFrom.get(y)!].join(", ")})`,
        },
      });
    }
    const snaps = yearRows.size;
    if (snaps) counts.push(["Year-end snapshots", sources.map((x) => x.db).join(", "), snaps, snaps, `One per frozen year, ${[...yearRows.keys()].sort()[0]}–${[...yearRows.keys()].sort().pop()}, all loaded branches; dealer-rate section only (legacy had no FIFO; party balances are Tally's)`]);
    if (!snaps) add("Warnings", "- No year-end closing stock loaded: export.ps1 -AllHistory with the \"yearend\" history was not run.");
    if (lastFrozen.length) {
      const date = `${Math.min(...lastFrozen)}-12-31`;
      await prisma.financeSetting.upsert({ where: { key: "booksClosedUpTo" }, create: { key: "booksClosedUpTo", value: { date } }, update: { value: { date } } });
      await prisma.auditLog.create({ data: { action: "BOOKS_CLOSED", details: JSON.stringify({ scope: "COMPANY", from: null, to: date, reason: "Migrated: legacy Year End froze every year up to this date" }) } });
      counts.push(["Books closed (FinanceSetting booksClosedUpTo)", sources.map((x) => x.db).join(", "), lastFrozen.length, 1, `Closed up to ${date}: the last year frozen in every database (legacy Fayear.FinancialYearFreezed; ${lastFrozen.join(" / ")})`]);
    }
  }

  // ── 28. Document numbering resumes after legacy (table 23 review, 2026-12-22). The app numbers each document type
  // from a yearly sequence (DocumentSequence "<TYPE>_<year>", YYYY + 6 digits) and the number columns are unique; legacy
  // numbers loaded as they are (packing lists, cases, gate passes, MRNs, CPOs, job cards …) sit in the same form. So each
  // year's sequence starts after the highest number of that form already loaded; it is only ever raised. Gate passes
  // are one series over packing lists, counter sales, challans and job cards, as in legacy.
  {
    const seq: [string, string, string, string?, string?][] = [ // type, table, column, extra condition, pattern
      ["INDENT", "BranchIndent", "indentNumber"], ["PICKING", "PickingList", "pickingNumber"], ["STN", "StockTransferNote", "stnNumber"],
      ["CASE", "TransferCase", "caseNumber"], ["PACKING", "PackingList", "packingNumber"],
      ["GATE_PASS", "PackingList", "gatePassNumber"], ["GATE_PASS", "CounterSale", "gatePassNumber"], ["GATE_PASS", "DispatchChallan", "gatePassNumber"], ["GATE_PASS", "JobCard", "gatePassNumber"],
      ["MIT", "MaterialInTransit", "mitNumber"], ["MRN", "MaterialReceiptNote", "mrnNumber", `"source" <> 'BRANCH_TRANSFER'`], ["SRN", "MaterialReceiptNote", "mrnNumber", `"source" = 'BRANCH_TRANSFER'`],
      ["CPO", "CustomerOrder", "cpoNumber"], ["COUNTER_SALE", "Invoice", "invoiceNumber", undefined, "^CS(\\d{10})$"], ["SALE_RETURN", "CounterSaleReturn", "returnNumber"],
      ["CHALLAN", "DispatchChallan", "challanNumber"], ["CHALLAN_RETURN", "DispatchChallanReturn", "returnNumber"], ["VENDOR_RETURN", "VendorReturn", "returnNumber"],
      ["STOCK_TAKE", "StockTake", "batchNumber"], ["STOCK_TAKE_SHEET", "StockTakeSheet", "sheetNumber"], ["HANDHELD", "HandheldDocument", "documentNumber"],
      ["JOB_CARD", "JobCard", "jobNumber"], ["JOB_BILL", "Invoice", "invoiceNumber"], ["RECEIPT", "Receipt", "receiptNumber"], ["ESTIMATE", "Estimate", "estimateNumber"],
      ["DEBIT_NOTE", "PartyNote", "number", `"direction" = 'DEBIT'`], ["CREDIT_NOTE", "PartyNote", "number", `"direction" = 'CREDIT'`],
    ];
    const found = new Map<string, number>();
    for (const [type, table, col, where, re] of seq) {
      const rows = await prisma.$queryRawUnsafe<{ y: string; n: number }[]>(
        `SELECT substring(x.v from 1 for 4) AS y, MAX(substring(x.v from 5 for 6)::int) AS n
         FROM (SELECT substring("${col}" from '${re ?? "^(\\d{10})$"}') AS v FROM "${table}"${where ? ` WHERE ${where}` : ""}) x
         WHERE x.v ~ '^(19|20)\\d{8}$' GROUP BY 1`);
      for (const r of rows) { const k = `${type}_${r.y}`; found.set(k, Math.max(found.get(k) ?? 0, Number(r.n))); }
    }
    for (const [key, value] of found) {
      await prisma.$executeRawUnsafe(`INSERT INTO "DocumentSequence" ("key", "value", "updatedAt") VALUES ($1, $2, now())
        ON CONFLICT ("key") DO UPDATE SET "value" = GREATEST("DocumentSequence"."value", EXCLUDED."value"), "updatedAt" = now()`, key, value);
    }
    const thisYear = String(new Date(cutover).getFullYear());
    for (const [key, value] of [...found].filter(([k]) => k.endsWith(`_${thisYear}`)).sort())
      add("Document numbering — sequences resumed after legacy (cutover year)", `| ${key.replace(/_\d{4}$/, "")} | ${thisYear} | ${value} | ${thisYear}${String(value + 1).padStart(6, "0")} |`);
    counts.push(["Document numbering resumed after legacy (DocumentSequence)", sources.map((x) => x.db).join(", "), found.size, found.size,
      `Each document type's yearly sequence set to the highest legacy number of the form YYYY + 6 digits loaded for that year, so the app's next number cannot repeat one (unique columns). ${[...found.keys()].filter((k) => k.endsWith(`_${thisYear}`)).length} sequences for ${thisYear} (listed)`]);
  }

  for (const [k, c] of clashes) { const [kind, db] = k.split("|"); add("Warnings", `- ${c.n} ${kind.toLowerCase()} numbers from ${db} were already used (by an earlier database or another legacy series) and got the database label (e.g. ${c.example}).`); }

  writeReport(Date.now() - t0);
}

function writeReport(ms: number) {
  const heads: Record<string, string> = {
    "Branches": "| Code | Name | Status | Loaded as | Match key (BranchCode) | Legacy store codes |\n|---|---|---|---|---|---|",
    "Placeholder customers (customer deleted in legacy)": "| Database | Legacy code | Loaded as |\n|---|---|---|",
    "Opening stock by store location": "| Database | Store | Branch | Status | Legacy lines (backup) | Legacy qty (backup) | Legacy value (backup, ₦) | Unposted MRN receipts added (qty) | Moved after cutover (qty, rolled back) | Legacy qty at cutover | Legacy value at cutover (₦) | Loaded qty | Loaded value (legacy rate, ₦) | Loaded value (our price, ₦) |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    "Opening stock — movements after the cutover, rolled back": "| Database | Store | Document | Date | Lines | Qty |\n|---|---|---|---|---|---|",
    "Opening stock — movements after the cutover with no PARTBAL row": "| Database | Store | Part | Flag | Qty |\n|---|---|---|---|---|",
    "Opening stock — fractional quantities rounded": "| Database | Store | Part | Flag | Legacy qty | Loaded qty | Value difference (₦) |\n|---|---|---|---|---|---|---|",
    "Opening stock — part number differs from the part master (legacy fault, matched)": "| Database | Store | Legacy PARTBAL part | Flag | Matched part | Why | Qty |\n|---|---|---|---|---|---|---|",
    "Opening stock — part not in part master": "| Database | Store | Part | Flag | Qty |\n|---|---|---|---|---|",
    "Opening stock — negative": "| Database | Store | Part | Qty |\n|---|---|---|---|",
    "Opening stock — same part twice in a store (quantities added)": "| Database | Store | Part | Flag | Make |\n|---|---|---|---|---|",
    "Part master — same number under two makes": "| Database | Part | Flag | Make skipped | Description |\n|---|---|---|---|---|",
    "Part master — differs between databases (first database kept)": "| Part | Flag | Field | Kept | Other database |\n|---|---|---|---|---|",
    "Part master — unknown category": "| Database | Part | Category |\n|---|---|---|",
    "Workshop history — bills not loaded (job card has no customer)": "| Database | Bill | Date | Job | Amount (₦) |\n|---|---|---|---|---|",
    "Workshop history — second active bill on a job (loaded without the job link)": "| Database | Job | Bill | Date | Amount (₦) |\n|---|---|---|---|---|",
    "Workshop history — issued parts not in the part master (line kept, no part link; top 200)": "| Database | Part | Flag | Lines |\n|---|---|---|---|",
    "Workshop history — job part returns with no legacy return document (stand-in return loaded)": "| Database | Job | Requisition | Part | Issued | Returned (legacy) | Stand-in |\n|---|---|---|---|---|---|---|",
    "Workshop history — job part returns matching no requisition line (not loaded)": "| Database | Return | Date | Requisition | Part | Quantity |\n|---|---|---|---|---|---|",
    "Counter sales history — not loaded (customer not in our masters)": "| Database | Store | Bill | Date | Customer | Amount (₦) |\n|---|---|---|---|---|---|",
    "Counter sales history — gate pass number already used (kept in the notes)": "| Database | Bill | Date | Gate pass |\n|---|---|---|---|",
    "Counter sales history — bill line returned quantity raised to match its returns": "| Database | Bill | Part | Returned (legacy) | Returned (loaded) |\n|---|---|---|---|---|",
    "Counter sales history — returns not loaded (sale not loaded)": "| Database | Store | Return | Date | Sale | Amount (₦) |\n|---|---|---|---|---|---|",
    "Purchases history — MITs with lines still to come (receivable on a further MRN)": "| Database | MIT | Date | Invoice | Loaded as | Qty to come |\n|---|---|---|---|---|---|",
    "Purchases history — MIT lines received beyond the invoice (MIT line capped; the MRN keeps the full receipt)": "| Database | MIT | Part | Invoiced | Received | Damaged | MRN |\n|---|---|---|---|---|---|---|",
    "MITs — checked on the handheld, no MRN yet (loaded VERIFIED)": "| Database | MIT | Date | Invoice | Check |\n|---|---|---|---|---|",
    "Purchases history — cancelled MRNs (loaded cancelled)": "| Database | Store | MRN | Date | Vendor | Amount (₦) |\n|---|---|---|---|---|---|",
    "Purchases history — MRNs not loaded (vendor not in our masters)": "| Database | Store | MRN | Date | Vendor code | Amount (₦) |\n|---|---|---|---|---|---|",
    "Purchases history — MRN returns not loaded (MRN or vendor not loaded)": "| Database | Store | Return | Date | MRN | Amount (₦) |\n|---|---|---|---|---|---|",
    "Transfers history — STNs with no SRN found (loaded as received)": "| Sender's database | Route | STN | Date | Amount (₦) | Lines | Remarks |\n|---|---|---|---|---|---|---|",
    "Picking — handheld jobs open at the cutover (not loaded)": "| Database | Store | Type | Handheld job | Downloaded | Picker | Indents / CPOs | Items | Quantity |\n|---|---|---|---|---|---|---|---|---|",
    "Document numbering — sequences resumed after legacy (cutover year)": "| Document | Year | Highest legacy number | App's next number |\n|---|---|---|---|",
    "Picking — indents generated for legacy branch picking tickets (legacy had no indent)": "| Database | Store | Ticket | Date | Branch | Indent | STN | Lines | Quantity |\n|---|---|---|---|---|---|---|---|---|",
    "Picking — legacy branch picking tickets not loaded (receiving store not another branch)": "| Database | Store | Ticket | Date | Receiving store | Lines | Quantity |\n|---|---|---|---|---|---|---|",
    "Transfers history — SRNs with no STN (loaded without one)": "| Receiver's database | Why | SRNs | Loaded | Amount (₦) |\n|---|---|---|---|---|",
    "Indents history — not loaded (store not a branch)": "| Database | Order | Date | Store → counterparty | Amount (₦) |\n|---|---|---|---|---|",
    "Indents history — not loaded (no line with a known part and a quantity)": "| Database | Order | Date | Legacy lines |\n|---|---|---|---|",
    "Indents history — loaded open (active in legacy with unsent quantity)": "| Database | Order | Date | Status | Other store | Open lines | Open qty |\n|---|---|---|---|---|---|---|",
    "Indents history — lines not loaded (part not in the part master, top 50)": "| Database | Part | Flag | Lines |\n|---|---|---|---|",
    "Customer orders history — not loaded (customer not loaded)": "| Database | Order | Date | Customer | Type | Amount (₦) |\n|---|---|---|---|---|---|",
    "Customer orders history — line not loaded": "| Database | Order | Part | Flag | Reason |\n|---|---|---|---|---|",
    "Customer orders history — billed more than ordered (billed capped)": "| Database | Order | Part | Ordered | Billed in legacy |\n|---|---|---|---|---|",
    "Customer orders history — cancelled in legacy with nothing left to cancel": "| Database | Order | Part | Ordered | Billed | Legacy cancelled qty | Remark |\n|---|---|---|---|---|---|---|",
    "Estimates history — job card not loaded (estimate loaded without the link)": "| Database | Estimate | Job |\n|---|---|---|",
    "Stock adjustments history — not loaded (store not a branch)": "| Database | SAN | Date | Store |\n|---|---|---|---|",
    "Part levels — branch's own levels kept (differ from the part's)": "| Database | Part | Flag | Min / max here | Part's (database) |\n|---|---|---|---|---|",
    "Part levels — re-order quantity differs (part's kept)": "| Database | Part | Flag | Re-order qty here | Part's (database) |\n|---|---|---|---|---|",
    "Part bin history — not loaded (part not in the part master)": "| Database | Store | Part | Flag | Date |\n|---|---|---|---|---|",
    "Part bin history — not loaded (store not a branch)": "| Database | Store | Part | Flag | Date |\n|---|---|---|---|---|",
    "Year-end closing stock — not loaded (store not a branch)": "| Database | Year | Store | Lines |\n|---|---|---|---|",
    "Stock adjustments history — line not loaded (part not in the part master)": "| Database | SAN | Part | Flag | Qty |\n|---|---|---|---|---|",
    "Receipts history — not loaded (customer not in our masters)": "| Database | Receipt | Date | Customer | Amount (₦) | Remarks |\n|---|---|---|---|---|---|",
    "Alternate parts — part not in any part master (link not loaded)": "| Database | Missing part | Linked to |\n|---|---|---|",
    "Alternate parts — largest families (check the main part)": "| Main part | Parts in family | Alternates | Linked in |\n|---|---|---|---|",
    "Vendors — same code, different name (first kept)": "| Code | Kept | Other database |\n|---|---|---|",
    "Vendors — same name under different codes (both loaded)": "| Name | First | Other database |\n|---|---|---|",
    "Customers — code also used in another database (kept apart, D5)": "| Legacy code | Database | Name | Loaded as | Same code in |\n|---|---|---|---|---|",
    "Customers — email not loaded": "| Database | Customer | Email | Reason |\n|---|---|---|---|",
    "Vehicles — registration not loaded": "| Database | Chassis | Registration | Reason |\n|---|---|---|---|",
    "Vehicles — also in an earlier database (one record kept)": "| Chassis | First (last job) | Later (last job) | Owner |\n|---|---|---|---|",
    "Staff — no leaving date in legacy, but not on any job in the last year": "| Database | Employee | Name | Designation | Joined |\n|---|---|---|---|---|",
    "Job cards — legacy code that matches nothing (field left empty)": "| Field | Database and code | Job cards |\n|---|---|---|",
    "Mobis catalogue — part number listed more than once (latest kept)": "| Part | Times listed | Description |\n|---|---|---|",
    "Challans — not loaded (store not a branch)": "| Database | Store | Challan | Date |\n|---|---|---|---|",
    "Challans — line not loaded (part not in the part master)": "| Database | Challan | Part | Flag | Qty |\n|---|---|---|---|---|",
    "Challan returns — not loaded (challan not loaded)": "| Database | Store | Return | Date | Challan |\n|---|---|---|---|---|",
    "Challan returns — line not loaded (part not on the challan)": "| Database | Return | Challan | Part | Flag | Qty |\n|---|---|---|---|---|---|",
    "Challan returns — returned quantity with no legacy return line (stand-in loaded)": "| Database | Challan | Legacy return document | Part | Issued | Returned (line) | Stand-in |\n|---|---|---|---|---|---|---|",
    "Challan returns — not loaded (return document with no line)": "| Database | Store | Return | Date | Challan |\n|---|---|---|---|---|",
    "Challan returns — more returned than issued (as legacy)": "| Database | Challan id | Issued | Returned |\n|---|---|---|---|",
    "Made by — legacy login that matches no employee (field left empty)": "| Record | Database | Legacy login | Why | Records |\n|---|---|---|---|---|",
    "Counter sales — legacy sales executive that is no employee (executive left empty)": "| Database | Legacy executive code | Bills |\n|---|---|---|",
    "Estimates — job card names an estimate linked to another job (kept on that job)": "| Database | Job card | Estimate |\n|---|---|---|",
    "Estimates — legacy total does not follow its lines (difference line added)": "| Database | Estimate | Date | Legacy total (₦) | Lines + VAT (₦) | Difference line (₦) |\n|---|---|---|---|---|---|",
    "Vehicle models — warranty differs between databases (first kept)": "| Code | Model | Kept | Other database |\n|---|---|---|---|",
    "Vehicle models — warranty policy (legacy model master)": "| Code | Model | Warranty days | Warranty km | Covered | Vehicles |\n|---|---|---|---|---|---|",
    "Staff — designation differs between databases": "| Designation | Kept | Other database |\n|---|---|---|",
    "Appointments — not loaded": "| Database | Booking | For | Registration | Reason |\n|---|---|---|---|---|",
    "Estimates — part not in part master": "| Database | Estimate | Part | Flag |\n|---|---|---|---|",
    "Estimates — no vehicle": "| Database | Estimate | Registration | Chassis |\n|---|---|---|---|",
    "Customer orders — loaded": "| Database | Order | Date | Customer | Open lines | Open qty | Open value (₦) |\n|---|---|---|---|---|---|---|",
    "Customer orders — not migrated (customer not in our masters)": "| Database | Order | Date | Customer | Open lines | Open qty | Open value (₦) | Reason |\n|---|---|---|---|---|---|---|---|",
    "Customer orders — line not loaded": "| Database | Order | Part | Flag | Reason |\n|---|---|---|---|---|",
    "Customer orders — fractional quantities rounded": "| Database | Order | Part | Ordered / billed / cancelled |\n|---|---|---|---|",
    "Customer orders — picked in legacy, not reserved here": "| Database | Order | Part | Picked, not billed |\n|---|---|---|---|",
    "Customer orders — same part on two lines (merged)": "| Database | Order | Part | Flag |\n|---|---|---|---|",
    "MITs — in transit at the cutover (loaded)": "| Database | MIT | Date | Invoice | Lines | Qty |\n|---|---|---|---|---|---|",
    "MITs — never received, older than 12 months (loaded in transit, as legacy has them)": "| Database | MIT | Date | Vendor | Invoice | Lines | Invoiced qty | Received qty |\n|---|---|---|---|---|---|---|---|",
    "MITs — line not loaded": "| Database | MIT | Part | Flag | Reason |\n|---|---|---|---|---|",
    "Transfers by route": "| Sender's database | From | To | STNs (year) | Cancelled | Received (matched) | In transit (loaded) | Note |\n|---|---|---|---|---|---|---|---|",
    "Transfers — received, but check the match": "| Route | STN | Date | Amount (₦) | SRN | Date | Amount (₦) | Note | SRN remarks |\n|---|---|---|---|---|---|---|---|---|",
    "Opening stock — negative at the window start (loaded as legacy has it)": "| Store | Part | Name | Legacy book stock at the cutover | Net of the window's movements | Opening |\n|---|---|---|---|---|---|",
    "Transfers — in transit at the cutover (loaded as dispatched)": "| Route | STN | Date | Days in transit (over 30 in bold: probably never received, check) | Amount (₦) | Lines | Remarks |\n|---|---|---|---|---|---|---|",
    "Transfers — in transit, fractional quantities rounded": "| Route | STN | Part | Flag | Legacy qty | Loaded qty | Value difference (₦) |\n|---|---|---|---|---|---|---|",
    "Transfers — in transit, not loaded":"| Route | STN | Date | Amount (₦) | Reason |\n|---|---|---|---|---|",
    "Transfers — to a branch not loaded, last 30 days (receipt not checked, not loaded)": "| Database | STN | Date | From | To | Amount (₦) | Lines |\n|---|---|---|---|---|---|---|",
    "Transfers — SRN with no STN found": "| Receiver's database | Route | SRN | Date | Amount (₦) | Remarks |\n|---|---|---|---|---|---|",
    "Vehicles — model mapping": "| Legacy model | Legacy description | Loaded as | Vehicles |\n|---|---|---|---|",
    "Vehicles — not loaded": "| Database | Chassis | Reason |\n|---|---|---|",
    "Open job cards — not migrated (unknown job type)": "| Database | Type | Job | Opened | Customer | Registration | Service |\n|---|---|---|---|---|---|---|",
    "Open job cards — service type not in our masters": "| Database | Legacy service code | Job cards |\n|---|---|---|",
  };
  const out: string[] = [
    `# Migration ${target.simulation ? "simulation" : "load"} — ${sources.map((x) => `${x.db} (${x.name})`).join(" + ")} → ${target.name}`,
    ``,
    `Cutover: **${cutover}** (shared by all databases). Load order: ${sources.map((x) => x.db).join(" → ")}. Branch codes from ${codesFrom}. Run: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, load time ${(ms / 1000).toFixed(0)} s.`,
    ``,
    `## Summary`,
    ``,
    `| What | Database | Legacy rows in scope | Loaded | Notes |`,
    `|---|---|---|---|---|`,
    ...[...counts].sort((a, b) => counts.findIndex((c) => c[0] === a[0]) - counts.findIndex((c) => c[0] === b[0])).map(([w, d, l, n, note]) => `| ${w} | ${d} | ${l} | ${n} | ${note} |`),
    ``,
  ];
  const first = ["Warnings", "Opening stock by store location", "Transfers by route", "Branches"];
  const order = [...first, ...[...report.keys()].filter((k) => !first.includes(k))];
  for (const k of order) {
    const rows = report.get(k);
    if (!rows) continue;
    out.push(`## ${k}${rows.length > 15 && heads[k] ? ` (${rows.length})` : ""}`, "");
    if (heads[k]) out.push(heads[k]);
    out.push(...rows, "");
  }
  const reportDir = process.env.MIGRATION_REPORT_DIR || join(__dirname, "reports");
  mkdirSync(reportDir, { recursive: true });
  const file = join(reportDir, `migration_${target.simulation ? "simulation" : target.name}_report_${cutover}.md`);
  writeFileSync(file, out.join("\n"));
  console.log(counts.map(([w, d, l, n]) => `${w.padEnd(34)} ${d.padEnd(18)} ${String(l).padStart(7)} → ${String(n).padStart(7)}`).join("\n"));
  console.log(`Report: ${file}`);
}

let triggersPaused = false;
main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(async () => {
    if (triggersPaused) await resumeSideEffectTriggers(prisma);
    await prisma.$disconnect();
  });
