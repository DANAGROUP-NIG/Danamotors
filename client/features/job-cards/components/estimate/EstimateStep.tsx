"use client";
import { PartsQueryCard } from "../parts-check/PartsQueryCard";
import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  ClipboardList,
  FileText,
  Landmark,
  Loader2,
  Phone,
  Printer,
  RefreshCw,
  ShieldOff,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { apiErrorMessage } from "@/features/warranty/lib/warranty-format";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  useJobEstimate,
  useNotifyCashier,
  usePrepareEstimate,
  usePresentEstimate,
  useSaveEstimateDraft,
  useSubmitEstimateReview,
} from "../../hooks/use-job-estimate";
import {
  TAB_LABELS,
  advanceMissingReason,
  canAskForAdvance,
  currentTab,
  draftFromLines,
  draftPayload,
  estimateTitle,
  advanceAmountProblem,
  advanceAmountText,
  advancePercent,
  suggestedAdvance,
  quantityProblem,
  type DraftLine,
  type EstimateTab,
} from "../../lib/estimate.logic";
import type { JobCard } from "../../types/job-card.types";
import type { JobEstimateStep } from "../../types/job-estimate.types";
import type { StageBarProps } from "../check-in/CheckInStep";
import { StageActionBar } from "../workspace/StageActionBar";
import { StageCard } from "../workspace/StageCard";
import { formatMoney } from "@/lib/format";
import { AdvanceRelease, ExemptionCard } from "./AdvanceRelease";
import { CustomerApproval } from "./CustomerApproval";
import { DeclinedAll } from "./DeclinedAll";
import {
  EstimateLinesEditor,
  EstimateSummary,
  draftTotals,
} from "./EstimatePrepare";
import { EstimateReadOnly } from "./EstimateReadOnly";
import { BranchEstimateReview } from "./BranchEstimateReview";
import { supplementaryView } from "../../lib/repair.logic";
import { PhoneApprovalDialog } from "./PhoneApprovalDialog";
import {
  ReturnToAdvisorButton,
  withoutBillingReturn,
} from "./ReturnToAdvisorDialog";
import { fullName } from "../../lib/diagnosis.logic";

const statusOf = (error: unknown) =>
  (error as { response?: { status?: number } } | null)?.response?.status;
const TAB_ICONS = {
  PREPARE: FileText,
  APPROVAL: UserRound,
  ADVANCE: Landmark,
} as const;

export function EstimateAccessDenied() {
  return (
    <StageCard title="Estimate">
      <p className="flex items-start gap-2 text-sm">
        <ShieldOff
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span>
          You do not have access to estimates. The service advisor prepares the
          estimate, takes the customer&apos;s approval and releases the job to
          the workshop.
        </span>
      </p>
    </StageCard>
  );
}

function LoadProblem({
  onRetry,
  fetching,
}: {
  onRetry: () => void;
  fetching: boolean;
}) {
  return (
    <StageCard title="Estimate">
      <p role="alert" className="text-sm">
        The estimate could not be loaded. Check your connection and try again.
      </p>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={fetching}
          onClick={onRetry}
        >
          {fetching ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          Try again
        </Button>
      </div>
    </StageCard>
  );
}

/** The estimate, read only: a finished step's summary, and other staff while the job is at the estimate. */
export function EstimateEvidence({ jobCardId }: { jobCardId: string }) {
  const query = useJobEstimate(jobCardId);
  if (query.isLoading) return <LoadingSkeleton label="Loading the estimate" />;
  if (statusOf(query.error) === 403) return <EstimateAccessDenied />;
  if (query.isError || !query.data)
    return (
      <LoadProblem
        onRetry={() => void query.refetch()}
        fetching={query.isFetching}
      />
    );
  return <EstimateReadOnly step={query.data} />;
}

/** Step 4: Prepare, Customer approval, Advance and release (or the all-declined path). */
export function EstimateStep({
  job,
  bar,
  readOnly,
}: {
  job: JobCard;
  bar: StageBarProps;
  readOnly: boolean;
}) {
  const query = useJobEstimate(job.id);
  if (query.isLoading)
    return (
      <>
        <LoadingSkeleton label="Loading the estimate" />
        <StageActionBar {...bar} primary={null} secondary={[]} />
      </>
    );
  if (statusOf(query.error) === 403)
    return (
      <>
        {/* The store sees no prices on the estimate, but answers the advisor's parts query here. */}
        <PartsQueryCard jobCardId={job.id} />
        <EstimateAccessDenied />
        <StageActionBar {...bar} />
      </>
    );
  if (query.isError || !query.data)
    return (
      <>
        <LoadProblem
          onRetry={() => void query.refetch()}
          fetching={query.isFetching}
        />
        <StageActionBar {...bar} primary={null} secondary={[]} />
      </>
    );
  const step = query.data;
  if (step.estimate?.reviewStatus === "ESTIMATE_PENDING_APPROVAL")
    return (
      <>
        <BranchEstimateReview key={step.estimate.updatedAt} step={step} />
        <EstimateReadOnly step={step} />
        <StageActionBar {...bar} primary={null} secondary={[]} />
      </>
    );
  if (readOnly || !step.access.canEdit)
    return (
      <>
        {/* The store answers the advisor's parts query from here (it sees the estimate read only). */}
        {step.estimate &&
          !step.estimate.approval &&
          !step.estimate.supplementary && (
            <PartsQueryCard jobCardId={job.id} estimate={step.estimate} />
          )}
        <BranchEstimateReview step={step} readOnly />
        <EstimateReadOnly step={step} />
        {/* A manager decides the waiver, or records that no advance is needed, from the read-only step. */}
        {step.estimate?.outcome === "ALL_DECLINED" && step.estimationCharge && (
          <DeclinedAll
            step={step}
            onCloseJob={() => bar.onDangerAction("CANCEL")}
          />
        )}
        {/* The billing officer records the advance here: they cannot edit the estimate, so they see the read-only step.
            The advance card shows only the actions each person may take (receive, exempt). */}
        {step.estimate?.approval &&
          step.estimate.outcome !== "ALL_DECLINED" &&
          (step.access.canReceive ? (
            <AdvanceRelease step={step as DraftStep} job={job} />
          ) : (
            step.access.canExempt && <ExemptionCard step={step as DraftStep} />
          ))}
        {/* The billing officer holding the job for the advance can hand it back with a note. */}
        <StageActionBar
          {...withoutBillingReturn(bar)}
          extra={
            <ReturnToAdvisorButton
              bar={bar}
              advisor={job.serviceAdvisor ? fullName(job.serviceAdvisor) : null}
            />
          }
        />
      </>
    );
  return (
    <>
      <BranchEstimateReview step={step} />
      <EstimateWork
        key={step.estimate?.id ?? "none"}
        job={job}
        step={step}
        bar={bar}
      />
    </>
  );
}

/**
 * Repair (phase 6): the supplementary revision for new findings, with only its new lines (prepare,
 * present, customer approval or phone approval). The earlier lines keep the customer's first answer.
 */
export function SupplementaryEstimate({
  job,
  bar,
}: {
  job: JobCard;
  bar: StageBarProps;
}) {
  const query = useJobEstimate(job.id);
  if (query.isLoading)
    return <LoadingSkeleton label="Loading the supplementary estimate" />;
  if (statusOf(query.error) === 403) return <EstimateAccessDenied />;
  if (query.isError || !query.data)
    return (
      <LoadProblem
        onRetry={() => void query.refetch()}
        fetching={query.isFetching}
      />
    );
  const step = supplementaryView(query.data);
  if (step.estimate?.reviewStatus === "ESTIMATE_PENDING_APPROVAL")
    return (
      <>
        <BranchEstimateReview key={step.estimate.updatedAt} step={query.data} />
        <EstimateReadOnly step={step} compact />
      </>
    );
  if (
    !step.access.canEdit ||
    !step.estimate?.supplementary ||
    step.estimate.approval
  )
    return (
      <>
        <EstimateReadOnly step={step} compact />
        <StageActionBar {...bar} />
      </>
    );
  return (
    <>
      <BranchEstimateReview step={step} />
      <EstimateWork
        key={step.estimate.id}
        job={job}
        step={step}
        bar={bar}
        supplementary
      />
    </>
  );
}

function EstimateWork({
  job,
  step,
  bar,
  supplementary = false,
}: {
  job: JobCard;
  step: JobEstimateStep;
  bar: StageBarProps;
  supplementary?: boolean;
}) {
  const { hasPermission } = useAuth();
  const live = currentTab(step);
  const [tab, setTab] = useState<EstimateTab>(live);
  useEffect(() => setTab(live), [live]);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const estimate = step.estimate;
  const declined = estimate?.outcome === "ALL_DECLINED";

  // A fragment, as the other steps: the sticky bar then sticks within the whole step section.
  return (
    <>
      {estimate && !declined && (
        <nav
          aria-label="Estimate steps"
          className={cn(
            "grid gap-1 rounded-xl border border-border bg-card p-1",
            supplementary ? "grid-cols-2" : "grid-cols-3",
          )}
        >
          {(supplementary
            ? (["PREPARE", "APPROVAL"] as const)
            : (["PREPARE", "APPROVAL", "ADVANCE"] as const)
          ).map((value, index) => {
            const Icon = TAB_ICONS[value];
            const reachable =
              index <= ["PREPARE", "APPROVAL", "ADVANCE"].indexOf(live);
            return (
              <button
                key={value}
                type="button"
                disabled={!reachable}
                aria-current={tab === value ? "step" : undefined}
                onClick={() => setTab(value)}
                className={cn(
                  "flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
                  tab === value
                    ? "bg-primary text-primary-foreground"
                    : "hover:bg-muted",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {/* Phones show the current part's name only; the others keep their name for screen readers. */}
                <span
                  className={cn(
                    "truncate",
                    tab !== value && "sr-only sm:not-sr-only",
                  )}
                >
                  {TAB_LABELS[value]}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Before the customer answers: ask the store for cheaper parts and use what it offers. */}
      {estimate && !estimate.approval && !declined && !supplementary && (
        <PartsQueryCard jobCardId={job.id} estimate={estimate} />
      )}

      {!estimate ? (
        <PrepareFirst job={job} step={step} bar={bar} />
      ) : declined ? (
        <>
          <EstimateReadOnly step={step} compact />
          <DeclinedAll
            step={step}
            onCloseJob={() => bar.onDangerAction("CANCEL")}
          />
          <StageActionBar {...bar} />
        </>
      ) : tab === "PREPARE" && estimate.approval ? (
        <>
          <EstimateReadOnly step={step} />
          <StageActionBar {...bar} primary={null} secondary={[]} />
        </>
      ) : tab === "PREPARE" ? (
        <DraftEditor
          job={job}
          step={step as DraftStep}
          bar={bar}
          decided={!!estimate.approval}
          onPhone={() => setPhoneOpen(true)}
          canPrint={hasPermission("estimate:print")}
          showAdvance={!supplementary}
        />
      ) : tab === "APPROVAL" ? (
        <>
          {estimate.approval ? (
            <EstimateReadOnly step={step} compact />
          ) : (
            <CustomerApproval step={step as DraftStep} />
          )}
          <StageActionBar
            {...bar}
            primary={null}
            secondary={[]}
            back={{
              label: "Back to prepare",
              onClick: () => setTab("PREPARE"),
            }}
            extra={
              step.access.canSign && !estimate.approval ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPhoneOpen(true)}
                >
                  <Phone aria-hidden="true" />
                  Record phone approval
                </Button>
              ) : undefined
            }
          />
        </>
      ) : supplementary ? (
        // Answered: the repair step takes over (the new work joins the work list).
        <EstimateReadOnly step={step} compact />
      ) : (
        <>
          <AdvanceRelease step={step as DraftStep} job={job} />
          <ReleaseBar step={step} bar={bar} />
        </>
      )}
      {estimate && !estimate.approval && step.access.canSign && (
        <PhoneApprovalDialog
          key={phoneOpen ? "open" : "closed"}
          jobCardId={step.jobCardId}
          jobNumber={step.jobNumber}
          customerName={step.customerName}
          estimate={estimate}
          open={phoneOpen}
          onClose={() => setPhoneOpen(false)}
        />
      )}
    </>
  );
}

type DraftStep = JobEstimateStep & {
  estimate: NonNullable<JobEstimateStep["estimate"]>;
};

function PrepareFirst({
  job,
  step,
  bar,
}: {
  job: JobCard;
  step: JobEstimateStep;
  bar: StageBarProps;
}) {
  const prepare = usePrepareEstimate(job.id);
  const [requestId] = useState(() => crypto.randomUUID());
  return (
    <>
      <StageCard title="Estimate">
        {step.canPrepare ? (
          <p className="text-sm">
            The diagnosis has {step.findingsCount}{" "}
            {step.findingsCount === 1 ? "item" : "items"} of work and parts.
            Prepare the estimate to price them from the catalogue. Who pays for
            each item comes from the warranty check.
          </p>
        ) : (
          <p className="flex items-start gap-2 text-sm">
            <ClipboardList
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            No findings yet. The diagnosis has no work or parts and the job has
            no service type, so there is nothing to price. Ask the workshop
            supervisor to complete the diagnosis.
          </p>
        )}
      </StageCard>
      <StageActionBar
        {...bar}
        primary={null}
        secondary={[]}
        next={
          step.canPrepare
            ? {
                label: "Prepare estimate",
                pending: prepare.isPending,
                pendingLabel: "Preparing estimate",
                onClick: () => {
                  if (prepare.isPending) return;
                  prepare
                    .mutateAsync(requestId)
                    .then(() =>
                      toast.success(
                        `Estimate prepared for job ${step.jobNumber}`,
                      ),
                    )
                    .catch((error: unknown) =>
                      toast.error(
                        apiErrorMessage(
                          error,
                          "The estimate was not prepared. Check your connection and try again.",
                        ),
                      ),
                    );
                },
              }
            : undefined
        }
      />
    </>
  );
}

function DraftEditor({
  job,
  step,
  bar,
  decided,
  onPhone,
  canPrint,
  showAdvance,
}: {
  job: JobCard;
  step: DraftStep;
  bar: StageBarProps;
  decided: boolean;
  onPhone: () => void;
  canPrint: boolean;
  showAdvance: boolean;
}) {
  const { estimate } = step;
  const save = useSaveEstimateDraft(job.id);
  const present = usePresentEstimate(job.id);
  const submitReview = useSubmitEstimateReview(job.id);
  const needsReview =
    estimate.reviewStatus === "DRAFT" ||
    estimate.reviewStatus === "ESTIMATE_REJECTED";
  const original = useMemo(
    () => draftFromLines(estimate.lines),
    [estimate.lines],
  );
  const [lines, setLines] = useState<DraftLine[]>(original);
  // The advance is typed in naira; the saved percentage of the customer total gives it back exactly.
  const savedAdvance = suggestedAdvance(
    estimate.totals.customerTotal,
    estimate.upfrontPaymentPercent,
  );
  const [credit, setCredit] = useState(estimate.payWithCredit);
  const [acceptCash, setAcceptCash] = useState(false);
  const [advance, setAdvance] = useState(savedAdvance);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => setLines(original), [original]);
  const editable = !decided;
  const linesDirty = JSON.stringify(lines) !== JSON.stringify(original);
  const totals = linesDirty
    ? draftTotals(lines, estimate.vatRate)
    : estimate.totals;
  const advanceProblem = showAdvance
    ? advanceAmountProblem(advance, totals.customerTotal)
    : null;
  const dirty = credit !== estimate.payWithCredit ||
    linesDirty ||
    (showAdvance &&
      (!!advanceProblem ||
        Number(advanceAmountText(advance)) !== Number(savedAdvance)));
  const invalid =
    lines.some((line) => quantityProblem(line.quantity)) ||
    !!advanceProblem ||
    lines.length === 0;
  const busy = save.isPending || present.isPending || submitReview.isPending;

  async function saveDraft(silent = false) {
    if (invalid) {
      setFailure(
        lines.length === 0
          ? "Add at least one line to the estimate"
          : "Fix the highlighted fields, then save again.",
      );
      return false;
    }
    setFailure(null);
    try {
      await save.mutateAsync({
        estimateId: estimate.id,
        updatedAt: estimate.updatedAt,
        payWithCredit: credit,
        acceptCashBalance: acceptCash,
        upfrontPaymentPercent: Number(
          showAdvance
            ? advancePercent(advance, totals.customerTotal)
            : estimate.upfrontPaymentPercent,
        ),
        lines: draftPayload(lines),
      });
      if (!silent) toast.success(`Estimate saved for job ${step.jobNumber}`);
      return true;
    } catch (error) {
      setFailure(
        apiErrorMessage(
          error,
          "The estimate was not saved. Your changes are still here. Check your connection and save again.",
        ),
      );
      return false;
    }
  }

  // The customer approves the saved estimate, so a changed line or advance is saved first.
  async function recordPhoneApproval() {
    if (busy) return;
    if (dirty && !(await saveDraft(true))) return;
    onPhone();
  }

  async function presentToCustomer() {
    if (busy) return;
    if (needsReview) {
      if (dirty) {
        setFailure("Save the estimate changes before submitting for approval.");
        return;
      }
      try {
        await submitReview.mutateAsync({
          estimateId: estimate.id,
          updatedAt: estimate.updatedAt,
        });
        toast.success("Estimate submitted for branch approval");
      } catch (error) {
        setFailure(
          apiErrorMessage(
            error,
            "The estimate could not be submitted. Try again.",
          ),
        );
      }
      return;
    }
    if (dirty && !(await saveDraft(true))) return;
    present
      .mutateAsync(estimate.id)
      .then(() =>
        toast.success(
          "Estimate ready for the customer. Hand the tablet to the customer.",
        ),
      )
      .catch((error: unknown) =>
        setFailure(
          apiErrorMessage(
            error,
            "The estimate was not presented. Check your connection and try again.",
          ),
        ),
      );
  }

  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <StageCard
          title={estimateTitle(estimate)}
          actions={
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {save.isPending
                ? "Saving"
                : dirty
                  ? "Not saved"
                  : `Last saved: ${formatDateTime(estimate.updatedAt)}`}
            </span>
          }
        >
          <EstimateLinesEditor
            jobCardId={job.id}
            lines={lines}
            editable={editable}
            saving={busy}
            onChange={setLines}
          />
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          {estimate.presentedAt && !decided && (
            <p className="text-sm text-muted-foreground">
              Presented to the customer {formatDateTime(estimate.presentedAt)}.
              Saving a change takes it back to draft.
            </p>
          )}
        </StageCard>
        <div className="grid gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={credit} disabled={!editable || busy} onChange={event => { setCredit(event.target.checked); setAcceptCash(false); }} />
            Pay with credit
          </label>
          {credit && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={acceptCash} disabled={!editable || busy} onChange={event => setAcceptCash(event.target.checked)} />
            Use credit and customer pays the balance
          </label>}
          {credit && estimate.payWithCredit && <p className="text-sm tabular-nums">
            Saved credit {formatMoney(estimate.creditPortion)}, cash to collect {formatMoney(estimate.cashPortion)}
          </p>}
        <EstimateSummary
          totals={totals}
          vatRate={estimate.vatRate}
          amount={advance}
          editable={editable}
          saving={busy}
          promisedAt={job.promisedAt ?? null}
          onAmount={setAdvance}
          showAdvance={showAdvance}
        />
        </div>
      </div>
      <StageActionBar
        {...bar}
        primary={null}
        secondary={[]}
        onSaveDraft={editable && dirty ? () => void saveDraft() : undefined}
        savingDraft={save.isPending}
        status={
          canPrint ? (
            <Button asChild variant="outline">
              <Link
                href={`/job-cards/${job.id}/estimates/${estimate.id}/print`}
              >
                <Printer aria-hidden="true" />
                <span className="hidden sm:inline">Print estimate</span>
              </Link>
            </Button>
          ) : undefined
        }
        extra={
          editable && step.access.canSign && !dirty ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void recordPhoneApproval()}
            >
              <Phone aria-hidden="true" />
              <span className="hidden sm:inline">Record phone approval</span>
              <span className="sm:hidden">Phone approval</span>
            </Button>
          ) : undefined
        }
        next={
          editable
            ? {
                label:
                  estimate.reviewStatus === "ESTIMATE_REJECTED"
                    ? "Resubmit for approval"
                    : needsReview
                      ? "Submit for approval"
                      : "Present to customer",
                onClick: () => void presentToCustomer(),
                pending: busy,
                pendingLabel: save.isPending
                  ? "Saving"
                  : needsReview
                    ? "Submitting"
                    : "Presenting",
              }
            : undefined
        }
      />
    </>
  );
}

function ReleaseBar({
  step,
  bar,
}: {
  step: JobEstimateStep;
  bar: StageBarProps;
}) {
  const notify = useNotifyCashier(step.jobCardId);
  // Offered to the advisor until the advance is paid in full, so a part payment can be followed up.
  const advanceMissing = step.access.canEdit && canAskForAdvance(step.advance);
  const blockedReason =
    bar.primary && !bar.primary.enabled
      ? bar.primary.reasons
          .map((reason) =>
            /billing officer to record the advance/i.test(reason)
              ? advanceMissingReason(step.advance.cashiers)
              : reason,
          )
          .join(" ")
      : undefined;
  return (
    <StageActionBar
      {...bar}
      blockedReason={blockedReason}
      note={
        bar.primary
          ? "The workshop supervisor is notified and tells the technician when to start."
          : undefined
      }
      extra={
        advanceMissing ? (
          <Button
            type="button"
            variant="outline"
            disabled={notify.isPending}
            onClick={() =>
              notify
                .mutateAsync(crypto.randomUUID())
                .then((result) =>
                  toast.success(`Notice sent to ${result.notified.join(", ")}`),
                )
                .catch((error: unknown) =>
                  toast.error(
                    apiErrorMessage(
                      error,
                      "The billing officer was not notified. Check your connection and try again.",
                    ),
                  ),
                )
            }
          >
            {notify.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Bell aria-hidden="true" />
            )}
            Notify billing officer
          </Button>
        ) : undefined
      }
    />
  );
}
