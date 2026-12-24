import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { BadRequestError } from "../../shared/errors/appError";

export type Upload = { type: string; fileName: string; mimeType: string; contentBase64: string };
const signatures = new Map([
  ["application/pdf", Buffer.from("%PDF-")],
  ["image/jpeg", Buffer.from("ffd8ff", "hex")],
  ["image/png", Buffer.from("89504e470d0a1a0a", "hex")],
]);

export function validateFile(file: Upload) {
  const bytes = Buffer.from(file.contentBase64, "base64");
  const signature = signatures.get(file.mimeType);
  if (!signature || !bytes.subarray(0, signature.length).equals(signature)
      || bytes.toString("base64") !== file.contentBase64 || bytes.length > 2 * 1024 * 1024)
    throw new BadRequestError("Choose a valid PDF, JPG or PNG file up to 2 MB.");
  return bytes.length;
}

interface DocumentStorage {
  save(tx: Prisma.TransactionClient, customerId: string, actorId: string, file: Upload): Promise<string>;
  read(tx: Prisma.TransactionClient, id: string): Promise<{ bytes: Buffer; fileName: string; mimeType: string } | null>;
}
export const creditDocuments: DocumentStorage = {
  async save(tx, customerId, uploadedById, file) {
    const id = randomUUID();
    await tx.customerDocument.create({ data: {
      ...file, id, customerId, uploadedById, sizeBytes: validateFile(file),
      documentType: file.type, url: `/credit-control/documents/${id}`,
    }, select: { id: true } });
    return id;
  },
  async read(tx, id) {
    const file = await tx.customerDocument.findUnique({ where: { id }, select: {
      contentBase64: true, fileName: true, mimeType: true, creditFile: { select: { pdf: true } },
    } });
    const bytes = file?.contentBase64 ? Buffer.from(file.contentBase64, "base64") : file?.creditFile?.pdf;
    return bytes ? { bytes: Buffer.from(bytes), fileName: file?.fileName ?? "credit-document.pdf", mimeType: file?.mimeType ?? "application/pdf" } : null;
  },
};
