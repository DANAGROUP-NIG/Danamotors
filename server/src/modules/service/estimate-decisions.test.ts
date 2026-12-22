jest.mock("../credit-control/estimate-credit", () => ({
  ...jest.requireActual("../credit-control/estimate-credit"),
  assertEstimateCreditApproved: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../prisma/client', () => ({ __esModule: true, default: { documentTerms: { findFirst: jest.fn().mockResolvedValue(null) },
  $transaction: jest.fn(), $queryRaw: jest.fn(),
  estimate: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  jobCard: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
  customerApproval: { create: jest.fn(), findUnique: jest.fn() }, estimateLine: { update: jest.fn() }, customer:{findUniqueOrThrow:jest.fn()}, estimateSignature:{create:jest.fn()}, auditLog:{create:jest.fn()},
} }));
import prisma from '../../prisma/client';
import { ServiceService } from './service.service';
import { estimateContentHash, stagedContentHash } from './estimate-signature';
const latest = { id: 'latest', version: 1, status: 'Pending', amount: 500, vatRate: 7.5, upfrontPaymentPercent: 60, approvals: [], lines: [{ id: 'line', type: 'SERVICE', referenceId: 'service', description:'Service', quantity: 1, rate: 500, amount: 500, payer: 'CUSTOMER' as const, customerDecision: null }] };
beforeEach(() => {
  jest.resetAllMocks();
  (prisma.$queryRaw as jest.Mock).mockResolvedValue([]);
  (prisma.$transaction as jest.Mock).mockImplementation(cb => cb(prisma));
  (prisma.estimate.findUnique as jest.Mock).mockResolvedValue({ jobCardId: 'job' });
  (prisma.estimate.findMany as jest.Mock).mockResolvedValue([latest]);
  (prisma.jobCard.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'job', customerId: 'customer', serviceId: 'service', status: 'QC' });
});
it('records approval of the latest revision and carries its service charge into billing', async () => {
  await new ServiceService().addApproval('latest', { customerId: 'customer', approved: true, expectedVersion:1, expectedHash:estimateContentHash(latest), overrideReason:'Verified paper approval' }, 'actor', {deviceOrIp:'test',allowOverride:true});
  expect((prisma.$queryRaw as jest.Mock).mock.calls[0][0].sql).toContain('"JobCard"');
  expect(prisma.jobCard.update).toHaveBeenCalledWith({ where: { id: 'job' }, data: { serviceCharge: 500 } });
  expect(prisma.customerApproval.create).toHaveBeenCalledWith({ data: expect.objectContaining({ estimateId: 'latest', approved: true, status: 'Approved', decisionDate: expect.any(Date) }) });
});
it('rejects approval of a superseded estimate', async () => {
  await expect(new ServiceService().addApproval('old', { customerId: 'customer', approved: true, expectedVersion:1, expectedHash:estimateContentHash(latest), overrideReason:'Verified paper approval' }, 'actor', {deviceOrIp:'test',allowOverride:true})).rejects.toThrow('latest');
  expect(prisma.customerApproval.create).not.toHaveBeenCalled();
});
it('records approval for a workshop-only service type without an appointment service', async () => {
  (prisma.jobCard.findUniqueOrThrow as jest.Mock).mockResolvedValue({
    id: 'job', customerId: 'customer', serviceId: null, serviceTypeId: 'service', status: 'QC',
  });
  await new ServiceService().addApproval('latest', { customerId: 'customer', approved: true, expectedVersion:1, expectedHash:estimateContentHash(latest), overrideReason:'Verified paper approval' }, 'actor', {deviceOrIp:'test',allowOverride:true});
  expect(prisma.jobCard.update).toHaveBeenCalledWith({ where: { id: 'job' }, data: { serviceCharge: 500 } });
});
it('preserves immutable decisions and requires a revision', async () => {
  (prisma.estimate.findMany as jest.Mock).mockResolvedValue([{ ...latest, approvals: [{ approved: false }] }]);
  await expect(new ServiceService().addApproval('latest', { customerId: 'customer', approved: true, expectedVersion:1, expectedHash:estimateContentHash(latest), overrideReason:'Verified paper approval' }, 'actor', {deviceOrIp:'test',allowOverride:true})).rejects.toThrow('already has a decision');
});
it('cannot authorize work for another customer', async () => {
  await expect(new ServiceService().addApproval('latest', { customerId: 'other', approved: true })).rejects.toThrow('bill-to');
});
it('declines without changing the service charge', async () => {
  await new ServiceService().addApproval('latest', { customerId: 'customer', approved: false, comments:'Too expensive', expectedVersion:1, expectedHash:estimateContentHash(latest), overrideReason:'Verified paper decline' }, 'actor', {deviceOrIp:'test',allowOverride:true});
  expect(prisma.jobCard.update).not.toHaveBeenCalled();
  expect(prisma.estimate.update).toHaveBeenCalledWith({ where: { id: 'latest' }, data: { status: 'Declined' } });
});
it('rejects decisions after billing', async () => {
  (prisma.jobCard.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'job', customerId: 'customer', billedAt: new Date(), status: 'BILLED' });
  await expect(new ServiceService().addApproval('latest', { customerId: 'customer', approved: true, expectedVersion:1, expectedHash:estimateContentHash(latest), overrideReason:'Verified paper approval' }, 'actor', {deviceOrIp:'test',allowOverride:true})).rejects.toThrow('closed');
});

it('requires a decline reason', async()=>{
 await expect(new ServiceService().addApproval('latest',{customerId:'customer',approved:false})).rejects.toThrow('decline reason');
});
it('requires a signature for new decisions', async()=>{
 await expect(new ServiceService().addApproval('latest',{customerId:'customer',approved:true,consentAccepted:true,expectedVersion:1,expectedHash:estimateContentHash(latest)},'actor')).rejects.toThrow('signature');
});
it('rejects override by a non-admin', async()=>{
 await expect(new ServiceService().addApproval('latest',{customerId:'customer',approved:true,consentAccepted:true,expectedVersion:1,expectedHash:estimateContentHash(latest),overrideReason:'Paper'},'actor',{deviceOrIp:'test'})).rejects.toThrow('Only Admin');
});

it('saves signature and approval under the shared transaction with exact signed evidence',async()=>{
 (prisma.customerApproval.create as jest.Mock).mockResolvedValue({id:'approval'});
 (prisma.customer.findUniqueOrThrow as jest.Mock).mockResolvedValue({firstName:'Test',lastName:'Customer'});
 const signatureImage='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
 await new ServiceService().addApproval('latest',{customerId:'customer',approved:true,consentAccepted:true,expectedVersion:1,expectedHash:estimateContentHash(latest),signerName:'Test Customer',signatureImage},'actor',{deviceOrIp:'test-device'});
 expect(prisma.estimateSignature.create).toHaveBeenCalledWith({data:expect.objectContaining({approvalId:'approval',capturedByUserId:'actor',deviceOrIp:'test-device',estimateVersion:1,totalSigned:'537.50',hashVersion:2,contentHash:stagedContentHash({...latest,lines:latest.lines.map(line=>({...line,customerDecision:'APPROVED' as const}))}),imageReference:signatureImage})});
 expect(jest.mocked(prisma.estimateSignature.create).mock.calls[0][0].data.consentStatement).toContain('I approve this estimate');
 expect(jest.mocked(prisma.estimateSignature.create).mock.calls[0][0].data.consentStatement).not.toContain('approve this job card');
});
it('requires a relationship when signing for another customer',async()=>{
 (prisma.customer.findUniqueOrThrow as jest.Mock).mockResolvedValue({firstName:'Test',lastName:'Customer'});
 await expect(new ServiceService().addApproval('latest',{customerId:'customer',approved:true,consentAccepted:true,expectedVersion:1,expectedHash:estimateContentHash(latest),signerName:'Other Person',signatureImage:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='},'actor')).rejects.toThrow('Relationship');
});
