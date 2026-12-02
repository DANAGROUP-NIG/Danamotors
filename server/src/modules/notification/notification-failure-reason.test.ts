import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { failureReason } from './notification-failure-reason';

describe('failure reason stored for an outbox event', () => {
  it('names the database error code and fields, never the driver message', () => {
    const error = new Prisma.PrismaClientKnownRequestError('Unique constraint failed: phone 08035550142', { code: 'P2002', clientVersion: 'test', meta: { target: ['userId', 'dedupeKey'] } });
    const reason = failureReason(error);
    expect(reason).toBe('Notification routing or persistence failed: database error P2002 on userId, dedupeKey');
    expect(reason).not.toContain('0803');
  });

  it('keeps the wording the notification code throws itself', () => {
    expect(failureReason(new Error('No active parts notification recipient'))).toBe('Notification routing or persistence failed: No active parts notification recipient');
  });

  it('gives the field paths of a bad snapshot, and only the name of other errors', () => {
    const parsed = z.object({ jobNumber: z.string() }).safeParse({ jobNumber: 1 });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(failureReason(parsed.error)).toBe('Notification routing or persistence failed: invalid event snapshot at jobNumber');
    expect(failureReason(new TypeError('secret detail'))).toBe('Notification routing or persistence failed: TypeError');
    expect(failureReason(undefined)).toBe('Notification routing or persistence failed: unknown error');
  });

  it('is never longer than 300 characters', () => {
    expect(failureReason(new Error('x'.repeat(1000)))).toHaveLength(300);
  });
});
