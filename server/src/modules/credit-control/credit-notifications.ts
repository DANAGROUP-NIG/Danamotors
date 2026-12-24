import type { Prisma } from "@prisma/client";
import { NotificationRepository } from "../notification/notification.repository";

const repository = new NotificationRepository();
// TODO(confirm): enable an email adapter here only after the business approves email delivery.
export type CreditEmailHook = (event: { type: string; eventId: string; message: string }) => Promise<void>;

interface RecipientTarget {
  label: string;
  roles: string[];
  userId?: string;
  allBranches?: boolean;
}

export async function notifyCreditRecipients(
  tx: Prisma.TransactionClient,
  input: {
    eventId: string;
    branchId: string;
    actorId: string;
    targets: RecipientTarget[];
    type: string;
    title: string;
    message: string;
    link: string;
  },
) {
  const { targets, branchId } = input;
  const users = await tx.user.findMany({
    where: {
      isActive: true,
      OR: targets.map(target => ({
        ...(target.allBranches ? {} : { branchId }),
        ...(target.userId === undefined ? {} : { id: target.userId }),
        role: { name: { in: target.roles } },
      })),
    },
    select: { id: true, branchId: true, role: { select: { name: true } } },
  });
  const missing = targets.filter(target => !users.some(user =>
    (target.allBranches || user.branchId === branchId) &&
    (target.userId === undefined || user.id === target.userId) &&
    target.roles.includes(user.role.name),
  )).map(target => target.label);
  const warning = missing.length ? `No active notification recipient for ${missing.join(", ")}.` : null;
  if (warning) {
    await tx.auditLog.create({
      data: {
        userId: input.actorId,
        action: "CREDIT_NOTIFICATION_RECIPIENT_MISSING",
        details: JSON.stringify({ eventId: input.eventId, warning }),
      },
    });
  }
  if (users.length) {
    await repository.createMany(users.map(user => ({
      userId: user.id,
      branchId,
      dedupeKey: `${input.type}:${input.eventId}:${user.id}`,
      type: input.type,
      title: input.title,
      message: input.message,
      link: input.link,
    })), tx);
  }
  return warning;
}
