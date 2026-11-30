import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatEstimateMoney } from "@/features/job-cards/components/repair-workspace-helpers";
import { creditTypes, statusLabels, type CreditSummary } from "./use-credit-control";

export function CreditCheckBadge({ status }: { status: CreditSummary["checkStatus"] }) {
  return <Badge tone={status === "APPROVED" ? "green" : status === "PENDING" ? "amber" : "neutral"}>
    Credit check: {status ? statusLabels[status] : "Pending"}
  </Badge>;
}

export function CreditSummaryDetails({ summary }: { summary: CreditSummary }) {
  return <dl className="grid grid-cols-2 gap-3 rounded-md border border-border p-3 sm:grid-cols-4">
    <div><dt className="text-sm text-muted-foreground">Credit type</dt><dd>{creditTypes[summary.creditType]}</dd></div>
    <div><dt className="text-sm text-muted-foreground">Credit limit</dt><dd className="tabular-nums">{moneyLabel(summary.creditLimit)}</dd></div>
    <div><dt className="text-sm text-muted-foreground">Outstanding</dt><dd className="tabular-nums">{moneyLabel(summary.exposure?.outstanding)}</dd></div>
    <div><dt className="text-sm text-muted-foreground">Available credit</dt><dd className="tabular-nums">{moneyLabel(summary.exposure?.available)}</dd></div>
  </dl>;
}

function moneyLabel(value: number | null | undefined) {
  return value == null ? "Not provided" : formatEstimateMoney(value, "NGN");
}

export function RequestCreditLink({ customerId, jobCardId, estimateId }: { customerId: string; jobCardId?: string; estimateId?: string }) {
  const query = new URLSearchParams({ customerId });
  if (jobCardId) query.set("jobCardId", jobCardId);
  if (estimateId) query.set("estimateId", estimateId);
  return <Button asChild variant="outline" size="sm">
    <Link href={`/credit-control?${query}`}>Request one-time credit</Link>
  </Button>;
}
