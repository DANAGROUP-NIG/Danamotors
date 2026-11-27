import { summariseReceipts } from './receipt.service';

describe('Receipt Register summary (legacy Cash/Bank Flow date-wise and month-wise)', () => {
  const receipts = [
    { issuedAt: new Date('2026-03-01T09:00:00Z'), amount: 1000, mode: 'CASH' },
    { issuedAt: new Date('2026-03-01T15:00:00Z'), amount: 2500.5, mode: 'BANK_TRANSFER' },
    // 23:30 UTC on 1 March is 00:30 on 2 March in Lagos.
    { issuedAt: new Date('2026-03-01T23:30:00Z'), amount: 400, mode: 'POS' },
    { issuedAt: new Date('2026-04-10T10:00:00Z'), amount: 700, mode: 'CASH' },
  ];

  it('totals receipts per Lagos day, in date order, with the amount by mode', () => {
    expect(summariseReceipts([...receipts].reverse(), 'DAY')).toEqual([
      { period: '2026-03-01', count: 2, amount: 3500.5, byMode: { CASH: 1000, BANK_TRANSFER: 2500.5 } },
      { period: '2026-03-02', count: 1, amount: 400, byMode: { POS: 400 } },
      { period: '2026-04-10', count: 1, amount: 700, byMode: { CASH: 700 } },
    ]);
  });

  it('totals receipts per month', () => {
    expect(summariseReceipts(receipts, 'MONTH')).toEqual([
      { period: '2026-03', count: 3, amount: 3900.5, byMode: { CASH: 1000, BANK_TRANSFER: 2500.5, POS: 400 } },
      { period: '2026-04', count: 1, amount: 700, byMode: { CASH: 700 } },
    ]);
  });
});
