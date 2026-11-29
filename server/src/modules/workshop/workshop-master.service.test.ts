jest.mock('../../prisma/client', () => ({ __esModule: true, default: {
  $transaction: jest.fn(),
  workshopMaster: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
  defectModelEstimate: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
  vehicleCatalogModel: { findUnique: jest.fn() },
  vehicleCatalogGeneration: { findUnique: jest.fn() },
  vehicleCatalogEngine: { findUnique: jest.fn() },
  vehicleModel: { findUnique: jest.fn() },
  vehicle: { updateMany: jest.fn() },
} }));
import prisma from '../../prisma/client';
import { WorkshopMasterService } from './workshop-master.service';

const parentId = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
const service = new WorkshopMasterService();
beforeEach(() => {
  jest.resetAllMocks();
  (prisma.workshopMaster.findFirst as jest.Mock).mockResolvedValue({ id: parentId });
  (prisma.$transaction as jest.Mock).mockImplementation((callback: (tx: typeof prisma) => unknown) => callback(prisma));
  (prisma.workshopMaster.update as jest.Mock).mockImplementation(({ data }) => Promise.resolve({ id, description: 'Sportage', ...data }));
});

it('requires the parent kind for a vehicle group', async () => {
  await expect(service.create({ kind: 'VEHICLE_GROUP', code: 'SUS', description: 'SUSPENSION' })).rejects.toMatchObject({ statusCode: 400 });
  await service.create({ kind: 'VEHICLE_GROUP', code: 'SUS', description: 'SUSPENSION', parentId });
  expect(prisma.workshopMaster.findFirst).toHaveBeenCalledWith({ where: { id: parentId, kind: 'VEHICLE_SYSTEM', active: true } });
});

it('allows a city without a state, as in legacy', async () => {
  await service.create({ kind: 'CITY', code: 'ZARI', description: 'ZARIA' });
  expect(prisma.workshopMaster.findFirst).not.toHaveBeenCalled();
  expect(prisma.workshopMaster.create).toHaveBeenCalled();
});

it('validates extra fields against the kind', async () => {
  await service.create({ kind: 'UOM', code: 'LTR', description: 'LITRES', attributes: { decimalAllowed: true } });
  expect(prisma.workshopMaster.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ attributes: { decimalAllowed: true } }) }));
  await expect(service.create({ kind: 'UOM', code: 'X', description: 'X', attributes: { hierarchy: 1 } })).rejects.toMatchObject({ statusCode: 400 });
  await expect(service.create({ kind: 'ZONE', code: 'X', description: 'X', attributes: { any: 1 } })).rejects.toMatchObject({ statusCode: 400 });
});

it('merges extra fields on update', async () => {
  (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValue({ id, kind: 'DESIGNATION', parentId: null, attributes: { hierarchy: 2, department: 'EXECUTIVE' } });
  await service.update(id, { attributes: { canReceiveVehicle: true } });
  expect(prisma.workshopMaster.update).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ attributes: { hierarchy: 2, department: 'EXECUTIVE', canReceiveVehicle: true } }),
  }));
});

it('lets geography move to another parent but keeps catalogue parents fixed', async () => {
  (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValue({ id, kind: 'STATE', parentId: null, attributes: null });
  await service.update(id, { parentId });
  expect(prisma.workshopMaster.update).toHaveBeenCalled();
  (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValue({ id, kind: 'MODEL', parentId: id, attributes: null });
  await expect(service.update(id, { parentId })).rejects.toMatchObject({ statusCode: 400 });
});

it('upserts a defect estimate only for a defect and an active model', async () => {
  const amounts = { partAmount: 42000, oilAmount: 5200, labourAmount: 50000 };
  await service.saveEstimate(id, parentId, amounts);
  expect(prisma.workshopMaster.findFirst).toHaveBeenNthCalledWith(1, { where: { id, kind: { in: ['COMPLAINT', 'PDI_DEFECT'] } } });
  expect(prisma.workshopMaster.findFirst).toHaveBeenNthCalledWith(2, { where: { id: parentId, kind: 'MODEL', active: true } });
  expect(prisma.defectModelEstimate.upsert).toHaveBeenCalledWith(expect.objectContaining({
    where: { defectId_modelId: { defectId: id, modelId: parentId } }, update: amounts,
  }));
  (prisma.workshopMaster.findFirst as jest.Mock).mockResolvedValueOnce(null);
  await expect(service.saveEstimate(id, parentId, amounts)).rejects.toMatchObject({ statusCode: 404 });
});

it('reports a missing estimate on removal', async () => {
  (prisma.defectModelEstimate.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });
  await expect(service.removeEstimate(id, parentId)).rejects.toMatchObject({ statusCode: 404 });
});

describe('catalogue and warranty links', () => {
  const catalogModel = '00000000-0000-4000-8000-000000000010';
  const generation = '00000000-0000-4000-8000-000000000011';
  const engine = '00000000-0000-4000-8000-000000000012';
  const policy = '00000000-0000-4000-8000-000000000013';
  const noLinks = { catalogModelId: null, warrantyModelId: null, catalogGenerationId: null, catalogEngineId: null };
  const model = { id, kind: 'MODEL', parentId, attributes: null, ...noLinks };
  const variant = { id, kind: 'VARIANT', parentId, attributes: null, ...noLinks };
  const updateMany = prisma.vehicle.updateMany as jest.Mock;

  it('refuses links on the wrong kind', async () => {
    await expect(service.create({ kind: 'COLOUR', code: 'W', description: 'White', parentId, catalogModelId: catalogModel })).rejects.toThrow('Only a model');
    await expect(service.create({ kind: 'MODEL', code: 'SPG', description: 'Sportage', parentId, catalogGenerationId: generation })).rejects.toThrow('Only a variant');
  });

  it('links a model to the catalogue and a warranty policy, and moves its vehicles with it', async () => {
    (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValue(model);
    (prisma.vehicleCatalogModel.findUnique as jest.Mock).mockResolvedValue({ id: catalogModel });
    (prisma.vehicleModel.findUnique as jest.Mock).mockResolvedValue({ isActive: true });
    (prisma.workshopMaster.count as jest.Mock).mockResolvedValue(0);
    updateMany.mockResolvedValue({ count: 3 });
    const result = await service.update(id, { catalogModelId: catalogModel, warrantyModelId: policy });
    expect(updateMany).toHaveBeenCalledWith({
      where: { catalogue: { parentId: id } },
      data: { modelId: catalogModel, generationId: null, engineId: null, customMake: null, customModel: null, vehicleModelId: policy },
    });
    expect(result.vehiclesUpdated).toBe(3);
  });

  it('refuses an inactive warranty policy and an unknown catalogue model', async () => {
    (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValue(model);
    (prisma.vehicleModel.findUnique as jest.Mock).mockResolvedValue({ isActive: false });
    await expect(service.update(id, { warrantyModelId: policy })).rejects.toThrow('active warranty model');
    (prisma.vehicleCatalogModel.findUnique as jest.Mock).mockResolvedValue(null);
    await expect(service.update(id, { catalogModelId: catalogModel })).rejects.toThrow('Kia catalogue');
    expect(prisma.workshopMaster.update).not.toHaveBeenCalled();
  });

  it('refuses a new catalogue model while variants still use generations of the old one', async () => {
    (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValue({ ...model, catalogModelId: 'old' });
    (prisma.vehicleCatalogModel.findUnique as jest.Mock).mockResolvedValue({ id: catalogModel });
    (prisma.workshopMaster.count as jest.Mock).mockResolvedValue(2);
    await expect(service.update(id, { catalogModelId: catalogModel })).rejects.toThrow('2 variants of this model use generations');
    expect(prisma.workshopMaster.update).not.toHaveBeenCalled();
  });

  it('links a variant to a generation and engine of its model, and updates its vehicles', async () => {
    (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValueOnce(variant).mockResolvedValueOnce({ catalogModelId: catalogModel });
    (prisma.vehicleCatalogGeneration.findUnique as jest.Mock).mockResolvedValue({ modelId: catalogModel });
    (prisma.vehicleCatalogEngine.findUnique as jest.Mock).mockResolvedValue({ generationId: generation });
    updateMany.mockResolvedValue({ count: 1 });
    await service.update(id, { catalogGenerationId: generation, catalogEngineId: engine });
    expect(updateMany).toHaveBeenCalledWith({ where: { catalogueId: id }, data: { generationId: generation, engineId: engine } });
  });

  it('refuses a generation when the model has no catalogue link, or one from another model', async () => {
    (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValueOnce(variant).mockResolvedValueOnce({ catalogModelId: null });
    await expect(service.update(id, { catalogGenerationId: generation })).rejects.toThrow('Link this model to the Kia catalogue');
    (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValueOnce(variant).mockResolvedValueOnce({ catalogModelId: catalogModel });
    (prisma.vehicleCatalogGeneration.findUnique as jest.Mock).mockResolvedValue({ modelId: 'other' });
    await expect(service.update(id, { catalogGenerationId: generation })).rejects.toThrow('generation of the catalogue model');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('leaves vehicles alone when no link changes', async () => {
    (prisma.workshopMaster.findUnique as jest.Mock).mockResolvedValue(model);
    await service.update(id, { description: 'Sportage NQ5' });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
