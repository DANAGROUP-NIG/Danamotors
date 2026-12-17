import { MrnDiscrepancyStatus, Prisma } from "@prisma/client";
import { BadRequestError, ConflictError } from "../../shared/errors/appError";

/**
 * Cancelling a receipt (vendor MRN, Mobis MRN or SRN), as legacy did (MRN status C, SRN cancel = Y): the record and
 * its number stay, its received stock is taken back out by dated reversal movements, and it drops out of registers
 * and totals. Only while every received unit is still in stock at the branch. The caller releases whatever the
 * receipt was raised against (MIT, STN) so the goods can be received again on a new document.
 */
type Tx = Prisma.TransactionClient;

export interface CancellableReceipt {
  id: string;
  mrnNumber: string;
  receivingBranchId: string;
  cancelledAt: Date | null;
  discrepancyStatus: MrnDiscrepancyStatus | null;
  lines: { partId: string; receivedQuantity: number; part: { partNumber: string } }[];
}

export function cancelReason(raw: string | undefined | null): string {
  const reason = raw?.trim();
  if (!reason) throw new BadRequestError("Give a reason for cancelling");
  return reason;
}

/** Locks the receipt row; call after locking the MIT or STN it belongs to (the order receiving takes). */
export async function lockReceipt(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "MaterialReceiptNote" WHERE id = ${id} FOR UPDATE`;
}

/** Takes every received unit back out of the receiving branch's stock, one reversal movement per line. */
export async function takeReceiptStockBack(
  tx: Tx,
  receipt: CancellableReceipt,
  opts: { type: "RECEIVED" | "TRANSFER_IN"; label: string; reason: string; actorId: string },
) {
  if (receipt.cancelledAt) throw new ConflictError(`${opts.label} is already cancelled`);
  // Same part order as everywhere else that locks stock rows.
  for (const line of [...receipt.lines].sort((a, b) => a.partId.localeCompare(b.partId))) {
    const qty = line.receivedQuantity;
    if (!(qty > 0)) continue;
    const taken = await tx.inventoryStock.updateMany({
      where: { branchId: receipt.receivingBranchId, partId: line.partId, quantity: { gte: qty } },
      data: { quantity: { decrement: qty } },
    });
    if (taken.count !== 1) {
      throw new ConflictError(
        `${line.part.partNumber}: fewer than ${qty} are left in stock; part of ${opts.label} has been used, so it cannot be cancelled`,
      );
    }
    await tx.stockTransaction.create({
      data: {
        branchId: receipt.receivingBranchId,
        partId: line.partId,
        type: opts.type,
        quantity: -qty,
        referenceId: receipt.id,
        notes: `${opts.label} cancelled: ${line.part.partNumber} ${qty} taken back out (${opts.reason})`,
        recordedById: opts.actorId,
      },
    });
  }
}

/** Stamps the receipt cancelled (who, when, why), drops a pending S/E approval and logs the change. */
export async function markReceiptCancelled(
  tx: Tx,
  receipt: CancellableReceipt,
  reason: string,
  actorId: string,
  extra: Prisma.MaterialReceiptNoteUncheckedUpdateInput = {},
) {
  await tx.materialReceiptNote.update({
    where: { id: receipt.id },
    data: {
      cancelledAt: new Date(),
      cancelledById: actorId,
      cancelReason: reason,
      // Nothing left to approve on a cancelled receipt; an approval already given stays on record.
      ...(receipt.discrepancyStatus === MrnDiscrepancyStatus.PENDING && { discrepancyStatus: null }),
      ...extra,
    },
  });
  await tx.materialReceiptNoteEdit.create({
    data: { mrnId: receipt.id, field: "status", oldValue: "Posted", newValue: "Cancelled", reason, editedById: actorId },
  });
}
