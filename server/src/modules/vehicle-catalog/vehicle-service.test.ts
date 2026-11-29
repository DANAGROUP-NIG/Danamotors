import { Prisma } from '@prisma/client';
jest.mock('../../prisma/client', () => ({ __esModule: true, default: { $transaction: jest.fn() } }));
import prisma from '../../prisma/client';
import { VehicleService } from '../vehicle/vehicle.service';
const modelId = '00000000-0000-4000-a000-000000000001';
const generationId = '00000000-0000-4000-a000-000000000002';
const engineId = '00000000-0000-4000-a000-000000000003';
const existing = { id: 'vehicle', modelId, generationId, engineId, customMake: null, customModel: null, pdiDone: false, pdiDate: null };
let tx: ReturnType<typeof database>;
function database() {
  return {
    $queryRaw: jest.fn().mockResolvedValue([]),
    customer: { findFirst: jest.fn().mockResolvedValue({ id: modelId }) },
    vehicleOwnership: { create: jest.fn().mockResolvedValue({ id: 'ownership' }) },
    campaignVehicle: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    campaignVinRange: { findMany: jest.fn().mockResolvedValue([]) },
    vehicle: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'vehicle', ...data })),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...existing, ...data })),
      findUnique: jest.fn().mockResolvedValue(existing),
    },
    vehicleModel: { findUnique: jest.fn().mockResolvedValue({ isActive: true }) },
  };
}
beforeEach(() => {
  tx = database();
  (prisma.$transaction as jest.Mock).mockImplementation((callback: (transaction: Prisma.TransactionClient) => unknown) => callback(tx as unknown as Prisma.TransactionClient));
});
const variantId = '00000000-0000-4000-a000-000000000004';
const colourId = '00000000-0000-4000-a000-000000000005';
const policyId = '00000000-0000-4000-a000-000000000006';
const links = { catalogModelId: null, warrantyModelId: null, catalogGenerationId: null, catalogEngineId: null };
const variant = { id: variantId, code: 'RIO-AT', description: 'Automatic', make: 'Kia', model: 'Rio', active: true, ...links,
  colours: [{ id: colourId, code: 'WHITE', description: 'White', active: true }] };
const linkedVariant = { ...variant, catalogModelId: modelId, warrantyModelId: policyId, catalogGenerationId: generationId, catalogEngineId: engineId };
const create = (body: Record<string, unknown>) => new VehicleService().createVehicle({ registrationNumber: 'TEST-140', vin: 'VIN', ...body });

it('refuses a vehicle without a variant, or with a catalogue or free-text model, before writing', async () => {
  await expect(create({ customModel: 'Rio' })).rejects.toThrow('Choose the vehicle variant');
  await expect(create({ modelId, generationId, engineId })).rejects.toThrow('Choose the vehicle variant');
  await expect(create({ catalogueId: variantId, colourId, modelId })).rejects.toThrow('Choose the vehicle variant');
  await expect(create({})).rejects.toMatchObject({ details: { field: 'catalogueId' } });
  expect(tx.vehicle.create).not.toHaveBeenCalled();
});
it('creates a vehicle from a linked variant with catalogue model, generation, engine and warranty policy', async () => {
  tx.$queryRaw.mockResolvedValue([linkedVariant]);
  const result = await create({ catalogueId: variantId, colourId, color: 'wrong' });
  expect(result).toMatchObject({ catalogueId: variantId, colourId, make: 'Kia', model: 'Rio', trim: 'Automatic', color: 'White',
    modelId, generationId, engineId, customModel: null, customMake: null, vehicleModelId: policyId });
  expect(tx.vehicleModel.findUnique).toHaveBeenCalledWith({ where: { id: policyId }, select: { isActive: true } });
});
it('keeps the workshop names on a variant whose model is not linked to the catalogue yet', async () => {
  tx.$queryRaw.mockResolvedValue([variant]);
  expect(await create({ catalogueId: variantId, colourId })).toMatchObject({ modelId: null, generationId: null, engineId: null, customModel: 'Rio', customMake: 'Kia', vehicleModelId: null });
});
it('refuses a warranty model that disagrees with the variant', async () => {
  tx.$queryRaw.mockResolvedValue([linkedVariant]);
  await expect(create({ catalogueId: variantId, colourId, vehicleModelId: modelId })).rejects.toThrow('comes from the vehicle variant');
  expect(tx.vehicle.create).not.toHaveBeenCalled();
  // Older clients send null for "none chosen"; the variant's policy applies.
  expect(await create({ catalogueId: variantId, colourId, vehicleModelId: null })).toMatchObject({ vehicleModelId: policyId });
});
it('rejects colours outside the selected model and inactive variants before writing', async () => {
  tx.$queryRaw.mockResolvedValue([variant]);
  await expect(create({ catalogueId: variantId, colourId: modelId })).rejects.toThrow('belonging');
  tx.$queryRaw.mockResolvedValue([{ ...variant, active: false }]);
  await expect(create({ catalogueId: variantId, colourId })).rejects.toThrow('active catalogue');
  expect(tx.vehicle.create).not.toHaveBeenCalled();
});
it('keeps an older catalogue-only identity when editing only vehicle metadata', async () => {
  await new VehicleService().updateVehicle('vehicle', { registrationNumber: 'LAG123' });
  const data = tx.vehicle.update.mock.calls[0][0].data;
  expect(data).not.toHaveProperty('catalogueId');
  expect(data).not.toHaveProperty('modelId');
});
it('refuses direct model, generation or engine edits on an existing vehicle', async () => {
  await expect(new VehicleService().updateVehicle('vehicle', { generationId: null })).rejects.toThrow('Choose the vehicle variant');
  await expect(new VehicleService().updateVehicle('vehicle', { customModel: 'Replacement' })).rejects.toThrow('Choose the vehicle variant');
  expect(tx.vehicle.update).not.toHaveBeenCalled();
});
it('moves an older vehicle onto a variant and takes its catalogue links', async () => {
  tx.$queryRaw.mockResolvedValue([linkedVariant]);
  expect(await new VehicleService().updateVehicle('vehicle', { catalogueId: variantId, colourId })).toMatchObject({
    catalogueId: variantId, colourId, modelId, generationId, engineId, customModel: null, color: 'White', vehicleModelId: policyId,
  });
});
it('keeps the current warranty policy when the new variant has none', async () => {
  tx.vehicle.findUnique.mockResolvedValue({ ...existing, vehicleModelId: policyId });
  tx.$queryRaw.mockResolvedValue([variant]);
  await new VehicleService().updateVehicle('vehicle', { catalogueId: variantId, colourId });
  expect(tx.vehicle.update.mock.calls[0][0].data).not.toHaveProperty('vehicleModelId');
});
it('refuses a warranty model edit that disagrees with the saved variant', async () => {
  tx.vehicle.findUnique.mockResolvedValue({ ...existing, catalogueId: variantId, colourId, vehicleModelId: policyId });
  tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ warrantyModelId: policyId }]);
  await expect(new VehicleService().updateVehicle('vehicle', { vehicleModelId: modelId })).rejects.toThrow('comes from the vehicle variant');
  expect(tx.vehicle.update).not.toHaveBeenCalled();
});

it('links the new vehicle and initial ownership to the same existing customer', async () => {
  const customerId = modelId;
  tx.$queryRaw.mockResolvedValue([variant]);
  const result = await create({ customerId, catalogueId: variantId, colourId });
  expect(result.customerId).toBe(customerId);
  expect(tx.customer.findFirst).toHaveBeenCalledWith({ select: { id: true }, where: { id: customerId, mergedIntoId: null } });
  expect(tx.vehicleOwnership.create).toHaveBeenCalledWith({ data: expect.objectContaining({ vehicleId: 'vehicle', customerId, status: 'Current' }) });
});
it('rejects a missing or merged customer before creating a vehicle or ownership', async () => {
  tx.customer.findFirst.mockResolvedValue(null);
  await expect(create({ customerId: modelId, catalogueId: variantId, colourId })).rejects.toThrow('Customer not found');
  expect(tx.vehicle.create).not.toHaveBeenCalled();
  expect(tx.vehicleOwnership.create).not.toHaveBeenCalled();
});

it('requires registration on the service boundary before any write', async () => {
  await expect(new VehicleService().createVehicle({ vin: 'MISSING-REG', catalogueId: variantId, colourId })).rejects.toMatchObject({ details: { field: 'registrationNumber' } });
  expect(tx.vehicle.create).not.toHaveBeenCalled();
});
