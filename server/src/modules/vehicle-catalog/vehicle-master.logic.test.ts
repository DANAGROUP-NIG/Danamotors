import {
  assertLinksForKind, assertNoDirectIdentity, assertWarrantyModelFollowsVariant,
  vehicleDataForModelChange, vehicleDataForVariantChange, vehicleIdentityFromVariant,
} from './vehicle-master.logic';

const variant = {
  catalogueId: 'variant', make: 'Kia', model: 'Sportage', variant: 'Sportage 2.0 petrol automatic',
  colourId: 'colour', colour: 'Snow white pearl',
  catalogModelId: 'cat-model', warrantyModelId: 'policy', catalogGenerationId: 'gen', catalogEngineId: 'engine',
};

describe('vehicleIdentityFromVariant', () => {
  it('takes catalogue model, generation, engine and warranty policy from the linked variant', () => {
    expect(vehicleIdentityFromVariant(variant)).toEqual({
      catalogueId: 'variant', colourId: 'colour', make: 'Kia', model: 'Sportage', trim: 'Sportage 2.0 petrol automatic',
      color: 'Snow white pearl', modelId: 'cat-model', generationId: 'gen', engineId: 'engine',
      customMake: null, customModel: null, vehicleModelId: 'policy',
    });
  });

  it('keeps the workshop names when the model is not linked to the catalogue yet', () => {
    const identity = vehicleIdentityFromVariant({ ...variant, catalogModelId: null, warrantyModelId: null });
    expect(identity).toMatchObject({ modelId: null, generationId: null, engineId: null, customMake: 'Kia', customModel: 'Sportage', vehicleModelId: null });
  });
});

describe('assertLinksForKind', () => {
  it('accepts model links on a model and variant links on a variant', () => {
    expect(() => assertLinksForKind('MODEL', { catalogModelId: 'a', warrantyModelId: 'b' })).not.toThrow();
    expect(() => assertLinksForKind('VARIANT', { catalogGenerationId: 'a', catalogEngineId: 'b' })).not.toThrow();
    expect(() => assertLinksForKind('COLOUR', { catalogModelId: null })).not.toThrow();
  });

  it('refuses links on the wrong kind and an engine without a generation', () => {
    expect(() => assertLinksForKind('VARIANT', { catalogModelId: 'a' })).toThrow('Only a model');
    expect(() => assertLinksForKind('MODEL', { catalogGenerationId: 'a' })).toThrow('Only a variant');
    expect(() => assertLinksForKind('VARIANT', { catalogEngineId: 'a' })).toThrow('generation before its engine');
  });
});

describe('assertNoDirectIdentity', () => {
  it('refuses catalogue or free-text model fields sent by a client', () => {
    expect(() => assertNoDirectIdentity({ modelId: 'a' })).toThrow('Choose the vehicle variant');
    expect(() => assertNoDirectIdentity({ customModel: 'Rio' })).toThrow('Choose the vehicle variant');
    expect(() => assertNoDirectIdentity({ catalogueId: 'a', colourId: 'b' })).not.toThrow();
  });
});

describe('vehicleDataForModelChange', () => {
  const names = { make: 'Kia', model: 'Rio' };
  it('moves vehicles to the new catalogue model and clears generation and engine', () => {
    expect(vehicleDataForModelChange({ catalogModelId: null, warrantyModelId: null }, { catalogModelId: 'm', warrantyModelId: null }, names))
      .toEqual({ modelId: 'm', generationId: null, engineId: null, customMake: null, customModel: null });
  });

  it('restores the model names when the catalogue link is cleared', () => {
    expect(vehicleDataForModelChange({ catalogModelId: 'm', warrantyModelId: null }, { catalogModelId: null, warrantyModelId: null }, names))
      .toMatchObject({ modelId: null, customMake: 'Kia', customModel: 'Rio' });
  });

  it('applies a new warranty policy but never clears one', () => {
    expect(vehicleDataForModelChange({ catalogModelId: 'm', warrantyModelId: null }, { catalogModelId: 'm', warrantyModelId: 'p' }, names))
      .toEqual({ vehicleModelId: 'p' });
    expect(vehicleDataForModelChange({ catalogModelId: 'm', warrantyModelId: 'p' }, { catalogModelId: 'm', warrantyModelId: null }, names)).toBeNull();
  });
});

describe('vehicleDataForVariantChange', () => {
  it('returns the new generation and engine only when they change', () => {
    expect(vehicleDataForVariantChange({ catalogGenerationId: 'g', catalogEngineId: null }, { catalogGenerationId: 'g', catalogEngineId: 'e' }))
      .toEqual({ generationId: 'g', engineId: 'e' });
    expect(vehicleDataForVariantChange({ catalogGenerationId: 'g', catalogEngineId: 'e' }, { catalogGenerationId: 'g', catalogEngineId: 'e' })).toBeNull();
  });
});

describe('assertWarrantyModelFollowsVariant', () => {
  it('allows the derived policy or no request, and refuses a different one', () => {
    expect(() => assertWarrantyModelFollowsVariant('p', undefined)).not.toThrow();
    expect(() => assertWarrantyModelFollowsVariant('p', 'p')).not.toThrow();
    expect(() => assertWarrantyModelFollowsVariant(null, 'q')).not.toThrow();
    expect(() => assertWarrantyModelFollowsVariant('p', 'q')).toThrow('comes from the vehicle variant');
    expect(() => assertWarrantyModelFollowsVariant('p', null)).toThrow('comes from the vehicle variant');
  });
});
