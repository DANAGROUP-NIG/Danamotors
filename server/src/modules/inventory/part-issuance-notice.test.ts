jest.mock('../../prisma/client', () => ({ __esModule: true, default: {
  $transaction: jest.fn(), $queryRaw: jest.fn(),
  jobCard: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
  user: { findUnique: jest.fn() },
  partIssuance: { findMany: jest.fn(), create: jest.fn() },
  inventoryStock: { updateMany: jest.fn(), findUniqueOrThrow: jest.fn() },
  stockTransaction: { create: jest.fn() },
} }));
jest.mock('./inventory.repository', () => ({ InventoryRepository: jest.fn().mockImplementation(() => ({
  findSparePartById: jest.fn().mockResolvedValue({ id: 'part', partStatus: 'ACTIVE', retailRate: 6200, partFlag: 'O', partNumber: '26300-DM035', name: 'Oil filter' }),
  findInventoryStock: jest.fn().mockResolvedValue({ quantity: 10, reservedQuantity: 0 }),
})) }));
jest.mock('../notification/workshop-notifications', () => ({ notifyWorkshopEvent: jest.fn() }));
jest.mock('../notification/jobcard-notification-router', () => ({ setNotificationActor: jest.fn() }));
jest.mock('../notification/workshop-notification-outbox', () => ({ enqueueWorkshopNotification: jest.fn() }));
jest.mock('../service/job-stage.writer', () => ({ resetQualityCheck: jest.fn() }));
jest.mock('../service/estimate-approval', () => ({ assertApprovedOperation: jest.fn() }));
jest.mock('../job-card-line/jobCardLine.service', () => ({ JobCardLineService: jest.fn().mockImplementation(() => ({ syncLines: jest.fn() })) }));

import prisma from '../../prisma/client';
import { InventoryService } from './inventory.service';
import { enqueueWorkshopNotification } from '../notification/workshop-notification-outbox';
import { notifyWorkshopEvent } from '../notification/workshop-notifications';

const id = '550e8400-e29b-41d4-a716-446655440000';
const job = { id, branchId: id, status: 'IN_PROGRESS', billedAt: null, partsRequestedAt: new Date(), customerId: id, technicianId: id };

beforeEach(() => {
  jest.clearAllMocks();
  (prisma.$transaction as jest.Mock).mockImplementation((callback) => callback(prisma));
  (prisma.jobCard.findUnique as jest.Mock).mockResolvedValue(job);
  (prisma.jobCard.findUniqueOrThrow as jest.Mock).mockResolvedValue(job);
  (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id });
  (prisma.partIssuance.findMany as jest.Mock).mockResolvedValue([]);
  (prisma.partIssuance.create as jest.Mock).mockResolvedValue({ id: 'issuance-1' });
  (prisma.inventoryStock.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
  (prisma.inventoryStock.findUniqueOrThrow as jest.Mock).mockResolvedValue({ quantity: 9, minimumStock: 0, part: { id: 'part', name: 'Oil filter' } });
});

it('issuing a part for a job queues "Parts ready to collect" in the same transaction, then delivers it', async () => {
  await new InventoryService().createPartIssuance({ branchId: id, jobCardId: id, issuedById: 'store', sparePartId: 'part', quantity: 1 });
  expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  expect(enqueueWorkshopNotification).toHaveBeenCalledWith(prisma, 'PARTS_ISSUED', job, 'issuance-1', 'store');
  expect(notifyWorkshopEvent).toHaveBeenCalledWith('PARTS_ISSUED', id, 'issuance-1');
});

it('a counter issue with no job queues no job notice', async () => {
  await new InventoryService().createPartIssuance({ branchId: id, issuedById: 'store', sparePartId: 'part', quantity: 1 });
  expect(enqueueWorkshopNotification).not.toHaveBeenCalled();
});
