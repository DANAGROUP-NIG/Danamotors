jest.mock('../../prisma/client', () => ({ __esModule: true, default: {} }));

import { resolveFindingItems } from './job-diagnosis.service';

const tx = (parts: { id: string; name: string; retailRate: number | null }[]) => ({
  labourItem: { findMany: jest.fn().mockResolvedValue([]) },
  sparePart: { findMany: jest.fn().mockResolvedValue(parts.map((part) => ({ ...part, taxCategory: 'SPARES', reportTaxCategoryCode: null }))) },
}) as unknown as Parameters<typeof resolveFindingItems>[0];

describe('parts on a finding', () => {
  it('takes a priced part', async () => {
    const items = await resolveFindingItems(tx([{ id: 'p1', name: 'Air filter element', retailRate: 8500 }]), [{ kind: 'PART', referenceId: 'p1', quantity: 1 }]);
    expect(items).toMatchObject([{ kind: 'PART', referenceId: 'p1', description: 'Air filter element' }]);
  });

  it('refuses a part with no retail rate, naming the field and the fix', async () => {
    // It could never be priced on the estimate, and a finding cannot be withdrawn (live job 2026000098).
    const result = resolveFindingItems(tx([{ id: 'p2', name: 'Air Filter', retailRate: null }]), [{ kind: 'PART', referenceId: 'p2', quantity: 1 }]);
    await expect(result).rejects.toThrow('This part has no price yet. Ask the store to set its retail rate, or choose another part.');
    await expect(result).rejects.toMatchObject({ code: 'FIELD_VALIDATION', details: { field: 'items.0.referenceId' } });
  });
});
