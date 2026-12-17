jest.mock('../../prisma/client', () => ({ __esModule: true, default: { vehicle: { findMany: jest.fn(), count: jest.fn() } } }));
import prisma from '../../prisma/client';
import { VehicleRepository } from './vehicle.repository';

beforeEach(() => jest.clearAllMocks());

it('lists the vehicles a customer owned before and no longer owns', async () => {
  (prisma.vehicle.findMany as jest.Mock).mockResolvedValue([]); (prisma.vehicle.count as jest.Mock).mockResolvedValue(0);
  await new VehicleRepository().listVehicles({ skip: 0, take: 50, previousOwnerId: 'cust' });
  const where = {
    ownerships: { some: { customerId: 'cust', status: 'Previous' } },
    AND: [{ OR: [{ customerId: null }, { customerId: { not: 'cust' } }] }],
  };
  expect(prisma.vehicle.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  expect(prisma.vehicle.count).toHaveBeenCalledWith({ where });
});
