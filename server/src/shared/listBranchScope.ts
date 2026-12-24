import { Request } from "express";
import prisma from "../prisma/client";
import { assertInventoryBranchAccess } from "../middleware/authorize";
import { PERMISSIONS, ROLES } from "./constants/roles";

/** SuperAdmin, or anyone granted inventory:cross-branch, may look at every branch's documents. */
export function isInventoryCrossBranch(req: Request): boolean {
  return req.user?.role === ROLES.SUPER_ADMIN || req.user?.permissions.includes(PERMISSIONS.INVENTORY_CROSS_BRANCH) === true;
}

/**
 * Branches a parts/inventory list shows, from the sidebar branch switcher (?branchId).
 * - Cross-branch users: the branch picked plus its store locations (Quick Service Bay, CPD PST, godowns…),
 *   which the switcher does not list; every branch when none is picked ("All Branches").
 * - Everyone else: their own branch only, whatever is asked (unchanged).
 */
export async function inventoryListBranches(req: Request): Promise<string[] | undefined> {
  if (isInventoryCrossBranch(req)) {
    const asked = typeof req.query.branchId === "string" ? req.query.branchId.trim() : "";
    if (!asked) return undefined;
    const stores = await prisma.branch.findMany({ where: { parentBranchId: asked }, select: { id: true } });
    return [asked, ...stores.map((s) => s.id)];
  }
  assertInventoryBranchAccess(req, [req.user?.branchId]);
  return req.user?.branchId ? [req.user.branchId] : undefined;
}

/** Prisma filter on one branch column for a list scope: nothing for all branches. */
export function branchFilter(branchIds: string | string[] | undefined, field = "branchId"): Record<string, unknown> {
  if (branchIds === undefined) return {};
  if (typeof branchIds === "string") return branchIds ? { [field]: branchIds } : {};
  return { [field]: branchIds.length === 1 ? branchIds[0] : { in: branchIds } };
}
