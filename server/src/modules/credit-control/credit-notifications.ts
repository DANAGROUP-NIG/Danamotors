import type { Prisma } from "@prisma/client";
import { ROLES } from "../../shared/constants/roles";
import { NotificationRepository } from "../notification/notification.repository";

const repository = new NotificationRepository();
const currency = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });

export async function notifyDeclinedCreditCheck(
  tx: Prisma.TransactionClient,
  check: { id: string; jobCardId: string; branchId: string; serviceAdvisorId: string | null },
  actorId: string,
  overLimit: number,
  comment: string,
) {
  const detail = overLimit > 0
    ? `The estimate exceeds available credit by ${currency.format(overLimit)}.`
    : "The estimate is within the available limit.";
  return notifyCreditRecipients(tx, {
    eventId: check.id,
    branchId: check.branchId,
    actorId,
    targets: [
      { label: "CCU", roles: [ROLES.CCU_MANAGER, ROLES.CCU_OFFICER] },
      { label: "Service manager", roles: [ROLES.SERVICE_MANAGER] },
      { label: "Service advisor", roles: [ROLES.SERVICE_ADVISOR], userId: check.serviceAdvisorId ?? "" },
    ],
    type: "CREDIT_CHECK_DECLINED",
    title: "Estimate credit declined",
    message: `${detail} Credit Control comment: ${comment}`,
    link: `/job-cards/${check.jobCardId}`,
  });
}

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
