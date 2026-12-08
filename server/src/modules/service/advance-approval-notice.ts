import type { Prisma } from "@prisma/client";
import { PERMISSIONS, ROLES } from "../../shared/constants/roles";
import { holdsPermission } from "../../shared/effectivePermissions";
import { workshopNotification } from "../notification/notification.events";
import { isAdvanceSettled } from "./job-deposit.service";
import { holdForAdvance } from "./job-stage.writer";

export async function notifyAdvanceAfterApproval(
  tx: Prisma.TransactionClient,
  job: { id: string; branchId: string; jobNumber: string; serviceAdvisorId: string | null },
  estimateId: string,
  recordedBy?: string,
) {
  if (await isAdvanceSettled(tx, job.id)) return;
  const staff = await tx.user.findMany({
    where: { branchId: job.branchId, isActive: true, ...(recordedBy && { id: { not: recordedBy } }),
      ...holdsPermission(PERMISSIONS.RECEIPT_CREATE) },
    select: { id: true, role: { select: { name: true } } },
  });
  const officers = staff.filter(user => user.role.name === ROLES.BILLING_OFFICER);
  const eligible = staff.filter(user => user.role.name !== ROLES.ADMIN && user.role.name !== ROLES.SUPER_ADMIN);
  const recipients = officers.length ? officers : eligible.length ? eligible : staff;
  if (!recipients.length) return;
  const notice = workshopNotification("ADVANCE_REQUESTED", {
    dedupeKey: `${job.id}:customer-approval:${estimateId}`,
    jobCardId: job.id, jobNumber: job.jobNumber, branchId: job.branchId,
    registration: "",
  });
  await tx.notification.createMany({
    data: recipients.map(({ id }) => ({ ...notice, userId: id })),
    skipDuplicates: true,
  });
  const actor = recordedBy ?? job.serviceAdvisorId;
  if (actor) await holdForAdvance(tx, job.id, actor, undefined, { checkedOutstanding: true });
}
