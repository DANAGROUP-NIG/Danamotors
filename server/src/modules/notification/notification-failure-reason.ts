import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';

const MAX = 300;
const GENERIC = 'Notification routing or persistence failed';

/**
 * A bounded, safe reason for an outbox event that failed every attempt, stored on the failure row and
 * logged with the server warning. Database errors give their code and the fields involved, never the
 * driver message or SQL parameters (they can hold customer details). Snapshot errors give the field
 * paths. Errors the notification code throws itself carry fixed wording and are kept as written.
 */
export function failureReason(error: unknown): string {
  let detail: string;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const target = error.meta?.target;
    const fields = Array.isArray(target) ? target.join(', ') : typeof target === 'string' ? target : '';
    detail = `database error ${error.code}${fields ? ` on ${fields}` : ''}`;
  } else if (error instanceof Prisma.PrismaClientValidationError) {
    detail = 'database query validation error';
  } else if (error instanceof Prisma.PrismaClientUnknownRequestError || error instanceof Prisma.PrismaClientRustPanicError || error instanceof Prisma.PrismaClientInitializationError) {
    detail = `database ${error.name}`;
  } else if (error instanceof ZodError) {
    detail = `invalid event snapshot at ${error.issues.map((issue) => issue.path.join('.') || '(root)').join(', ')}`;
  } else if (error instanceof Error && error.constructor === Error) {
    detail = error.message;
  } else if (error instanceof Error) {
    detail = error.name;
  } else {
    detail = 'unknown error';
  }
  return `${GENERIC}: ${detail}`.slice(0, MAX);
}
