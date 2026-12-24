"use client";

import { useBranchStore } from "@/store/branch.store";

/**
 * The branch a parts/inventory list shows: the sidebar switcher's pick, or undefined for "All Branches".
 * Lists send it as ?branchId; the server still holds users without cross-branch access to their own branch,
 * and adds the picked branch's store locations (Quick Service Bay, CPD PST, godowns), which the switcher does not list.
 */
export function useListBranchId(): string | undefined {
  return useBranchStore((s) => s.activeBranch?.id) ?? undefined;
}

/** True when the rows come from more than one branch or store location, so the list should say which. */
export function spansBranches<T>(rows: T[], branchOf: (row: T) => string | null | undefined): boolean {
  return new Set(rows.map(branchOf).filter(Boolean)).size > 1;
}
