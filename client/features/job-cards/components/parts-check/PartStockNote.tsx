"use client";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { CHANGE_REASON_LABELS, STOCK_ANSWER_BADGE, stockAnswerText } from "../../lib/parts-check.logic";
import type { EstimateLine } from "../../types/job-estimate.types";

/**
 * Under a part line on the estimate (staff screens only, never the customer's print): what the store found
 * at the parts check, and whether the part was changed from the one the technician asked for.
 */
export function PartStockNote({ line }: { line: Pick<EstimateLine, "stock" | "partChange"> }) {
  if (!line.stock && !line.partChange) return null;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1">
      {line.stock && (
        <StatusBadge status={stockAnswerText(line.stock.answer, line.stock.expectedOn)} tone={STOCK_ANSWER_BADGE[line.stock.answer].tone} className="text-xs normal-case" />
      )}
      {line.partChange && (
        <span className="text-xs text-muted-foreground" title={line.partChange.requestedDescription ? `Asked for: ${line.partChange.requestedDescription}` : undefined}>
          {CHANGE_REASON_LABELS[line.partChange.reason]}
          {line.partChange.requestedDescription ? `, in place of ${line.partChange.requestedDescription}` : ""}
        </span>
      )}
    </span>
  );
}
