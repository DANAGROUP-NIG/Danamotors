/**
 * One vehicle master (server: vehicle-master.logic.ts). A vehicle is a workshop variant and colour; its
 * Kia catalogue model, generation, engine and warranty policy come from the variant and its model.
 */

export type CatalogueEngine = {
  id: string; label: string; fuelType: string | null; transmission: string | null; drivetrain: string | null;
  powerHp: number | null; cylinders: number | null; displacementCc: number | null;
};
export type CatalogueGeneration = { id: string; name: string; yearStart: number; yearEnd: number | null; bodyType: string | null };

export type VariantDetail = {
  id: string; code: string; description: string; make: string; model: string; active: boolean;
  colours: { id: string; code: string; description: string; active: boolean }[];
  catalogue?: { model: { id: string; name: string } | null; generation: CatalogueGeneration | null; engine: CatalogueEngine | null };
  warrantyModel?: { id: string; code: string; name: string; isActive: boolean } | null;
};

export type SpecRow = { label: string; value: string | null };

const whole = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 });

/** "2021 to present" or "2016 to 2021". */
export function yearRange(start: number, end: number | null): string {
  return `${start} to ${end ?? "present"}`;
}

/** Read-only rows describing the variant: catalogue model, generation, engine and warranty policy. Missing values are null. */
export function variantSpecRows(variant: VariantDetail): SpecRow[] {
  const { model, generation, engine } = variant.catalogue ?? { model: null, generation: null, engine: null };
  const unit = (value: number | null, suffix: string) => value == null ? null : `${whole.format(value)} ${suffix}`;
  return [
    { label: "Kia catalogue model", value: model?.name ?? null },
    { label: "Generation", value: generation ? `${generation.name}, ${yearRange(generation.yearStart, generation.yearEnd)}` : null },
    { label: "Body type", value: generation?.bodyType ?? null },
    { label: "Engine", value: engine?.label ?? null },
    { label: "Fuel", value: engine?.fuelType ?? null },
    { label: "Transmission", value: engine?.transmission ?? null },
    { label: "Drivetrain", value: engine?.drivetrain ?? null },
    { label: "Power", value: unit(engine?.powerHp ?? null, "hp") },
    { label: "Engine size", value: unit(engine?.displacementCc ?? null, "cc") },
    { label: "Warranty policy", value: variant.warrantyModel ? `${variant.warrantyModel.name} (${variant.warrantyModel.code})` : null },
  ];
}

/** True when the variant's model is not linked to the Kia catalogue, so no specifications can be shown. */
export function isUnlinkedVariant(variant: VariantDetail): boolean {
  return !variant.catalogue?.model;
}

type IdentityValues = { catalogueId?: string | null; colourId?: string | null };

/**
 * The variant and colour to send when saving a vehicle: both, or neither when they are unchanged on an
 * existing vehicle (so an older vehicle without a variant can be edited without choosing one).
 */
export function variantPayload(values: IdentityValues, saved?: IdentityValues): IdentityValues {
  const catalogueId = values.catalogueId || null;
  const colourId = values.colourId || null;
  if (saved && catalogueId === (saved.catalogueId ?? null) && colourId === (saved.colourId ?? null)) return {};
  return { catalogueId, colourId };
}
