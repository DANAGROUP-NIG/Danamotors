import { z } from "zod";
import { MitStatus, TransportMode } from "@prisma/client";
import { qtyNumber } from "../../shared/quantity";

const uuid = (label: string) => z.string().uuid(`Invalid ${label}`);
const optionalText = (max: number) => z.string().trim().max(max).optional();

// Legacy MIT received modes (MATERIALINTRANSITHEAD.DispatchMode since 2021): 3 courier 181, 2 air 87, 1 sea 5.
// Road was never used but is kept by decision (2026-11-25).
const receivedMode = z.enum([TransportMode.COURIER, TransportMode.AIR, TransportMode.SEA, TransportMode.ROAD], {
  errorMap: () => ({ message: "Received mode must be COURIER, AIR, SEA (ship) or ROAD" }),
});

export const importMitSchema = z.object({
  body: z.object({
    destinationBranchId: uuid("receiving branch ID"),
    invoiceNumber: z.string().trim().min(1, "Invoice number is required").max(40),
    invoiceDate: z.coerce.date().optional(),
    // The vendor (legacy MIT: Mobis and foreign suppliers such as China Dong Feng, G.I.T, Sparemate). None = Mobis.
    vendorId: uuid("vendor ID").optional(),
    // No conversionRate: the rate is Finance's (Finance → Mobis pricing), never the store's.
    physicalReceiptDate: z.coerce.date().optional(),
    receivedMode,
    remarks: optionalText(500),
    sourceFileName: optionalText(200),
    ignoreMissingParts: z.boolean().optional(),
    lines: z
      .array(
        z.object({
          orderNumber: optionalText(40),
          lineNumber: z.union([z.number().int(), z.string().trim().max(10)]).optional(),
          partNumber: z.string().trim().min(1, "Part number is required").max(40),
          partName: optionalText(200),
          quantity: qtyNumber().positive("Quantity must be above zero"),
          unitPrice: z.number().nonnegative("Unit price must be zero or more"),
          amount: z.number().nonnegative().optional(),
          caseNumber: optionalText(40),
          intRef: optionalText(40),
          weight: z.number().nonnegative().optional(),
          hsCode: optionalText(20),
        }),
      )
      .min(1, "The invoice has no lines")
      .max(5000, "An invoice can have at most 5000 lines"),
  }),
});

export const mitVendorSearchSchema = z.object({
  query: z.object({ search: z.string().trim().max(50).optional() }),
});

export const matchPartsSchema = z.object({
  body: z.object({
    partNumbers: z.array(z.string().trim().max(40)).min(1).max(5000),
  }),
});

export const createMrnSchema = z.object({
  params: z.object({ id: uuid("MIT ID") }),
  body: z
    .object({
      taxForm: optionalText(2),
      receiptDate: z.coerce.date().optional(),
      remarks: optionalText(500),
      lines: z
        .array(
          z.object({
            mitLineId: uuid("MIT line ID"),
            receivedQuantity: qtyNumber().nonnegative(),
            damagedQuantity: qtyNumber().nonnegative().optional(),
            remarks: optionalText(200),
          }),
        )
        .optional(),
    })
    .default({}),
});

export const cancelMitSchema = z.object({
  params: z.object({ id: uuid("MIT ID") }),
  body: z.object({ reason: optionalText(500) }).default({}),
});

export const cancelMrnSchema = z.object({
  params: z.object({ id: uuid("MRN ID") }),
  body: z.object({ reason: z.string().trim().min(1, "Give a reason for cancelling").max(500) }),
});

export const idParamSchema = z.object({ params: z.object({ id: uuid("ID") }) });

export const listMobisMitsSchema = z.object({
  query: z.object({
    status: z.nativeEnum(MitStatus).optional(),
    search: z.string().trim().max(50).optional(),
    branchId: z.string().uuid().optional(),
  }),
});
