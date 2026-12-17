import { updateBranchSchema } from './branch.validation';

const id = '00000000-0000-4000-8000-000000000000';

describe('updateBranchSchema contact fields', () => {
  it('clears a contact field sent empty or null, and trims the rest', () => {
    const { body } = updateBranchSchema.parse({ params: { id }, body: { phone2: '', fax: '  ', email: '', address: null, phoneNumber: ' 0812 ' } });
    expect(body).toMatchObject({ phone2: null, fax: null, email: null, address: null, phoneNumber: '0812' });
  });

  it('still refuses a malformed email and leaves fields not sent alone', () => {
    expect(() => updateBranchSchema.parse({ params: { id }, body: { email: 'not-an-email' } })).toThrow();
    expect(updateBranchSchema.parse({ params: { id }, body: { name: 'Kia Plaza' } }).body).toEqual({ name: 'Kia Plaza' });
  });

  it('accepts the central store flag and refuses a non-boolean', () => {
    expect(updateBranchSchema.parse({ params: { id }, body: { isCentralStore: true } }).body).toEqual({ isCentralStore: true });
    expect(() => updateBranchSchema.parse({ params: { id }, body: { isCentralStore: 'yes' } })).toThrow();
  });

  it('keeps isActive, so Activate / Deactivate on the Branches page are saved', () => {
    expect(updateBranchSchema.parse({ params: { id }, body: { isActive: true } }).body).toEqual({ isActive: true });
    expect(updateBranchSchema.parse({ params: { id }, body: { isActive: false } }).body).toEqual({ isActive: false });
    expect(() => updateBranchSchema.parse({ params: { id }, body: { isActive: 'yes' } })).toThrow();
  });
});
