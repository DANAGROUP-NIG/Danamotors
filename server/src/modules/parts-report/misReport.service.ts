/**
 * Rows for the MIS reports (legacy Parts > MIS Reports): stock levels, most consumed parts,
 * model and mileage wise issues, profitability, percent fill, part rate and bin history, and
 * the STN packing list register.
 *
 * Stock on a date and the cost of what went out come from the stock replay in
 * stockReport.service.ts, so they agree with the stock ledger. Rate and bin changes are the
 * history Part Master keeps (inventory/partHistory.ts).
 */
import { BinChangeSource, CustomerOrderStatus, IndentStatus, PartChangeAction, StnStatus } from "@prisma/client";
import prisma from "../../prisma/client";
import { reportEnd } from "../finance/party-report";
import { money } from "../finance/money";
import { dateRange, DEFAULT_MILEAGE_LIMITS, lineValues, LineCharges, partWhere, ReportFilters, Row, statusLabel, userName } from "./partsReport.common";
import { bandOf, Basis, ISSUE_MOVEMENTS, reorderPlan } from "./stockReport.logic";
import { Holding, Movement, partColumns, StockReportService } from "./stockReport.service";

const BIN_SOURCE_LABELS: Record<BinChangeSource, string> = {
  PART_MASTER: "Part Master",
  STOCK_TAKE: "Stock taking",
  MIT_RECEIPT: "MIT receipt (legacy handheld)",
};

const DAY_MS = 86_400_000;
const LAGOS_DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos" });
const partSelect = { select: { id: true, partNumber: true, partFlag: true, name: true, unitPrice: true, priceCategoryCode: true } } as const;
const userSelect = { select: { firstName: true, lastName: true } } as const;

/** Movements the profitability statement prices: sales, jobs, STNs and adjustments, and their returns. */
const SOLD_MOVEMENTS = ["ISSUED", "RETURNED", "TRANSFER_OUT", "ADJUSTMENT"];
/** Profitability groups, in the order the statement prints them. */
const SALE_TYPES = ["Counter sale", "FOC", "Workshop job", "PDI job", "STN", "SAN", "Other issue"];
/** Indents still being worked: what is not yet sent may still be. */
const OPEN_INDENT: IndentStatus[] = [IndentStatus.SUBMITTED, IndentStatus.APPROVED, IndentStatus.PICKING, IndentStatus.PICKED, IndentStatus.PARTLY_DISPATCHED];
const ACTION_LABEL: Record<PartChangeAction, string> = { ADDED: "Added", EDITED: "Edited", DELETED: "Deleted" };

type Consumer = "COUNTER_SALE" | "JOB" | "STN";
const CONSUMER_COLUMN: Record<Consumer, string> = { COUNTER_SALE: "counterSale", JOB: "job", STN: "stn" };

type Job = { mileage: number | null; vehicle: { model: string | null; customModel: string | null; catalogModel: { name: string } | null } | null } | null;

const add = (row: Row, key: string, value: number) => {
  row[key] = money(Number(row[key] ?? 0) + value);
};
const byGroupThen = (key: string) => (a: Row, b: Row) => String(a.group ?? "").localeCompare(String(b.group ?? "")) || String(a[key] ?? "").localeCompare(String(b[key] ?? ""));
const mileageBand = (job: Job, limits: number[]) => (job?.mileage == null ? "mileageNone" : `mileage${bandOf(job.mileage, limits)}`);
const modelName = (job: Job) => {
  const v = job?.vehicle;
  return v ? v.catalogModel?.name || v.customModel?.trim() || v.model || "Model not recorded" : "No vehicle";
};

export class MisReportService {
  constructor(private readonly stock: StockReportService) {}

  rows(kind: string, f: ReportFilters): Promise<Row[]> | null {
    switch (kind) {
      case "stock-levels":
        return this.stockLevels(f);
      case "max-consumed":
        return this.maxConsumed(f);
      case "model-mileage-issue":
        return this.modelMileage(f);
      case "profitability":
        return this.profitability(f);
      case "percent-fill":
        return this.percentFill(f);
      case "part-rate-history":
        return this.rateHistory(f);
      case "part-bin-history":
        return this.binHistory(f);
      case "packing-list-register":
        return this.packingLists(f);
      default:
        return null;
    }
  }

  // ── Stock levels ──────────────────────────────────────────────────────────

  /**
   * Minimum / Maximum Level, Items Falling Below Minimum Level and Re-order Calculated vs Entered.
   * Levels are the branch's own where set (stock location), otherwise Part Master's.
   */
  private async stockLevels(f: ReportFilters): Promise<Row[]> {
    const end = reportEnd(f.to);
    const days = f.days ?? 90;
    const since = new Date(end.getTime() - days * DAY_MS);
    const holdings = await this.stock.holdings(f);
    const reordering = f.option === "REORDER" || f.option === "REORDER_ENTERED";
    const [backOrders, unavailable, decimalUnits] = reordering
      ? await Promise.all([this.backOrders(f), this.unavailable(f, since, end), this.decimalUnits()])
      : [new Map<string, number>(), new Map<string, number>(), new Set<string>()];
    return holdings.flatMap((h): Row[] => {
      let consumed = 0;
      // Legacy counts sales and workshop issues less returns; STNs only with "Include STN".
      const { closing } = this.stock.walk(h, "DEALER", new Map(), since, end, (m) => {
        if (m.type === "TRANSFER_OUT" && !f.includeStn) return;
        if (ISSUE_MOVEMENTS.includes(m.type) || m.type === "RETURNED") consumed -= m.quantity;
      });
      const stock = closing.quantity;
      const min = h.minimumStock || h.part.minLevel || 0;
      const max = h.maximumStock ?? (h.part.maxLevel || null);
      const reorder = h.part.reorderQty || 0;
      const head = { ...(!f.branchId && { group: h.branch }), ...partColumns(h.part) };
      if (reordering) {
        // Legacy Reorder Level Report (matched line for line on the Kia Plaza printouts, 05/06/2026 and
        // 07/03/2026): the level is the average monthly consumption plus unsupplied demand, or the entered re-order
        // quantity; what to order is the level less the closing stock and the back order, rounded up unless the
        // unit allows decimals. Only parts with something to order are listed.
        const used = Math.max(consumed, 0);
        const key = `${h.branchId}:${h.part.id}`;
        const backOrder = backOrders.get(key) ?? 0;
        const unavail = unavailable.get(key) ?? 0;
        const plan = reorderPlan(used, days, f.option === "REORDER_ENTERED" ? reorder : null, stock, backOrder, {
          unavailable: unavail,
          decimal: decimalUnits.has(h.part.uom.trim().toUpperCase()),
        });
        if (!plan) return [];
        return [{ ...head, consumed: used, unavailable: unavail, ...plan, quantity: stock, backOrder }];
      }
      if (f.option === "BELOW_MIN") {
        if (!min || stock >= min) return [];
        const orderQty = Math.max(max ?? min, min) - stock;
        return [
          {
            ...head,
            bin: h.bin,
            minLevel: min,
            maxLevel: max,
            quantity: stock,
            shortfall: min - stock,
            orderQty,
            rate: h.part.unitPrice,
            value: money(orderQty * h.part.unitPrice),
          },
        ];
      }
      if (!min && !max && !reorder) return [];
      const level = stock < min ? "Below minimum" : max != null && stock > max ? "Above maximum" : "Within levels";
      return [{ ...head, bin: h.bin, minLevel: min || null, maxLevel: max, reorderQty: reorder || null, quantity: stock, level }];
    });
  }

  /** Units each branch is still waiting for on its open indents (legacy back order), by branch and part. */
  private async backOrders(f: ReportFilters) {
    const lines = await prisma.branchIndentLine.findMany({
      where: {
        backOrderQuantity: { gt: 0 },
        indent: {
          status: { notIn: [IndentStatus.DRAFT, IndentStatus.CANCELLED, IndentStatus.REJECTED, IndentStatus.COMPLETED] },
          ...(f.branchId && { requestingBranchId: f.branchId }),
        },
      },
      select: { partId: true, backOrderQuantity: true, indent: { select: { requestingBranchId: true } } },
    });
    const out = new Map<string, number>();
    for (const l of lines) {
      const key = `${l.indent.requestingBranchId}:${l.partId}`;
      out.set(key, (out.get(key) ?? 0) + l.backOrderQuantity);
    }
    return out;
  }

  /**
   * Demand in the period the branch could not supply (legacy "Unavail. Qty": required less issued), by branch and
   * part. Legacy (AutoEnhancerParts.exe) adds up counter sales, challans, workshop requisitions, open CPOs and, with
   * "Include STN", STNs. Ours records the asked-for quantity on:
   * - workshop requisitions: required less issued (not cancelled requisitions);
   * - customer orders still open: ordered less billed and cancelled (counter sales here are billed from CPOs;
   *   bills and challans carry only what was issued, so they add nothing);
   * - with "Include STN", indents the branch supplied on an STN in the period: requested less sent and cancelled,
   *   so a part left off the STN counts in full (Kia Plaza STN 2026000031: GEAR OIL asked 6, sent 0).
   *   Upgrade: legacy repeats the whole indent quantity on every STN, so a line sent in two lots is counted short
   *   twice (CPD indent 2025000013: 16 asked, sent 1 then 15, shown short 15 then 1). Each line counts once here.
   */
  private async unavailable(f: ReportFilters, since: Date, end: Date) {
    const period = { gte: since, lt: end };
    const part = partWhere(f);
    const [requisitionLines, orderLines, indentLines] = await Promise.all([
      prisma.partRequisitionLine.findMany({
        where: {
          sparePart: part,
          requisition: { requisitionDate: period, status: { not: "CANCELLED" }, ...(f.branchId && { branchId: f.branchId }) },
        },
        select: { sparePartId: true, quantityRequired: true, quantityIssued: true, requisition: { select: { branchId: true } } },
      }),
      prisma.customerOrderLine.findMany({
        where: {
          part,
          order: {
            orderDate: period,
            status: { in: [CustomerOrderStatus.OPEN, CustomerOrderStatus.PARTLY_BILLED] },
            ...(f.branchId && { branchId: f.branchId }),
          },
        },
        select: { partId: true, orderedQuantity: true, billedQuantity: true, cancelledQuantity: true, order: { select: { branchId: true } } },
      }),
      f.includeStn
        ? prisma.branchIndentLine.findMany({
            where: {
              part,
              indent: {
                ...(f.branchId && { sourceBranchId: f.branchId }),
                // Supplied in the period: an STN (not cancelled) sent on the indent, as legacy dates it by the STN.
                stns: { some: { documentDate: period, status: { not: StnStatus.CANCELLED } } },
              },
            },
            select: { partId: true, requestedQuantity: true, dispatchedQuantity: true, cancelledQuantity: true, indent: { select: { sourceBranchId: true } } },
          })
        : [],
    ]);
    const out = new Map<string, number>();
    const short = (branchId: string, partId: string, quantity: number) => {
      if (quantity <= 0) return;
      const key = `${branchId}:${partId}`;
      out.set(key, (out.get(key) ?? 0) + quantity);
    };
    for (const l of requisitionLines) short(l.requisition.branchId, l.sparePartId, l.quantityRequired - l.quantityIssued);
    for (const l of orderLines) short(l.order.branchId, l.partId, l.orderedQuantity - l.billedQuantity - l.cancelledQuantity);
    for (const l of indentLines) short(l.indent.sourceBranchId, l.partId, l.requestedQuantity - l.dispatchedQuantity - l.cancelledQuantity);
    return out;
  }

  /** Units of measure that allow decimal quantities (UOM master "Decimal quantities allowed"), upper-cased codes. */
  private async decimalUnits() {
    const units = await prisma.workshopMaster.findMany({ where: { kind: "UOM" }, select: { code: true, attributes: true } });
    return new Set(
      units.filter((u) => (u.attributes as { decimalAllowed?: boolean } | null)?.decimalAllowed === true).map((u) => u.code.trim().toUpperCase()),
    );
  }

  // ── Consumption ───────────────────────────────────────────────────────────

  /** Stock consumed in the period (issues and STNs, less returns), with the job behind each workshop issue. */
  private async consumption(f: ReportFilters) {
    const txns = await prisma.stockTransaction.findMany({
      where: {
        type: { in: ["ISSUED", "RETURNED", "TRANSFER_OUT"] },
        createdAt: dateRange(f),
        ...(f.branchId && { branchId: f.branchId }),
        part: partWhere(f),
      },
      select: { type: true, quantity: true, referenceId: true, branchId: true, branch: { select: { name: true } }, part: partSelect },
    });
    const refs = [...new Set(txns.filter((t) => t.type !== "TRANSFER_OUT" && t.referenceId).map((t) => t.referenceId!))];
    const issuances = await prisma.partIssuance.findMany({
      where: { id: { in: refs } },
      select: { id: true, jobCard: { select: { mileage: true, vehicle: { select: { model: true, customModel: true, catalogModel: { select: { name: true } } } } } } },
    });
    // Workshop issues and returns reference the issuance; counter sales, the bill or the return.
    const jobs = new Map<string, Job>(issuances.map((i) => [i.id, i.jobCard]));
    return txns.map((t) => {
      const by: Consumer = t.type === "TRANSFER_OUT" ? "STN" : jobs.has(t.referenceId ?? "") ? "JOB" : "COUNTER_SALE";
      return { ...t, by, job: jobs.get(t.referenceId ?? "") ?? null, consumed: -t.quantity };
    });
  }

  /** The top N parts by quantity consumed, per branch, with workshop issues by mileage. */
  private async maxConsumed(f: ReportFilters): Promise<Row[]> {
    const limits = f.mileageLimits ?? DEFAULT_MILEAGE_LIMITS;
    const byPart = new Map<string, Row>();
    for (const t of await this.consumption(f)) {
      if (f.option !== "ALL" && f.option !== t.by) continue;
      const key = `${t.branchId}:${t.part.id}`;
      const row = byPart.get(key) ?? {
        ...(!f.branchId && { group: t.branch.name }),
        rank: 0,
        ...partColumns(t.part),
        counterSale: 0,
        job: 0,
        stn: 0,
        quantity: 0,
        rate: t.part.unitPrice,
        value: 0,
      };
      add(row, CONSUMER_COLUMN[t.by], t.consumed);
      add(row, "quantity", t.consumed);
      add(row, "value", t.consumed * t.part.unitPrice);
      if (t.by === "JOB") add(row, mileageBand(t.job, limits), t.consumed);
      byPart.set(key, row);
    }
    const ranked = [...byPart.values()]
      .filter((r) => Number(r.quantity) > 0)
      .sort((a, b) => String(a.group ?? "").localeCompare(String(b.group ?? "")) || Number(b.quantity) - Number(a.quantity) || String(a.partNumber).localeCompare(String(b.partNumber)));
    const topN = f.topN ?? 10;
    const rows: Row[] = [];
    let rank = 0;
    ranked.forEach((row, i) => {
      rank = i > 0 && ranked[i - 1].group === row.group ? rank + 1 : 1;
      if (rank <= topN) rows.push({ ...row, rank });
    });
    return rows;
  }

  /** Workshop issues less returns, by vehicle model and mileage at the job. */
  private async modelMileage(f: ReportFilters): Promise<Row[]> {
    const limits = f.mileageLimits ?? DEFAULT_MILEAGE_LIMITS;
    const byModelPart = new Map<string, Row>();
    for (const t of await this.consumption(f)) {
      if (t.by !== "JOB") continue;
      const group = f.branchId ? modelName(t.job) : `${t.branch.name} · ${modelName(t.job)}`;
      const key = `${group}:${t.part.id}`;
      const row = byModelPart.get(key) ?? { group, ...partColumns(t.part), quantity: 0 };
      add(row, mileageBand(t.job, limits), t.consumed);
      add(row, "quantity", t.consumed);
      byModelPart.set(key, row);
    }
    return [...byModelPart.values()].filter((r) => Number(r.quantity) !== 0).sort(byGroupThen("partNumber"));
  }

  // ── Profitability ─────────────────────────────────────────────────────────

  /**
   * Sale value against cost for each movement out: counter sales (FOC bills apart), workshop and
   * PDI jobs, STNs (at the STN rate) and stock adjustments (no sale). Cost is FIFO or dealer rate,
   * as on the stock ledger. Returns and additions to stock reverse quantity, sale and cost.
   */
  private async profitability(f: ReportFilters): Promise<Row[]> {
    const basis: Basis = f.option === "DEALER" ? "DEALER" : "FIFO";
    const { gte: start, lt: end } = dateRange(f);
    const holdings = await this.stock.holdings(f);
    const rates = await this.stock.receiptRates(holdings, basis);
    const sold: { h: Holding; m: Movement; cost: number }[] = [];
    for (const h of holdings) {
      this.stock.walk(h, basis, rates, start, end, (m, pieces) => {
        if (SOLD_MOVEMENTS.includes(m.type)) sold.push({ h, m, cost: pieces.reduce((s, p) => money(s + p.value), 0) });
      });
    }
    const [saleOf, categories] = await Promise.all([
      this.sales(sold.map((x) => x.m)),
      f.summary ? prisma.partCategory.findMany({ select: { code: true, description: true } }) : [],
    ]);
    const categoryName = new Map(categories.map((c) => [c.code, c.description]));

    const rows = new Map<string, { branch: string; type: string; row: Row }>();
    for (const { h, m, cost } of sold) {
      const { type, rate } = saleOf(m, h.part.id);
      const sign = m.quantity < 0 ? 1 : -1;
      const category = h.part.priceCategoryCode ?? "";
      const key = `${h.branchId}|${type}|${f.summary ? category : h.part.id}`;
      const entry = rows.get(key) ?? {
        branch: h.branch,
        type,
        row: {
          group: f.branchId ? type : `${h.branch} · ${type}`,
          ...(f.summary ? { category: category || null, categoryName: categoryName.get(category) ?? "No part category" } : partColumns(h.part)),
          quantity: 0,
          sales: 0,
          cost: 0,
        },
      };
      add(entry.row, "quantity", sign * Math.abs(m.quantity));
      add(entry.row, "sales", sign * Math.abs(m.quantity) * rate);
      add(entry.row, "cost", sign * cost);
      rows.set(key, entry);
    }
    return [...rows.values()]
      .sort(
        (a, b) =>
          a.branch.localeCompare(b.branch) ||
          SALE_TYPES.indexOf(a.type) - SALE_TYPES.indexOf(b.type) ||
          String(a.row.partNumber ?? a.row.category ?? "").localeCompare(String(b.row.partNumber ?? b.row.category ?? "")),
      )
      .map(({ row }) => {
        const margin = money(Number(row.sales) - Number(row.cost));
        return { ...row, margin, marginPercent: Number(row.sales) ? money((margin / Number(row.sales)) * 100) : null };
      });
  }

  /** The sale rate behind each movement (net of cash discount, before VAT) and the kind of sale. */
  private async sales(movements: Movement[]): Promise<(m: Movement, partId: string) => { type: string; rate: number }> {
    const ids = (...types: string[]) => [...new Set(movements.filter((m) => types.includes(m.type) && m.referenceId).map((m) => m.referenceId!))];
    const [billLines, returnLines, issuances, stnLines] = await Promise.all([
      prisma.invoiceLine.findMany({
        where: { invoiceId: { in: ids("ISSUED", "RETURNED") }, partId: { not: null } },
        select: { invoiceId: true, partId: true, quantity: true, rate: true, tradeDiscountPercent: true, handlingPercent: true, invoice: { select: { partsDiscountPercent: true } } },
      }),
      prisma.counterSaleReturnLine.findMany({
        where: { returnId: { in: ids("RETURNED") } },
        select: {
          returnId: true, partId: true, quantity: true, rate: true,
          invoiceLine: { select: { tradeDiscountPercent: true, handlingPercent: true } },
          saleReturn: { select: { counterSale: { select: { invoice: { select: { partsDiscountPercent: true } } } } } },
        },
      }),
      prisma.partIssuance.findMany({
        where: { id: { in: ids("ISSUED", "RETURNED") } },
        select: { id: true, jobCardLine: { select: { rate: true } }, jobCard: { select: { serviceType: { select: { preDelivery: true } } } } },
      }),
      prisma.stockTransferNoteLine.findMany({ where: { stnId: { in: ids("TRANSFER_OUT") } }, select: { stnId: true, partId: true, unitRate: true } }),
    ]);
    // A bill can carry a part on more than one line: its average net rate. FOC bills are 100% discount.
    const bills = new Map<string, { quantity: number; value: number; foc: boolean }>();
    const take = (doc: string, partId: string, quantity: number, rate: number, discountPercent: number, charges: LineCharges) => {
      const v = lineValues(quantity, rate, discountPercent, 0, charges);
      const bill = bills.get(`${doc}:${partId}`) ?? { quantity: 0, value: 0, foc: discountPercent >= 100 };
      bills.set(`${doc}:${partId}`, { ...bill, quantity: bill.quantity + quantity, value: bill.value + v.beforeVat });
    };
    billLines.forEach((l) => take(l.invoiceId, l.partId!, l.quantity, l.rate, l.invoice.partsDiscountPercent, l));
    returnLines.forEach((l) => take(l.returnId, l.partId, l.quantity, l.rate, l.saleReturn.counterSale.invoice.partsDiscountPercent, l.invoiceLine));
    const jobs = new Map(issuances.map((i) => [i.id, i]));
    const stnRates = new Map(stnLines.map((l) => [`${l.stnId}:${l.partId}`, l.unitRate]));
    return (m, partId) => {
      const ref = m.referenceId ?? "";
      if (m.type === "ADJUSTMENT") return { type: "SAN", rate: 0 };
      if (m.type === "TRANSFER_OUT") return { type: "STN", rate: stnRates.get(`${ref}:${partId}`) ?? 0 };
      const job = jobs.get(ref);
      if (job) return { type: job.jobCard?.serviceType?.preDelivery ? "PDI job" : "Workshop job", rate: job.jobCardLine?.rate ?? 0 };
      const bill = bills.get(`${ref}:${partId}`);
      // Every issue the app posts carries its bill or job; anything else (seeded stock) is not a sale.
      if (!bill) return { type: "Other issue", rate: 0 };
      return { type: bill.foc ? "FOC" : "Counter sale", rate: bill.quantity ? bill.value / bill.quantity : 0 };
    };
  }

  // ── Percent fill ──────────────────────────────────────────────────────────

  /** Ordered against supplied: CPO lines billed and indent lines sent. Open quantities are not counted. */
  private async percentFill(f: ReportFilters): Promise<Row[]> {
    const part = partWhere(f);
    const [cpoLines, indentLines] = await Promise.all([
      f.option === "INDENT"
        ? []
        : prisma.customerOrderLine.findMany({
            where: { part, order: { orderDate: dateRange(f), ...(f.branchId && { branchId: f.branchId }) } },
            select: { orderedQuantity: true, billedQuantity: true, cancelledQuantity: true, part: partSelect, order: { select: { status: true, branch: { select: { name: true } } } } },
          }),
      f.option === "CPO"
        ? []
        : prisma.branchIndentLine.findMany({
            where: { part, indent: { orderDate: dateRange(f), status: { not: IndentStatus.DRAFT }, ...(f.branchId && { sourceBranchId: f.branchId }) } },
            select: { requestedQuantity: true, dispatchedQuantity: true, part: partSelect, indent: { select: { status: true, sourceBranch: { select: { name: true } } } } },
          }),
    ]);
    const lines = [
      ...cpoLines.map((l) => {
        const open = l.order.status === CustomerOrderStatus.OPEN || l.order.status === CustomerOrderStatus.PARTLY_BILLED;
        const pending = open ? l.orderedQuantity - l.billedQuantity - l.cancelledQuantity : 0;
        return { type: "CPO", branch: l.order.branch.name, part: l.part, ordered: l.orderedQuantity, supplied: l.billedQuantity, pending };
      }),
      ...indentLines.map((l) => {
        const pending = OPEN_INDENT.includes(l.indent.status) ? Math.max(l.requestedQuantity - l.dispatchedQuantity, 0) : 0;
        return { type: "Branch indent", branch: l.indent.sourceBranch.name, part: l.part, ordered: l.requestedQuantity, supplied: l.dispatchedQuantity, pending };
      }),
    ];
    const byPart = new Map<string, Row>();
    for (const l of lines) {
      const group = f.branchId ? l.type : `${l.branch} · ${l.type}`;
      const key = `${group}|${l.part.id}`;
      const row = byPart.get(key) ?? { group, ...partColumns(l.part), orders: 0, ordered: 0, supplied: 0, notSupplied: 0, pending: 0 };
      add(row, "orders", 1);
      add(row, "ordered", l.ordered);
      add(row, "supplied", l.supplied);
      add(row, "pending", l.pending);
      add(row, "notSupplied", Math.max(l.ordered - l.supplied - l.pending, 0));
      byPart.set(key, row);
    }
    return [...byPart.values()]
      .map((row) => {
        const closed = Number(row.supplied) + Number(row.notSupplied);
        return { ...row, fill: closed ? money((Number(row.supplied) / closed) * 100) : null };
      })
      .sort(byGroupThen("partNumber"));
  }

  // ── Part history ──────────────────────────────────────────────────────────

  private async rateHistory(f: ReportFilters): Promise<Row[]> {
    const entries = await prisma.partRateHistory.findMany({
      where: {
        changedAt: dateRange(f),
        action: f.option === "DELETED" ? PartChangeAction.DELETED : { not: PartChangeAction.DELETED },
        ...(f.partId && { partId: f.partId }),
        ...(f.partFlag && { partFlag: f.partFlag }),
        ...(f.priceCategory && { priceCategoryCode: f.priceCategory }),
        // Part type is not kept in the history: the part's current type.
        ...(f.partType && { part: { partType: f.partType } }),
      },
      include: { changedBy: userSelect },
      orderBy: [{ changedAt: "asc" }, { partNumber: "asc" }],
    });
    return entries
      .filter((e) => (f.option === "RETAIL" ? e.oldRetailRate !== e.newRetailRate : f.option === "DEALER" ? e.oldDealerRate !== e.newDealerRate : true))
      .map((e) => ({
        changedAt: e.changedAt.toISOString(),
        partNumber: e.partNumber,
        description: e.description,
        flag: e.partFlag,
        category: e.priceCategoryCode,
        oldDealerRate: e.oldDealerRate,
        newDealerRate: e.newDealerRate,
        oldRetailRate: e.oldRetailRate,
        newRetailRate: e.newRetailRate,
        action: ACTION_LABEL[e.action],
        by: userName(e.changedBy),
      }));
  }

  /** Changes of a part's bin (rack location) at a branch. */
  private async binHistory(f: ReportFilters): Promise<Row[]> {
    const entries = await prisma.partBinHistory.findMany({
      where: {
        ...(f.branchId && { branchId: f.branchId }),
        // A batch number picks that count's changes whatever their date, as on the count reports.
        ...(!f.search && { changedAt: dateRange(f) }),
        part: partWhere(f),
        ...(Object.values(BinChangeSource).includes(f.option as BinChangeSource) && { source: f.option as BinChangeSource }),
        // Legacy Bin Location Updation Print: the bins one count changed.
        ...(f.search && { stockTake: { batchNumber: f.search } }),
      },
      include: {
        part: partSelect,
        branch: { select: { name: true } },
        changedBy: userSelect,
        stockTake: { select: { batchNumber: true } },
        mit: { select: { mitNumber: true } },
      },
      orderBy: { changedAt: "asc" },
    });
    return entries.map((e) => ({
      changedAt: e.changedAt.toISOString(),
      ...partColumns(e.part),
      location: e.branch.name,
      oldBin: e.oldBin,
      newBin: e.newBin,
      source: BIN_SOURCE_LABELS[e.source],
      batchNumber: e.stockTake?.batchNumber ?? (e.mit ? `MIT ${e.mit.mitNumber}` : null),
      by: userName(e.changedBy),
    }));
  }

  // ── Packing lists ─────────────────────────────────────────────────────────

  /** Packing List Cum Gate Pass for STN: each case line, or one line per packing list. */
  private async packingLists(f: ReportFilters): Promise<Row[]> {
    const found = await prisma.packingList.findMany({
      where: {
        // Legacy "for STN": a counter sale's packing list is printed from the sale.
        stnId: { not: null },
        packingDate: dateRange(f),
        ...(f.branchId && { branchId: f.branchId }),
        ...(f.otherBranchId && { stn: { destinationBranchId: f.otherBranchId } }),
      },
      select: {
        packingNumber: true,
        packingDate: true,
        gatePassNumber: true,
        dispatchMode: true,
        courierName: true,
        waybillNumber: true,
        consignmentWeight: true,
        status: true,
        branch: { select: { name: true } },
        stn: { select: { stnNumber: true, destinationBranch: { select: { name: true } } } },
        cases: {
          orderBy: { caseNumber: "asc" },
          select: { caseNumber: true, lines: { select: { quantity: true, stnLine: { select: { unitRate: true, part: { select: { partNumber: true, partFlag: true, name: true } } } } } } },
        },
      },
      orderBy: [{ packingDate: "asc" }, { packingNumber: "asc" }],
    });
    const lists = found.flatMap(({ stn, ...p }) => (stn ? [{ ...p, stn }] : []));
    type List = (typeof lists)[number];
    // Group heading and its sort key for the arrangement asked for.
    const arrange = (p: List): [string | null, string] => {
      if (f.option === "COURIER") return [p.courierName || "No courier", p.courierName ?? ""];
      if (f.option === "DATE") return [LAGOS_DATE.format(p.packingDate), p.packingDate.toISOString()];
      if (f.option === "NUMBER") return [f.summary ? null : p.packingNumber, p.packingNumber];
      return [p.stn.destinationBranch.name, p.stn.destinationBranch.name];
    };
    const sorted = lists
      .map((p) => ({ p, heading: arrange(p) }))
      .sort((a, b) => a.p.branch.name.localeCompare(b.p.branch.name) || a.heading[1].localeCompare(b.heading[1]));
    return sorted.flatMap(({ p, heading: [name] }): Row[] => {
      const head = {
        ...(name !== null && { group: f.branchId ? name : `${p.branch.name} · ${name}` }),
        packingNumber: p.packingNumber,
        date: p.packingDate.toISOString(),
        gatePass: p.gatePassNumber,
        stnNumber: p.stn.stnNumber,
        toBranch: p.stn.destinationBranch.name,
      };
      const lines = p.cases.flatMap((c) =>
        c.lines.flatMap(({ stnLine, quantity }) =>
          stnLine
            ? [{
                caseNumber: c.caseNumber,
                partNumber: stnLine.part.partNumber,
                description: stnLine.part.name,
                quantity,
                rate: stnLine.unitRate,
                value: money(quantity * stnLine.unitRate),
              }]
            : [],
        ),
      );
      if (!f.summary) return lines.map((l) => ({ ...head, ...l }));
      return [
        {
          ...head,
          mode: p.dispatchMode ? statusLabel(p.dispatchMode) : null,
          courier: p.courierName,
          waybill: p.waybillNumber,
          cases: p.cases.length,
          quantity: lines.reduce((s, l) => s + l.quantity, 0),
          weight: p.consignmentWeight,
          value: money(lines.reduce((s, l) => s + l.value, 0)),
          status: statusLabel(p.status),
        },
      ];
    });
  }
}
