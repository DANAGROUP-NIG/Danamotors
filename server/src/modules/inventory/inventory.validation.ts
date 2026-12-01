import { PartRole } from "@prisma/client/wasm";
import { z } from "zod";
import { PART_SOURCE_CODES } from "./partSource";

enum PartStatus {
  ACTIVE,
  BLOCKED,
}

export const partIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid spare part ID"),
  }),
});

export const purchaseRequestIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid purchase request ID"),
  }),
});

export const partIssuanceIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid part issuance ID"),
  }),
});

export const partReturnIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid part return ID"),
  }),
});

export const transferIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid transfer ID"),
  }),
});

export const createSparePartSchema = z.object({
  body: z.object({
    partNumber: z.string().min(1, "Part number is required"),
    name: z.string().min(1, "Name is required"),
    unitPrice: z.number().nonnegative().optional(),
    branchStock: z
      .array(
        z.object({
          branchId: z.string().uuid("Invalid branch ID"),
          quantity: z.number().int().nonnegative("Quantity must be 0 or more"),
          minimumStock: z.number().int().nonnegative().optional(),
          rackLocation: z.string().max(100).optional(),
        }),
      )
      .optional(),
  }),
});

export const updateSparePartSchema = z.object({
  body: z.object({
    name: z.string().optional(),
    unitPrice: z.number().nonnegative().optional(),
  }),
  params: z.object({
    id: z.string().uuid("Invalid spare part ID"),
  }),
});

export const createAlternatePartSchema = z.object({
  body: z.object({
    ...createSparePartSchema.shape.body.shape,
    confirmDifferentPart: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().uuid("Invalid main part ID"),
  }),
});

export const listPartsFilterQuerySchema = z.object({
  query: z.object({
    page: z.number().int().min(1).default(1).optional(),
    pageSize: z.number().int().min(1).default(20).optional(),
    partCode: z.string().optional(),
    partNumber: z.string().optional(),
    name: z.string().optional(),
    partStatus: z.nativeEnum(PartStatus).optional(),
  }),
});

const partStatusEnum = z.enum(["ACTIVE", "BLOCKED"]);

// Legacy partmast fields from the Part screen (classification and ordering).
export const legacyPartFields = {
  vehicleSystem: z.string().trim().max(20).nullable().optional(),
  vehicleGroup: z.string().trim().max(20).nullable().optional(),
  applicableModels: z.array(z.string().trim().min(1).max(20)).max(200).optional(),
  moq: z.number().positive('MOQ must be greater than zero').nullable().optional(),
  conversionFactor: z.number().positive('Conversion factor must be greater than zero').optional(),
  basicRate: z.number().nonnegative('Base rate must be 0 or more').nullable().optional(),
  nspDate: z.coerce.date().nullable().optional(),
  nlaDate: z.coerce.date().nullable().optional(),
  blockReserve: z.boolean().optional(),
  includeInTopN: z.boolean().optional(),
  topMover: z.boolean().optional(),
  underAmc: z.boolean().optional(),
};
export type LegacyPartFields = z.infer<z.ZodObject<typeof legacyPartFields>>;

const basePartMasterFields = {
  partCode: z
    .string()
    .min(1, "Part code is required")
    .max(50, "Part code must be 50 characters or less"),
  partNumber: z.string().min(1, "Part number is required"),
  name: z.string().min(1, "Name is required"),
  uom: z.string().min(1, "Unit of measure is required"),
  taxCategory: z.string().optional(),
  taxForm: z.string().optional(),
  minLevel: z
    .number()
    .nonnegative("Minimum level must be 0 or more")
    .optional(),
  maxLevel: z
    .number()
    .nonnegative("Maximum level must be 0 or more")
    .optional(),
  reorderQty: z
    .number()
    .nonnegative("Reorder quantity must be 0 or more")
    .optional(),
  unitRate: z.number().positive("Unit rate must be greater than zero"),
  retailRate: z
    .number()
    .nonnegative("Retail rate must be 0 or more")
    .optional(),
  taxable: z.boolean().optional(),
  partFlag: z
    .string()
    .trim()
    .min(1, "Part flag is required")
    .max(2, "Part flag must be 1 or 2 characters")
    .optional(),
  // Legacy part type: S spare part, O oil, A accessory.
  partType: z.enum(["S", "O", "A"], { message: "Part type must be S (spare part), O (oil) or A (accessory)" }).optional(),
  priceCategoryCode: z
    .string()
    .trim()
    .toUpperCase()
    .max(2, "Part category must be 1 or 2 characters")
    .optional(),
  // Legacy partmast.WTYAPPLICABLE / warrrate.
  warrantyApplicable: z.boolean().optional(),
  warrantyRate: z.number().nonnegative('Warranty rate must be 0 or more').nullable().optional(),
  // The user confirmed a number that differs from an existing part only by spacing or case is a different part.
  confirmDifferentPart: z.boolean().optional(),
  ...legacyPartFields,
};

export const createPartMasterSchema = z.object({
  body: z
    .object({
      ...basePartMasterFields,
      partStatus: partStatusEnum.optional(),
      role: z.literal("MAIN").optional(),
    })
    .omit({ partCode: true })
    .refine(
      (data) => {
        if (data.minLevel == null || data.maxLevel == null) return true;
        return data.maxLevel >= data.minLevel;
      },
      {
        message: "Maximum level must be greater than or equal to minimum level",
        path: ["maxLevel"],
      },
    ),
});

export const updatePartMasterSchema = z.object({
  body: z
    .object({
      partCode: basePartMasterFields.partCode.optional(),
      partNumber: basePartMasterFields.partNumber.optional(),
      name: basePartMasterFields.name.optional(),
      uom: basePartMasterFields.uom.optional(),
      taxCategory: basePartMasterFields.taxCategory,
      taxForm: basePartMasterFields.taxForm,
      minLevel: basePartMasterFields.minLevel,
      maxLevel: basePartMasterFields.maxLevel,
      reorderQty: basePartMasterFields.reorderQty,
      unitRate: basePartMasterFields.unitRate.optional(),
      retailRate: basePartMasterFields.retailRate,
      taxable: basePartMasterFields.taxable,
      partFlag: basePartMasterFields.partFlag,
      partType: basePartMasterFields.partType,
      priceCategoryCode: basePartMasterFields.priceCategoryCode.nullable(),
      warrantyApplicable: basePartMasterFields.warrantyApplicable,
      warrantyRate: basePartMasterFields.warrantyRate,
      partStatus: partStatusEnum.optional(),
      confirmDifferentPart: basePartMasterFields.confirmDifferentPart,
      ...legacyPartFields,
    })
    .refine(
      (data) => {
        if (data.minLevel == null || data.maxLevel == null) return true;
        return data.maxLevel >= data.minLevel;
      },
      {
        message: "Maximum level must be greater than or equal to minimum level",
        path: ["maxLevel"],
      },
    ),
  params: z.object({
    id: z.string().uuid("Invalid part ID"),
  }),
});

export const partMasterIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid part ID"),
  }),
});

export const partSourcesQuerySchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid part ID"),
  }),
  query: z.object({
    branchId: z.string().uuid("Invalid branch ID").optional(),
  }),
});

export const createSourceRecordSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid main part ID"),
  }),
  body: z
    .object({
      source: z.enum(PART_SOURCE_CODES, { message: "Unknown part source" }),
      partNumber: z.string().trim().min(1, "Part number is required").max(40, "Part number must be 40 characters or less"),
      dealerRate: z.number().finite().positive("Dealer rate must be greater than zero"),
      // Omitted: L (local consumable, 1.5x) for local, used and repaired records, else the main part's category.
      priceCategoryCode: z.string().trim().toUpperCase().max(2, "Part category must be 1 or 2 characters").nullable().optional(),
      confirmDifferentPart: z.boolean().optional(),
    })
    .strict(),
});

export const listPartsQuerySchema = z.object({
  query: z.object({
    partCode: z.string().optional(),
    partNumber: z.string().optional(),
    name: z.string().optional(),
    partStatus: partStatusEnum.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const listPartsQueryWithFiltersSchema = z.object({
  query: z.object({
    partCode: z.string().optional(),
    partNumber: z.string().optional(),
    name: z.string().optional(),
    priceCategoryCode: z.string().trim().toUpperCase().max(2).optional(),
    partStatus: partStatusEnum.optional(),
    role: z.nativeEnum(PartRole).optional(),
    mainPartId: z.string().uuid().optional(), // add
    search: z.string().optional(), // add
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const createPurchaseRequestSchema = z.object({
  body: z.object({
    sparePartId: z.string().uuid("Invalid spare part ID"),
    requestedById: z.string().uuid("Invalid requester ID"),
    quantity: z.number().int().positive("Quantity must be positive"),
    status: z.string().optional(),
    approvalNotes: z.string().optional(),
  }),
});

export const updatePurchaseRequestStatusSchema = z.object({
  body: z.object({
    status: z.string().min(1, "Status is required"),
    approvalNotes: z.string().optional(),
  }),
  params: z.object({
    id: z.string().uuid("Invalid purchase request ID"),
  }),
});

export const createPartIssuanceSchema = z.object({
  body: z.object({
    sparePartId: z.string().uuid("Invalid spare part ID"),
    branchId: z.string().uuid("Invalid branch ID"),
    jobCardId: z.string().uuid("Invalid job card ID").optional(),
    issuedById: z.string().uuid("Invalid issuer ID"),
    quantity: z.number().int().positive("Quantity must be positive"),
    notes: z.string().optional(),
  }),
});

export const createPartReturnSchema = z.object({
  body: z.object({
    partIssuanceId: z.string().uuid("Invalid part issuance ID"),
    branchId: z.string().uuid("Invalid branch ID"),
    // The controller always derives the actor from the authenticated session.
    returnedById: z.string().uuid("Invalid returner ID").optional(),
    quantity: z.number().int().positive("Quantity must be positive"),
    reason: z.string().optional(),
    status: z.string().optional(),
  }),
});

/** STOCKED = opening stock for a new part; ADJUSTMENT = a stock adjustment (SAN Register). */
export const STOCK_ADJUST_TYPES = ["STOCKED", "ADJUSTMENT"] as const;
export type StockAdjustType = (typeof STOCK_ADJUST_TYPES)[number];

export const adjustStockSchema = z.object({
  body: z.object({
    branchId: z.string().uuid("Invalid branch ID"),
    partId: z.string().uuid("Invalid part ID"),
    quantity: z
      .number()
      .int("Quantity must be an integer")
      .refine((q) => q !== 0, "Quantity cannot be 0"),
    type: z.enum(STOCK_ADJUST_TYPES, { message: "Type must be STOCKED (opening stock) or ADJUSTMENT" }),
    notes: z.string().max(500).optional(),
  }),
});

export const createTransferSchema = z.object({
  body: z.object({
    requestingBranchId: z.string().uuid("Invalid requesting branch ID"),
    sourceBranchId: z.string().uuid("Invalid source branch ID"),
    notes: z.string().optional(),
    items: z
      .array(
        z.object({
          partId: z.string().uuid("Invalid part ID"),
          requestedQuantity: z
            .number()
            .int()
            .positive("Quantity must be positive"),
        }),
      )
      .min(1, "At least one item is required"),
  }),
});

export const updateTransferStatusSchema = z.object({
  body: z.object({
    notes: z.string().optional(),
    items: z
      .array(
        z.object({
          id: z.string().uuid("Invalid item ID"),
          dispatchedQuantity: z.number().int().nonnegative().optional(),
          receivedQuantity: z.number().int().nonnegative().optional(),
        }),
      )
      .optional(),
  }),
  params: z.object({
    id: z.string().uuid("Invalid transfer ID"),
  }),
});

export const branchIdParamSchema = z.object({
  params: z.object({
    branchId: z.string().uuid("Invalid branch ID"),
  }),
});

export const branchPartParamSchema = z.object({
  params: z.object({
    branchId: z.string().uuid("Invalid branch ID"),
    partId: z.string().uuid("Invalid part ID"),
  }),
});

export const partQueryQuerySchema = z.object({
  query: z.object({
    partNumber: z.string().trim().min(1, "Enter a part number").max(40),
    branchId: z.string().uuid("Invalid branch ID").optional(),
  }),
});

// The browser reads the whole Mobis price list and sends it in batches of up to 2,000 rows.
export const PRICE_LIST_BATCH_MAX = 2000;

export const importPriceListSchema = z.object({
  body: z.object({
    rows: z
      .array(
        z.object({
          partNumber: z.string().trim().min(1, "Part number is required").max(40),
          name: z.string().trim().min(1, "Part name is required").max(200),
          partFlag: z.string().trim().max(2).optional(),
          priceCategoryCode: z.string().trim().max(2).nullable().optional(),
          dealerRate: z.number().positive("Dealer rate must be greater than zero"),
          retailRate: z.number().nonnegative().nullable().optional(),
        }),
      )
      .min(1, "No price list rows")
      .max(PRICE_LIST_BATCH_MAX, `Send at most ${PRICE_LIST_BATCH_MAX} rows at a time`),
  }),
});

export const createPartFromCatalogueSchema = z.object({
  params: z.object({ partNumber: z.string().trim().min(1).max(40) }),
  body: z.object({ confirmDifferentPart: z.boolean().optional() }).optional(),
});

export const similarPartsQuerySchema = z.object({
  query: z.object({
    partNumber: z.string().min(1, "Enter a part number").max(40),
    excludeId: z.string().uuid("Invalid part ID").optional(),
  }),
});

const optionalLocationText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Max ${max} characters`)
    .transform((v) => v || null)
    .nullable()
    .optional();

export const updateStockLocationSchema = z.object({
  params: z.object({
    branchId: z.string().uuid("Invalid branch ID"),
    partId: z.string().uuid("Invalid part ID"),
  }),
  body: z
    .object({
      rackLocation: optionalLocationText(40),
      binCard: optionalLocationText(20),
      minimumStock: z
        .number()
        .int()
        .nonnegative("Minimum stock must be 0 or more")
        .optional(),
      maximumStock: z
        .number()
        .int()
        .nonnegative("Maximum stock must be 0 or more")
        .nullable()
        .optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" }),
});

export const stockQuerySchema = z.object({
  query: z.object({
    branchId: z.string().uuid("Invalid branch ID").optional(),
    partId: z.string().uuid("Invalid part ID").optional(),
    search: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
});
