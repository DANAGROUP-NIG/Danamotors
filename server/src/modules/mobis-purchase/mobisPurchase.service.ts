/**
 * Mobis purchase receiving (issue #62, Process B).
 *
 *   Mobis invoice file (MIT format) ──► import MIT ──► generate MRN ──► CPD stock
 *
 * The invoice file is the only thing ever uploaded: every other document in
 * the app is shared through the single database. Importing creates the MIT
 * (and, if asked, any parts missing from Part Master). Generating the MRN
 * records what physically arrived and posts accepted stock exactly once.
 */
import { mainPartWhere } from "../inventory/partSource";
import { discrepancyStatusFor, notifyDiscrepancyPending } from '../inventory/stockDiscrepancy';
import { cancelReason, lockReceipt, markReceiptCancelled, takeReceiptStockBack } from "../inventory/receiptCancel";
import { MitStatus, MrnSource, TransportMode } from "@prisma/client";
import prisma from "../../prisma/client";
import { BadRequestError, ConflictError, NotFoundError } from "../../shared/errors/appError";
import { ROLES } from "../../shared/constants/roles";
import { NotificationService } from "../notification/notification.service";
import { cancelSentHandheldDocuments } from "../handheld/handheld.hooks";
import { nextDocumentNumber, StockTransferService } from "../stock-transfer/stockTransfer.service";
import { DOC_TYPES, outstandingQuantity, planReceipt } from "../stock-transfer/stockTransfer.logic";
import { getMobisPricing } from "../finance/mobis-pricing.service";
import { partyName } from "../parts-report/partsReport.common";
import { isMobisVendor } from "../vendor-receipt/vendorReceipt.logic";
import {
  DEFAULT_CONVERSION_RATE,
  ImportLineInput,
  MOBIS_VENDOR,
  MRN_TAX_FORM,
  cleanImportLines,
  importTotals,
  round2,
  unitCost,
} from "./mobisPurchase.logic";

const TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 };

/** How an MIT's vendor reads in messages: "Mobis" for Mobis (none recorded = Mobis), else the vendor's name. */
const mitVendorLabel = (vendor: string | null | undefined) => (!vendor || vendor === MOBIS_VENDOR || isMobisVendor(vendor) ? "Mobis" : vendor);

export const MOBIS_NOTIFICATION_TYPES = {
  MIT_UPLOADED: "MOBIS_MIT_UPLOADED",
  MRN_POSTED: "MRN_POSTED",
} as const;

export interface ImportMitInput {
  destinationBranchId: string;
  invoiceNumber: string;
  invoiceDate?: Date;
  /** The invoice's vendor; none = Mobis. */
  vendorId?: string;
  physicalReceiptDate?: Date;
  receivedMode: TransportMode;
  remarks?: string;
  sourceFileName?: string;
  /** Leave invoice lines for parts not in Part Master off the MIT instead of rejecting the file. */
  ignoreMissingParts?: boolean;
  lines: ImportLineInput[];
}

export interface CreateMrnInput {
  taxForm?: string;
  receiptDate?: Date;
  remarks?: string;
  /** Per-line received/damaged. Anything not accounted for is recorded as short. */
  lines?: { mitLineId: string; receivedQuantity: number; damagedQuantity?: number; remarks?: string }[];
}

const userSelect = { select: { id: true, firstName: true, lastName: true } } as const;
const branchSelect = { select: { id: true, name: true, code: true } } as const;

export class MobisPurchaseService {
  private notifications = new NotificationService();

  /** Which invoice part numbers already exist in Part Master (for the upload preview). */
  async matchParts(partNumbers: string[]) {
    const wanted = [...new Set(partNumbers.map((p) => p.trim().toUpperCase()).filter(Boolean))];
    // A Mobis invoice number means the main part: its source records (local, used…) share the number.
    const parts = await prisma.sparePart.findMany({
      where: { partNumber: { in: wanted, mode: "insensitive" }, ...mainPartWhere },
      select: { id: true, partNumber: true, partFlag: true, name: true, partStatus: true, unitPrice: true },
    });
    const byNumber = new Map(parts.map((p) => [p.partNumber.toUpperCase(), p]));
    return wanted.map((partNumber) => ({ partNumber, part: byNumber.get(partNumber) ?? null }));
  }

  /**
   * Vendors an MIT can come from. Legacy's MIT took any vendor: Mobis and, at CPD, foreign suppliers (China Dong Feng
   * 32 MITs 2019-2025, G.I.T 4, Kia Motors Corp 2, Sparemate 1, Duckworth 1). Import (IMP) vendors are listed first.
   */
  async searchMitVendors(search?: string) {
    const term = search?.trim();
    const vendors = await prisma.customer.findMany({
      where: {
        OR: [{ partyStatus: "VENDOR" }, { type: "VENDOR" }],
        mergedIntoId: null,
        ...(term && {
          AND: [
            {
              OR: [
                { companyName: { contains: term, mode: "insensitive" } },
                { firstName: { contains: term, mode: "insensitive" } },
                { lastName: { contains: term, mode: "insensitive" } },
                { code: { contains: term, mode: "insensitive" } },
              ],
            },
          ],
        }),
      },
      orderBy: [{ companyName: "asc" }, { firstName: "asc" }],
      take: 50,
      select: { id: true, code: true, companyName: true, firstName: true, lastName: true, vendorType: true },
    });
    const isImport = (v: { vendorType: string | null }) => v.vendorType?.trim().toUpperCase() === "IMP";
    return vendors
      .map((v) => ({ id: v.id, code: v.code, name: partyName(v), vendorType: v.vendorType, isMobis: isMobisVendor(partyName(v)) }))
      .sort((a, b) => Number(isImport(b)) - Number(isImport(a)) || a.name.localeCompare(b.name));
  }

  /** The vendor an MIT is saved under: Mobis keeps its fixed name (none chosen = Mobis), any other vendor its own name. */
  private async mitVendor(vendorId?: string) {
    if (!vendorId) return MOBIS_VENDOR;
    const v = await prisma.customer.findUnique({
      where: { id: vendorId },
      select: { companyName: true, firstName: true, lastName: true, type: true, partyStatus: true, mergedIntoId: true },
    });
    if (!v || v.mergedIntoId || (v.partyStatus !== "VENDOR" && v.type !== "VENDOR")) throw new BadRequestError("Choose a party with Vendor status");
    const name = partyName(v);
    return isMobisVendor(name) ? MOBIS_VENDOR : name;
  }

  async importMit(input: ImportMitInput, actorId: string) {
    const invoiceNumber = input.invoiceNumber.trim();
    if (!invoiceNumber) throw new BadRequestError("The invoice number is missing");
    // The rate is set by Finance (Finance → Mobis pricing) and recorded on the MIT; its MRN costs at it.
    const { conversionRate } = await getMobisPricing();
    const vendor = await this.mitVendor(input.vendorId);
    const vendorLabel = mitVendorLabel(vendor);

    const branch = await prisma.branch.findUnique({ where: { id: input.destinationBranchId } });
    if (!branch) throw new NotFoundError("Receiving branch not found");

    // Same invoice from the same vendor. Migrated MITs carry legacy's vendor name ("MOBIS PARTS MIDDLE EAST", or none on
    // the oldest), new ones "MOBIS": every Mobis spelling is one vendor, or a legacy Mobis invoice could be loaded twice.
    const sameVendor = (other: string | null) =>
      isMobisVendor(vendor) ? !other || isMobisVendor(other) : other?.trim().toUpperCase() === vendor.trim().toUpperCase();
    const duplicate = (
      await prisma.materialInTransit.findMany({
        where: { invoiceNumber: { equals: invoiceNumber, mode: "insensitive" }, status: { not: MitStatus.CANCELLED } },
        select: { mitNumber: true, vendor: true },
      })
    ).find((m) => sameVendor(m.vendor));
    if (duplicate) {
      throw new ConflictError(`${vendorLabel} invoice ${invoiceNumber} was already imported as MIT ${duplicate.mitNumber}`);
    }

    const allLines = cleanImportLines(input.lines);

    const { mit, totals, ignored } = await prisma.$transaction(async (tx) => {
      // Matching is by part number on main parts only: local, used and repaired records share their main
      // part's number, and Mobis stock must never land on them.
      const existing = await tx.sparePart.findMany({
        where: { partNumber: { in: [...new Set(allLines.map((l) => l.partNumber))], mode: "insensitive" }, ...mainPartWhere },
        select: { id: true, partNumber: true, partFlag: true, sourceOfPartId: true },
      });
      const partByNumber = new Map(existing.map((p) => [p.partNumber.toUpperCase(), p]));

      // Parts are never created from an invoice: the user either adds them to Part Master first or
      // knowingly leaves them off this MIT.
      const ignored = [...new Set(allLines.map((l) => l.partNumber).filter((n) => !partByNumber.has(n)))];
      if (ignored.length && !input.ignoreMissingParts) {
        throw new BadRequestError(
          `${ignored.length} part(s) are not in Part Master: ${ignored.slice(0, 15).join(", ")}. ` +
            "Create them in Part Master first, or continue without them.",
        );
      }
      const lines = allLines.filter((l) => partByNumber.has(l.partNumber));
      if (!lines.length) throw new BadRequestError("None of the invoice parts are in Part Master, so there is nothing to import");
      const totals = importTotals(lines);

      const mitNumber = await nextDocumentNumber(tx, DOC_TYPES.MIT);
      const created = await tx.materialInTransit.create({
        data: {
          mitNumber,
          status: MitStatus.IN_TRANSIT,
          destinationBranchId: branch.id,
          vendor,
          invoiceNumber,
          invoiceDate: input.invoiceDate,
          conversionRate,
          receivedMode: input.receivedMode,
          physicalReceiptDate: input.physicalReceiptDate ?? new Date(),
          sourceFileName: input.sourceFileName,
          remarks: input.remarks,
          totalCases: totals.totalCases,
          totalQuantity: totals.totalQuantity,
          totalAmount: totals.totalAmount,
          createdById: actorId,
          lines: {
            create: lines.map((l) => ({
              partId: partByNumber.get(l.partNumber)!.id,
              filePartNumber: l.partNumber,
              filePartName: l.partName,
              orderNumber: l.orderNumber,
              lineNumber: l.lineNumber,
              caseNumbers: l.caseNumber,
              intRef: l.intRef,
              weight: l.weight,
              hsCode: l.hsCode,
              quantity: l.quantity,
              orderedQuantity: l.quantity,
              unitPrice: l.unitPrice,
              amount: l.amount,
            })),
          },
        },
        include: { lines: true },
      });
      return { mit: created, totals, ignored };
    }, TX_OPTIONS);

    await this.notifyStore(branch.id, {
      type: MOBIS_NOTIFICATION_TYPES.MIT_UPLOADED,
      title: `${vendorLabel} invoice uploaded`,
      message:
        `MIT ${mit.mitNumber} for ${vendorLabel} invoice ${invoiceNumber}: ${totals.totalQuantity} unit(s) on ${mit.lines.length} line(s)` +
        (totals.totalCases ? ` in ${totals.totalCases} case(s)` : "") +
        (ignored.length ? `, ${ignored.length} part(s) not in Part Master left off` : "") +
        ". Check the shipment and generate the MRN.",
      link: `/inventory/mit/${mit.id}`,
    });
    return this.getMobisMit(mit.id);
  }

  async getMobisMit(id: string) {
    const mit = await prisma.materialInTransit.findUnique({
      where: { id },
      include: {
        destinationBranch: branchSelect,
        createdBy: userSelect,
        lines: {
          orderBy: [{ orderNumber: "asc" }, { lineNumber: "asc" }],
          include: {
            part: { select: { id: true, partNumber: true, partFlag: true, name: true, partStatus: true, unitPrice: true, uom: true } },
          },
        },
        mrns: { orderBy: { createdAt: "asc" }, include: { receivedBy: userSelect, discrepancyApprovedBy: userSelect, lines: true } },
        cancelledMrns: {
          orderBy: { createdAt: "asc" },
          include: { receivedBy: userSelect, cancelledBy: userSelect, lines: true },
        },
      },
    });
    if (!mit) throw new NotFoundError("MIT not found");
    return mit;
  }

  async listMobisMits(filters: { status?: MitStatus; branchId?: string; search?: string }) {
    return prisma.materialInTransit.findMany({
      where: {
        ...(filters.status && { status: filters.status }),
        ...(filters.branchId && { destinationBranchId: filters.branchId }),
        ...(filters.search && {
          OR: [
            { mitNumber: { contains: filters.search } },
            { invoiceNumber: { contains: filters.search, mode: "insensitive" } },
            { lines: { some: { orderNumber: { contains: filters.search, mode: "insensitive" } } } },
            { lines: { some: { filePartNumber: { contains: filters.search, mode: "insensitive" } } } },
          ],
        }),
      },
      orderBy: { createdAt: "desc" },
      include: {
        destinationBranch: branchSelect,
        createdBy: userSelect,
        mrns: { orderBy: { createdAt: "asc" }, select: { id: true, mrnNumber: true, receiptDate: true, totalValue: true } },
        _count: { select: { lines: true } },
      },
      take: 300,
    });
  }

  async cancelMit(id: string, actorId: string, reason?: string) {
    const mit = await this.getMobisMit(id);
    if (mit.mrns.length) throw new ConflictError(`MIT ${mit.mitNumber} already has MRN ${mit.mrns[0].mrnNumber} and cannot be cancelled`);
    await prisma.$transaction(async (tx) => {
      const result = await tx.materialInTransit.updateMany({
        where: { id, status: { in: [MitStatus.IN_TRANSIT, MitStatus.VERIFIED] } },
        data: {
          status: MitStatus.CANCELLED,
          cancelledAt: new Date(),
          remarks: reason ? `${mit.remarks ? `${mit.remarks}\n` : ""}Cancelled: ${reason}` : mit.remarks,
        },
      });
      if (result.count !== 1) throw new ConflictError("This MIT can no longer be cancelled");
      await cancelSentHandheldDocuments(tx, { mitId: id }, "MIT cancelled", actorId);
    });
    return this.getMobisMit(id);
  }

  /** Records what arrived and posts accepted quantities to the receiving branch (CPD) once. */
  async createMrn(mitId: string, actorId: string, input: CreateMrnInput = {}) {
    const result = await prisma.$transaction(async (tx) => {
      // Lock the MIT so two MRN attempts queue here. A partly received MIT (a legacy MIT whose other lines never came on
      // its first MRN) takes the rest on a further MRN, as in legacy.
      const locked = await tx.$queryRaw<{ status: MitStatus }[]>`
        SELECT "status" FROM "MaterialInTransit" WHERE "id" = ${mitId} FOR UPDATE`;
      if (!locked[0]) throw new NotFoundError("MIT not found");
      const receivable: MitStatus[] = [MitStatus.IN_TRANSIT, MitStatus.VERIFIED, MitStatus.PARTIALLY_RECEIVED];
      if (!receivable.includes(locked[0].status)) {
        throw new ConflictError(`Cannot generate an MRN for an MIT in ${locked[0].status} status`);
      }
      const mit = await tx.materialInTransit.findUniqueOrThrow({
        where: { id: mitId },
        include: { lines: { include: { part: { select: { partNumber: true, partFlag: true } } } }, mrns: { select: { mrnNumber: true } } },
      });
      if (mit.mrns.length && mit.lines.every((l) => outstandingQuantity(l) <= 0)) {
        throw new ConflictError(`MIT ${mit.mitNumber} already has MRN ${mit.mrns.map((m) => m.mrnNumber).join(", ")}`);
      }

      // The MRN closes the MIT: anything still outstanding and not received or damaged is recorded as short.
      const plan = planReceipt(
        mit.lines,
        input.lines?.map(({ mitLineId, ...rest }) => ({ lineId: mitLineId, ...rest })),
        true,
      );
      const rate = mit.conversionRate ?? DEFAULT_CONVERSION_RATE;
      const lineById = new Map(mit.lines.map((l) => [l.id, l]));
      const now = new Date();
      const mrnNumber = await nextDocumentNumber(tx, DOC_TYPES.MRN, now);

      const mrnLines = plan.lines.map((p) => {
        const mitLine = lineById.get(p.lineId)!;
        const cost = unitCost(mitLine.unitPrice, rate);
        return {
          mitLineId: p.lineId,
          partId: mitLine.partId,
          receivedQuantity: p.receivedQuantity,
          damagedQuantity: p.damagedQuantity,
          shortQuantity: p.shortQuantity,
          unitPrice: mitLine.unitPrice,
          unitCost: cost,
          amount: round2(cost * p.receivedQuantity),
          remarks: p.remarks,
        };
      });
      const totalValue = round2(mrnLines.reduce((s, l) => s + l.amount, 0));

      const mrn = await tx.materialReceiptNote.create({
        data: {
          mrnNumber,
          source: MrnSource.MOBIS,
          mitId: mit.id,
          receivingBranchId: mit.destinationBranchId,
          vendor: mit.vendor ?? MOBIS_VENDOR,
          invoiceNumber: mit.invoiceNumber,
          taxForm: input.taxForm?.trim() || MRN_TAX_FORM,
          conversionRate: rate,
          receiptDate: input.receiptDate ?? now,
          remarks: input.remarks,
          totalReceived: plan.totals.received,
          totalDamaged: plan.totals.damaged,
          totalShort: plan.totals.short,
          totalValue,
          // Damaged or short units wait for S/E approval (stockDiscrepancy.ts).
          discrepancyStatus: discrepancyStatusFor(plan.totals),
          receivedById: actorId,
          lines: { create: mrnLines },
        },
      });

      for (const line of mrnLines) {
        // The MIT line check constraint rejects anything beyond the invoiced quantity.
        await tx.materialInTransitLine.update({
          where: { id: line.mitLineId },
          data: {
            receivedQuantity: { increment: line.receivedQuantity },
            damagedQuantity: { increment: line.damagedQuantity },
            shortQuantity: { increment: line.shortQuantity },
          },
        });
        if (line.receivedQuantity > 0) {
          await tx.inventoryStock.upsert({
            where: { branchId_partId: { branchId: mit.destinationBranchId, partId: line.partId } },
            update: { quantity: { increment: line.receivedQuantity } },
            create: { branchId: mit.destinationBranchId, partId: line.partId, quantity: line.receivedQuantity },
          });
          await tx.stockTransaction.create({
            data: {
              branchId: mit.destinationBranchId,
              partId: line.partId,
              type: "RECEIVED",
              quantity: line.receivedQuantity,
              referenceId: mrn.id,
              notes: `MRN ${mrnNumber} for ${mitVendorLabel(mit.vendor)} invoice ${mit.invoiceNumber ?? ""} (MIT ${mit.mitNumber})`.trim(),
              recordedById: actorId,
            },
          });
        }
      }

      await tx.materialInTransit.update({ where: { id: mit.id }, data: { status: MitStatus.RECEIVED } });
      await cancelSentHandheldDocuments(tx, { mitId: mit.id }, `Received on MRN ${mrnNumber} before the handheld result was uploaded`, actorId);
      return { mrnNumber, mit, totals: plan.totals, totalValue };
    }, TX_OPTIONS);

    const { mit, totals } = result;
    await this.notifyStore(mit.destinationBranchId, {
      type: MOBIS_NOTIFICATION_TYPES.MRN_POSTED,
      title: `${mitVendorLabel(mit.vendor)} stock received`,
      message:
        `MRN ${result.mrnNumber} posted ${totals.received} unit(s) from ${mitVendorLabel(mit.vendor)} invoice ${mit.invoiceNumber} (MIT ${mit.mitNumber})` +
        (totals.damaged ? `, ${totals.damaged} damaged` : "") +
        (totals.short ? `, ${totals.short} short` : "") +
        ".",
      link: `/inventory/mit/${mit.id}`,
    });
    if (discrepancyStatusFor(totals)) {
      await notifyDiscrepancyPending({
        mrnNumber: result.mrnNumber,
        receivingBranchId: mit.destinationBranchId,
        totalDamaged: totals.damaged,
        totalShort: totals.short,
        document: `${mitVendorLabel(mit.vendor)} invoice ${mit.invoiceNumber}, MIT ${mit.mitNumber}`,
        link: `/inventory/mit/${mit.id}`,
      });
    }
    // Mobis stock is what usually fills the branch back orders CPD is holding.
    await new StockTransferService().notifyBackOrdersPickable(
      mit.destinationBranchId,
      mit.lines.map((l) => l.partId),
    );
    return this.getMobisMit(mitId);
  }

  /**
   * Cancels a Mobis MRN posted in error (legacy MRN status C). Its stock comes back out, the MIT lines give back what
   * the MRN recorded and the MIT goes back in transit (partly received if another MRN on it stays live), so the invoice
   * can be received again on a new MRN. The MRN keeps
   * its number and points at the MIT it released. Only while every received unit is still in stock.
   */
  async cancelMrn(id: string, actorId: string, rawReason: string) {
    const reason = cancelReason(rawReason);
    const head = await prisma.materialReceiptNote.findUnique({ where: { id }, select: { source: true, mitId: true, cancelledMitId: true } });
    if (!head || head.source !== MrnSource.MOBIS) throw new NotFoundError("MRN not found");
    const mitId = head.mitId ?? head.cancelledMitId!;

    await prisma.$transaction(async (tx) => {
      // MIT first, then the MRN: the order createMrn locks them in.
      await tx.$queryRaw`SELECT id FROM "MaterialInTransit" WHERE id = ${mitId} FOR UPDATE`;
      await lockReceipt(tx, id);
      const mrn = await tx.materialReceiptNote.findUniqueOrThrow({
        where: { id },
        include: { lines: { include: { part: { select: { partNumber: true } } } }, mit: { select: { id: true, mitNumber: true, remarks: true } } },
      });
      if (mrn.cancelledAt || !mrn.mit) throw new ConflictError(`MRN ${mrn.mrnNumber} is already cancelled`);
      // Another live MRN on the MIT keeps it partly received; with none it goes back in transit.
      const others = await tx.materialReceiptNote.count({ where: { mitId: mrn.mit.id, id: { not: mrn.id } } });
      const label = `MRN ${mrn.mrnNumber}`;
      await takeReceiptStockBack(tx, mrn, { type: "RECEIVED", label, reason, actorId });
      for (const line of mrn.lines) {
        if (!line.mitLineId) continue;
        await tx.materialInTransitLine.update({
          where: { id: line.mitLineId },
          data: {
            receivedQuantity: { decrement: line.receivedQuantity },
            damagedQuantity: { decrement: line.damagedQuantity },
            shortQuantity: { decrement: line.shortQuantity },
          },
        });
      }
      await markReceiptCancelled(tx, mrn, reason, actorId, { mitId: null, cancelledMitId: mrn.mit.id });
      await tx.materialInTransit.update({
        where: { id: mrn.mit.id },
        data: {
          status: others ? MitStatus.PARTIALLY_RECEIVED : MitStatus.IN_TRANSIT,
          remarks: `${mrn.mit.remarks ? `${mrn.mit.remarks}\n` : ""}${label} cancelled: ${reason}`,
        },
      });
    }, TX_OPTIONS);

    return this.getMobisMit(mitId);
  }

  async listMrns(branchId?: string) {
    // Transfer MRNs share the table; this register lists Mobis receipts only.
    return prisma.materialReceiptNote.findMany({
      where: { source: MrnSource.MOBIS, ...(branchId && { receivingBranchId: branchId }) },
      orderBy: { createdAt: "desc" },
      include: {
        receivingBranch: branchSelect,
        receivedBy: userSelect,
        mit: { select: { id: true, mitNumber: true } },
        cancelledMit: { select: { id: true, mitNumber: true } },
      },
      take: 300,
    });
  }

  async getMrn(id: string) {
    const mrn = await prisma.materialReceiptNote.findUnique({
      where: { id },
      include: {
        receivingBranch: branchSelect,
        receivedBy: userSelect,
        mit: { select: { id: true, mitNumber: true, invoiceNumber: true } },
        cancelledMit: { select: { id: true, mitNumber: true, invoiceNumber: true } },
        cancelledBy: userSelect,
        lines: {
          include: {
            part: { select: { id: true, partNumber: true, partFlag: true, name: true } },
            mitLine: { select: { orderNumber: true, lineNumber: true, caseNumbers: true } },
          },
        },
      },
    });
    if (!mrn || mrn.source !== MrnSource.MOBIS) throw new NotFoundError("MRN not found");
    return mrn;
  }

  /** CPD store managers and general store managers, one notification each. */
  private async notifyStore(branchId: string, payload: { type: string; title: string; message: string; link: string }) {
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        OR: [
          { role: { name: ROLES.GENERAL_STORE_MANAGER } },
          { role: { name: ROLES.BRANCH_STORE_MANAGER }, branchId },
        ],
      },
      select: { id: true },
    });
    await this.notifications.notifyUsers(
      users.map((u) => u.id),
      { ...payload, branchId },
    );
  }
}

export default MobisPurchaseService;
