"use client";
import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Loader2,
  PackageCheck,
  PackageOpen,
  RefreshCw,
  ShieldOff,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/headers/page-header";
import { NumberInput } from "@/components/forms/NumberInput";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { useAuth } from "@/features/auth/hooks/use-auth";
import {
  INVENTORY_PERMISSIONS,
  JOB_PART_ISSUER_ROLES,
} from "@/features/auth/roles";
import { apiErrorMessage } from "@/features/warranty/lib/warranty-format";
import { NOT_PROVIDED, formatDateTime, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useBranchStore } from "@/store/branch.store";
import { useIssueParts, usePartsToIssue } from "../../hooks/use-parts-to-issue";
import { STAGE_LABELS } from "../../lib/job-stage.logic";
import {
  defaultIssueQuantity,
  issuePlan,
  issueQuantityProblem,
  issuedToast,
} from "../../lib/parts-issue.logic";
import type { JobPartsToIssue } from "../../types/parts-issue.types";
import { PartSourceBadge } from "@/features/inventory/components/PartNumber";

/**
 * The store's queue: parts customers approved on estimates, waiting to be issued to the job.
 * Issuing tells the technician the parts are ready to collect; they sign for them on the job.
 */
export function PartsToIssuePage() {
  const { hasAccess, hasPermission, isHydrated } = useAuth();
  const activeBranch = useBranchStore((state) => state.activeBranch);
  const allowed =
    hasAccess(JOB_PART_ISSUER_ROLES) &&
    hasPermission(INVENTORY_PERMISSIONS.PARTISSUANCE_CREATE);
  const query = usePartsToIssue(activeBranch?.id, allowed);
  const focus = useSearchParams().get("job");

  const header = (
    <PageHeader
      title="Parts to issue"
      description={`Parts customers approved on estimates at ${activeBranch?.name ?? "your branch"}, waiting for the store. Issuing tells the technician the parts are ready to collect.`}
      actions={
        allowed && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            className="gap-1.5"
          >
            {query.isFetching ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-4" aria-hidden="true" />
            )}
            Refresh
          </Button>
        )
      }
    />
  );

  let body;
  if (isHydrated && !allowed)
    body = (
      <p className="flex items-start gap-2 rounded-xl border border-border bg-card p-4 text-sm">
        <ShieldOff
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        Store managers and administrators with part issue access can use this
        page.
      </p>
    );
  else if (!activeBranch)
    body = (
      <p className="rounded-xl border border-border bg-card p-4 text-sm">
        Choose a branch at the top of the menu to see its parts requests.
      </p>
    );
  else if (query.isPending) body = <LoadingSkeleton />;
  else if (query.isError)
    body = (
      <div
        role="alert"
        className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm"
      >
        <p>
          {apiErrorMessage(
            query.error,
            "The parts requests could not be loaded. Check your connection and try again.",
          )}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  else if (!query.data.jobs.length)
    body = (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-10 text-center">
        <PackageCheck
          className="size-8 text-muted-foreground"
          aria-hidden="true"
        />
        <p className="font-semibold">No parts waiting to be issued</p>
        <p className="max-w-md text-sm text-muted-foreground">
          A job appears here when the customer approves an estimate with parts.
          You also get a notice, &quot;Parts requested&quot;, that opens this
          page.
        </p>
      </div>
    );
  else
    body = (
      <div className="space-y-4">
        {query.data.jobs.map((job) => (
          <JobCardParts
            key={job.id}
            job={job}
            branchId={activeBranch.id}
            highlighted={job.id === focus}
          />
        ))}
      </div>
    );

  return (
    <div className="space-y-6 p-4 lg:p-6">
      {header}
      {body}
    </div>
  );
}

/** One job's parts to issue. On the job card itself (onJobCard) it drops the job heading link. */
export function JobCardParts({
  job,
  branchId,
  highlighted,
  onJobCard = false,
}: {
  job: JobPartsToIssue;
  branchId: string;
  highlighted: boolean;
  onJobCard?: boolean;
}) {
  const { user } = useAuth();
  const issue = useIssueParts();
  const headingId = useId();
  const [quantities, setQuantities] = useState<Record<string, number | null>>(
    {},
  );
  const plan = issuePlan(job.parts, quantities);

  useEffect(() => {
    if (highlighted)
      document
        .getElementById(`parts-job-${job.id}`)
        ?.scrollIntoView({ block: "start" });
  }, [highlighted, job.id]);

  const submit = () => {
    if (plan.blocked || issue.isPending || !user) return;
    issue.mutate(
      { job, branchId, issuedById: user.id, lines: plan.lines },
      {
        onSuccess: (count) => {
          setQuantities({});
          toast.success(issuedToast(count, job));
        },
        onError: (error) =>
          toast.error(
            apiErrorMessage(
              error,
              `The parts for job ${job.jobNumber} could not be issued. Check your connection and try again.`,
            ),
          ),
      },
    );
  };

  return (
    <section
      id={`parts-job-${job.id}`}
      aria-labelledby={headingId}
      className={cn(
        "scroll-mt-24 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5",
        highlighted && "ring-2 ring-primary",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2
            id={headingId}
            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-semibold"
          >
            <span className="tabular-nums">
              {onJobCard ? "Parts to issue" : `Job ${job.jobNumber}`}
            </span>
            <span>{job.plate ?? NOT_PROVIDED}</span>
            <StatusBadge
              status={STAGE_LABELS[job.stage]}
              tone="blue"
              className="text-xs normal-case"
            />
          </h2>
          <p className="text-sm text-muted-foreground">
            {job.vehicle ?? NOT_PROVIDED}. Technician:{" "}
            {job.technician ?? "Not assigned"}. Requested{" "}
            {job.requestedAt ? formatDateTime(job.requestedAt) : NOT_PROVIDED}.
          </p>
        </div>
        {!onJobCard && (
          <Link
            href={`/job-cards/${job.id}`}
            className="rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open job card
          </Link>
        )}
      </div>

      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">
            Parts to issue for job {job.jobNumber}
          </caption>
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th scope="col" className="py-2 pr-3 font-medium">
                Part number
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Part
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                Approved
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                Issued
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                To issue
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                In stock
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Rack
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Issue now
              </th>
            </tr>
          </thead>
          <tbody>
            {job.parts.map((part) => {
              const value =
                quantities[part.sparePartId] ?? defaultIssueQuantity(part);
              const problem = issueQuantityProblem(part, value);
              const inputId = `${headingId}-${part.sparePartId}`;
              return (
                <tr
                  key={part.sparePartId}
                  className="border-b border-border last:border-0 align-top"
                >
                  <td className="py-2 pr-3 font-mono text-xs">
                    {part.partNumber ?? NOT_PROVIDED}
                    <PartSourceBadge flag={part.partFlag} />
                  </td>
                  <td className="py-2 pr-3">{part.description}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatQuantity(part.requested)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatQuantity(part.issued)}
                  </td>
                  <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                    {formatQuantity(part.outstanding)}
                  </td>
                  <td
                    className={cn(
                      "py-2 pr-3 text-right tabular-nums",
                      part.available < part.outstanding &&
                        "font-semibold text-red-700",
                    )}
                  >
                    {formatQuantity(part.available)}
                  </td>
                  <td className="py-2 pr-3">{part.rack ?? NOT_PROVIDED}</td>
                  <td className="py-2 text-right">
                    <label htmlFor={inputId} className="sr-only">
                      Quantity of {part.description} to issue
                    </label>
                    <NumberInput
                      id={inputId}
                      min={0}
                      step={1}
                      inputMode="numeric"
                      className="ml-auto h-9 w-20 rounded-lg border border-border bg-background px-2 text-right text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={value}
                      disabled={issue.isPending}
                      aria-invalid={!!problem}
                      aria-describedby={
                        problem ? `${inputId}-error` : undefined
                      }
                      onValueChange={(next) =>
                        setQuantities((current) => ({
                          ...current,
                          [part.sparePartId]: next ?? 0,
                        }))
                      }
                    />
                    {problem && (
                      <p
                        id={`${inputId}-error`}
                        className="mt-1 max-w-56 text-left text-xs text-destructive"
                      >
                        {problem}
                      </p>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {plan.blocked && (
          <p className="text-sm text-muted-foreground">{plan.blocked}</p>
        )}
        <Button
          type="button"
          onClick={submit}
          disabled={!!plan.blocked || issue.isPending}
          className="w-full gap-1.5 sm:w-auto"
        >
          {issue.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <PackageOpen className="size-4" aria-hidden="true" />
          )}
          {issue.isPending
            ? "Issuing parts"
            : `Issue parts for job ${job.jobNumber}`}
        </Button>
      </div>
    </section>
  );
}
