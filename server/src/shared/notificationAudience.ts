import type { Prisma } from "@prisma/client";
import prisma from "../prisma/client";
import { holdsPermission } from "./effectivePermissions";
import {
  GENERAL_DEPARTMENT_ROLES,
  OWN_BRANCH_DEPARTMENT_ROLES,
  PERMISSIONS,
  ROLES,
  STORE_ROLES,
} from "./constants/roles";

/**
 * Who a notification goes to: the users who hold the permission needed to act on it, at the branch that has
 * to act, rather than everyone with a given role name. Per-user grants and denials count (`holdsPermission`).
 *
 * - `branchId`: users of that branch who hold `permission`.
 * - `crossBranch`: also users who hold `permission` and `inventory:cross-branch` (general store managers),
 *   wherever they are. With no `branchId`, only they are told.
 *
 * Super admins hold every permission but are not sent day-to-day branch notifications.
 */
export type PermissionAudience = { permission: string; branchId?: string | null; crossBranch?: boolean };

/** Users with `inventory:cross-branch` as `effectivePermissions` works it out (department roles adjust it). */
function crossBranchUsers(): Prisma.UserWhereInput {
  return {
    OR: [
      { role: { name: { in: [...GENERAL_DEPARTMENT_ROLES] } } },
      {
        AND: [
          holdsPermission(PERMISSIONS.INVENTORY_CROSS_BRANCH),
          { role: { name: { notIn: [...OWN_BRANCH_DEPARTMENT_ROLES] } } },
        ],
      },
    ],
  };
}

export function permissionAudienceWhere(audience: PermissionAudience): Prisma.UserWhereInput | null {
  const scopes: Prisma.UserWhereInput[] = [];
  if (audience.branchId) scopes.push({ branchId: audience.branchId });
  if (audience.crossBranch) scopes.push(crossBranchUsers());
  if (!scopes.length) return null;
  return {
    isActive: true,
    role: { name: { not: ROLES.SUPER_ADMIN } },
    AND: [holdsPermission(audience.permission), { OR: scopes }],
  };
}

export async function usersForAudiences(audiences: PermissionAudience[]): Promise<string[]> {
  const where = audiences.map(permissionAudienceWhere).filter((w): w is Prisma.UserWhereInput => !!w);
  if (!where.length) return [];
  const users = await prisma.user.findMany({ where: { OR: where }, select: { id: true } });
  return users.map((u) => u.id);
}

/**
 * Minimum-stock (low stock) alerts are for store staff only: the store roles at the branch, and general store
 * managers everywhere. No other role is told, whatever permissions it holds.
 */
export async function storeStaffIds(branchId: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      OR: [
        { role: { name: ROLES.GENERAL_STORE_MANAGER } },
        { role: { name: { in: STORE_ROLES.filter((r) => r !== ROLES.GENERAL_STORE_MANAGER) } }, branchId },
      ],
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}
