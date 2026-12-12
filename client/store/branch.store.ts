"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface Branch {
  id: string;
  name: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  phoneNumber?: string;
  email?: string;
  isActive?: boolean;
  usersCount?: number;
  location?: string;
  /** Legacy store-location code, e.g. A, QS, DH. */
  code?: string | null;
  /** Legacy storelocation.ShortName, e.g. VI-2 (printed on barcode labels). */
  shortName?: string | null;
  /** Set when this branch is a sub-location (store, godown) at another branch's premises. */
  parentBranchId?: string | null;
  parentBranch?: { id: string; name: string; code: string | null } | null;
  /** The Central Parts Department (legacy DH); only one branch is marked. */
  isCentralStore?: boolean;
  /** Listed in the sidebar branch switcher. */
  showInSwitcher?: boolean;
}

type BranchState = {
  // data
  branches: Branch[];
  activeBranch: Branch | null;

  // fetch status
  isLoading: boolean;
  isFetched: boolean;
  error: string | null;

  // actions
  setBranches: (branches: Branch[]) => void;
  setActiveBranch: (branch: Branch) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  reset: () => void;
};

const initialState = {
  branches: [],
  activeBranch: null,
  isLoading: false,
  isFetched: false,
  error: null,
};

/** The branches the sidebar switcher lists: not store locations inside a branch (Branch → Show in branch switcher). */
export function switcherBranches<B extends { showInSwitcher?: boolean }>(branches: B[]): B[] {
  return branches.filter((b) => b.showInSwitcher !== false);
}

export const useBranchStore = create<BranchState>()(
  persist(
    (set) => ({
      ...initialState,

      setBranches: (branches) =>
        set((state) => ({
          branches,
          isLoading: false,
          isFetched: true,
          error: null,
          activeBranch:
            // Preserve "All Branches" (null) once user explicitly selected it
            state.isFetched && state.activeBranch === null
              ? null
              : state.activeBranch &&
                  switcherBranches(branches).some((b) => b.id === state.activeBranch!.id)
                ? state.activeBranch
                : (switcherBranches(branches)[0] ?? null),
        })),

      setActiveBranch: (branch) => set({ activeBranch: branch }),

      setLoading: (isLoading) => set({ isLoading }),

      setError: (error) => set({ error, isLoading: false }),

      reset: () => set(initialState),
    }),
    {
      name: "DanaMotors-active-branch",
      // Only persist the selected branch, not the full list or loading state —
      // the list is always re-fetched from the server on mount.
      partialize: (state) => ({ activeBranch: state.activeBranch }),
    }
  )
);
