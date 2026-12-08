"use client";

import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { INVENTORY_PERMISSIONS } from "@/features/auth/roles";
import { usePendingDiscrepancies } from "../hooks";
import type { PendingDiscrepancy } from "../types";

/**
 * Tells an approver on the MIT or STN list how many receipts of that kind wait for shortage approval
 * (legacy S/E Approval), with a link to the approval queue. Shows nothing to other users or when none wait.
 */
export function PendingShortagesNotice({ source }: { source: PendingDiscrepancy["source"] }) {
  const { hasPermission } = useAuth();
  const allowed = hasPermission(INVENTORY_PERMISSIONS.STOCK_DISCREPANCY_APPROVE);
  const { data } = usePendingDiscrepancies(allowed);
  const count = (data?.items ?? []).filter((d) => d.source === source).length;
  if (!allowed || count === 0) return null;
  const what = source === "MOBIS" ? (count === 1 ? "MRN" : "MRNs") : count === 1 ? "SRN" : "SRNs";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <span className="flex items-center gap-2">
        <ShieldAlert className="size-4 shrink-0" />
        {count} {what} with damaged or short units {count === 1 ? "waits" : "wait"} for your approval.
      </span>
      <Link href="/inventory/discrepancies" className="font-medium underline underline-offset-2 hover:text-amber-900">
        Review shortages
      </Link>
    </div>
  );
}
