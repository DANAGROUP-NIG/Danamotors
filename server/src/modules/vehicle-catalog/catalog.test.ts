import { readFileSync } from 'fs';
import { resolve } from 'path';
import { Prisma } from '@prisma/client';
import { parseCatalog, KIA_COUNTS, normalizeCatalogName, catalogAliases } from './catalog-source';
import { createVehicleSchema } from '../vehicle/vehicle.validation';
import { seedCatalogTransaction } from './catalog-seed';

const source = JSON.parse(readFileSync(resolve(__dirname, '../../../data/kia.json'), 'utf8'));
const modelId = '00000000-0000-4000-a000-000000000001';
const generationId = '00000000-0000-4000-a000-000000000002';
describe('Kia source and search', () => {
  it('preserves all source names, specs, empty engine lists and numeric nulls', () => {
    const parsed = parseCatalog(source);
    expect(parsed.counts).toEqual(KIA_COUNTS);
    expect(parsed.data).toEqual(source);
    const models = parsed.data.makes[0].models;
    expect(models.some(model => model.name === "cee'd")).toBe(true);
    expect(models.some(model => model.name === 'Ceed')).toBe(true);
    const generations = models.flatMap(model => model.generations);
    expect(generations.some(generation => generation.engines.length === 0)).toBe(true);
    expect(generations.flatMap(generation => generation.engines).some(engine => engine.powerHp === null)).toBe(true);
  });
  it.each([["Cee'd SW", 'ceed sw'], ['cerato/forte', 'ceratoforte'], ['  Spectra ', 'spectra']])('normalizes %s', (input, expected) => {
    expect(normalizeCatalogName(input)).toBe(expected);
    const models = source.makes[0].models as { name: string }[];
    expect(models.some(model => normalizeCatalogName(model.name).includes(expected) || catalogAliases(model.name).includes(expected))).toBe(true);
  });
  it('builds aliases for both halves without renaming the model', () => {
    expect(catalogAliases('Cerato / Spectra')).toEqual(['cerato', 'spectra']);
  });
  it('rejects malformed data before any transaction writes', async () => {
    const invalid = structuredClone(source);
    invalid.makes[0].models[0].generations[0].engines[0].powerHp = 'bad';
    const execute = jest.fn();
    await expect(seedCatalogTransaction({ $executeRaw: execute } as unknown as Prisma.TransactionClient, invalid)).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
});
describe('Vehicle variant validation', () => {
  const variant = { catalogueId: modelId, colourId: generationId };
  it('requires a workshop variant and colour on create', () => {
    expect(createVehicleSchema.safeParse({ body: { registrationNumber: 'TEST-140', vin: 'TEST', modelId } }).success).toBe(false);
    expect(createVehicleSchema.safeParse({ body: { registrationNumber: 'TEST-140', vin: 'TEST', catalogueId: modelId } }).success).toBe(false);
    expect(createVehicleSchema.safeParse({ body: { registrationNumber: 'TEST-140', vin: 'TEST', ...variant } }).success).toBe(true);
  });
});
