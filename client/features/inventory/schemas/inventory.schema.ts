import { z } from "zod";

/** Empty inputs become undefined so optional numbers are simply left out. */
const optionalNumber = (label: string) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
    z
      .number({ invalid_type_error: `${label} must be a number` })
      .nonnegative(`${label} must be 0 or more`)
      .optional(),
  );

const optionalText = (max: number) => z.string().trim().max(max, `Max ${max} characters`).optional();

const unitRate = (keepZero: boolean) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
    keepZero
      ? z.number({ required_error: "Unit rate is required", invalid_type_error: "Unit rate must be a number" }).nonnegative("Unit rate must be 0 or more")
      : z
          .number({ required_error: "Unit rate is required", invalid_type_error: "Unit rate must be a number" })
          .positive("Unit rate must be greater than zero"),
  );

/** Mirrors the backend Part Master validation (createPartMasterSchema). */
const buildPartMasterSchema = (keepZeroRate: boolean) => z
  .object({
    partNumber: z.string().trim().min(1, "Part number is required").max(40, "Max 40 characters"),
    name: z.string().trim().min(1, "Part description is required").max(200, "Max 200 characters"),
    uom: z.string().trim().min(1, "Unit of measure is required").max(20, "Max 20 characters"),
    taxCategory: optionalText(50),
    minLevel: optionalNumber("Minimum level"),
    maxLevel: optionalNumber("Maximum level"),
    reorderQty: optionalNumber("Reorder quantity"),
    unitRate: unitRate(keepZeroRate),
    retailRate: optionalNumber("Retail rate"),
    taxable: z.boolean(),
    partFlag: z.string().trim().min(1, "Purchase source is required").max(2, "Purchase source must be 1 or 2 characters"),
    partType: z.enum(["S", "O", "A"]),
    priceCategoryCode: z.string().optional(),
    partStatus: z.enum(["ACTIVE", "BLOCKED"]),
    warrantyApplicable: z.boolean(),
    warrantyRate: optionalNumber("Warranty rate"),
    vehicleSystem: optionalText(20),
    vehicleGroup: optionalText(20),
    /** Comma-separated model codes; blank = all models. */
    applicableModels: optionalText(2000),
    moq: optionalNumber("MOQ"),
    conversionFactor: optionalNumber("Conversion factor"),
    basicRate: optionalNumber("Base rate"),
    nspDate: z.string().optional(),
    nlaDate: z.string().optional(),
    blockReserve: z.boolean(),
    includeInTopN: z.boolean(),
    topMover: z.boolean(),
    underAmc: z.boolean(),
  })
  .refine((d) => d.minLevel == null || d.maxLevel == null || d.maxLevel >= d.minLevel, {
    message: "Maximum level must be greater than or equal to minimum level",
    path: ["maxLevel"],
  });

export const partMasterSchema = buildPartMasterSchema(false);
/**
 * Editing a part whose dealer rate is already 0 (50 migrated legacy parts, none in stock): the unchanged 0 may stay so
 * the part can still be corrected or blocked. Only changed fields are sent, and the server refuses a rate set to 0.
 */
export const partMasterSchemaKeepingZeroRate = buildPartMasterSchema(true);

/** Parsed values (numbers) and raw input values (number inputs give strings). */
export type PartMasterFormValues = z.infer<typeof partMasterSchema>;
export type PartMasterFormInput = z.input<typeof partMasterSchema>;

export const alternatePartSchema = z.object({
  partNumber: z.string().trim().min(1, "Part number is required").max(40, "Max 40 characters"),
  name: z.string().trim().min(1, "Part description is required").max(200, "Max 200 characters"),
});

export type AlternatePartFormValues = z.infer<typeof alternatePartSchema>;
