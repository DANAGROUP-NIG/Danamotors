import { BadRequestError } from '../../shared/errors/appError';

/**
 * One vehicle master. A vehicle points at a workshop VARIANT and COLOUR; everything else about what it is
 * follows from them: the workshop MODEL links to a Kia catalogue model and a warranty policy (VehicleModel),
 * and the VARIANT links to a catalogue generation and engine. Staff never set those vehicle fields directly.
 */

export const MODEL_LINK_FIELDS = ['catalogModelId', 'warrantyModelId'] as const;
export const VARIANT_LINK_FIELDS = ['catalogGenerationId', 'catalogEngineId'] as const;
/** Vehicle fields that come from the variant; a request may not set them itself. */
export const DERIVED_VEHICLE_FIELDS = ['modelId', 'generationId', 'engineId', 'customModel', 'customMake'] as const;

export type ModelLinks = { catalogModelId: string | null; warrantyModelId: string | null };
export type VariantLinks = { catalogGenerationId: string | null; catalogEngineId: string | null };

export type VariantIdentity = ModelLinks & VariantLinks & {
  catalogueId: string;
  make: string;
  model: string;
  variant: string;
  colourId: string;
  colour: string;
};

/** Catalogue links are kept on the kind they describe; any other kind is refused. */
export function assertLinksForKind(kind: string, data: Partial<Record<string, unknown>>) {
  const present = (fields: readonly string[]) => fields.filter(field => data[field] !== undefined && data[field] !== null);
  const modelLinks = present(MODEL_LINK_FIELDS);
  if (kind !== 'MODEL' && modelLinks.length)
    throw new BadRequestError('Only a model links to a Kia catalogue model and a warranty policy');
  const variantLinks = present(VARIANT_LINK_FIELDS);
  if (kind !== 'VARIANT' && variantLinks.length)
    throw new BadRequestError('Only a variant links to a catalogue generation and engine');
  if (data.catalogEngineId && !data.catalogGenerationId)
    throw new BadRequestError('Choose the catalogue generation before its engine');
}

/** A request that sets the catalogue model, generation, engine or free-text model directly is refused. */
export function assertNoDirectIdentity(data: Partial<Record<string, unknown>>) {
  const sent = DERIVED_VEHICLE_FIELDS.filter(field => data[field] !== undefined);
  if (sent.length)
    throw new BadRequestError('Choose the vehicle variant. Its model, generation and engine come from the variant');
}

/** Vehicle fields for a variant and colour. */
export function vehicleIdentityFromVariant(variant: VariantIdentity) {
  const linked = !!variant.catalogModelId;
  return {
    catalogueId: variant.catalogueId,
    colourId: variant.colourId,
    make: variant.make,
    model: variant.model,
    trim: variant.variant,
    color: variant.colour,
    modelId: variant.catalogModelId,
    generationId: linked ? variant.catalogGenerationId : null,
    engineId: linked ? variant.catalogEngineId : null,
    // The Vehicle identity check needs a catalogue model or a model name; a model not yet linked keeps its names.
    customMake: linked ? null : variant.make,
    customModel: linked ? null : variant.model,
    vehicleModelId: variant.warrantyModelId,
  };
}

/**
 * Vehicle changes after a model's links change, for every vehicle of that model, or null when none apply.
 * A cleared warranty link leaves vehicles on their current policy, so one edit cannot remove cover from a fleet.
 */
export function vehicleDataForModelChange(before: ModelLinks, after: ModelLinks, names: { make: string; model: string }) {
  const data: Record<string, string | null> = {};
  if (before.catalogModelId !== after.catalogModelId) {
    const linked = !!after.catalogModelId;
    Object.assign(data, {
      modelId: after.catalogModelId,
      // The model's variants cannot keep generations from another catalogue model (checked before saving).
      generationId: null,
      engineId: null,
      customMake: linked ? null : names.make,
      customModel: linked ? null : names.model,
    });
  }
  // TODO(confirm): clearing a model's warranty link keeps the policy on existing vehicles (safe default).
  if (after.warrantyModelId && before.warrantyModelId !== after.warrantyModelId)
    data.vehicleModelId = after.warrantyModelId;
  return Object.keys(data).length ? data : null;
}

/** Vehicle changes after a variant's links change, or null when none apply. */
export function vehicleDataForVariantChange(before: VariantLinks, after: VariantLinks) {
  if (before.catalogGenerationId === after.catalogGenerationId && before.catalogEngineId === after.catalogEngineId)
    return null;
  return { generationId: after.catalogGenerationId, engineId: after.catalogEngineId };
}

/** A warranty model sent for a vehicle whose variant sets one must be that one. */
export function assertWarrantyModelFollowsVariant(derived: string | null, requested: string | null | undefined) {
  if (requested === undefined || !derived) return;
  if (requested !== derived)
    throw new BadRequestError('The warranty model comes from the vehicle variant. Change it on the model in Settings, Workshop masters');
}
