"use client";
import { JobPartsIssuePanel } from "../parts-issue/JobPartsIssuePanel";
import { jobDocumentPrintItems } from "../../lib/job-documents.logic";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { apiErrorMessage } from "@/features/warranty/lib/warranty-format";
import { NOT_PROVIDED } from "@/lib/format";
import { useJobCard } from "../../hooks/use-job-card";
import { useJobOpeningConsent } from "../../hooks/use-job-opening-consent";
import { useJobStageAction, useJobWorkspace } from "../../hooks/use-job-workspace";
import { useNow } from "../../hooks/use-now";
import {
  actionToast,
  alertViews,
  loadProblem,
  stepperView,
  stepProgress,
  summaryItems,
  waitingMessage,
  type JobFileTab,
} from "../../lib/job-frame.logic";
import { gatePassPrintHref, jobCardPrintHref } from "../../lib/job-print.logic";
import { SUB_STEP_LABELS, phoneStepLabel, splitActions, type JobStep } from "../../lib/job-stage.logic";
import type { JobCard } from "../../types/job-card.types";
import type { StageAction } from "../../types/job-workspace.types";
import { AlertStrip } from "./AlertStrip";
import { CancelJobDialog } from "./CancelJobDialog";
import { JobFileDrawer } from "./JobFileDrawer";
import { JobHeader, type PrintItem } from "./JobHeader";
import { CancelledPanel, JobFrameSkeleton, JobLoadProblem } from "./JobPageStates";
import { JobStepper } from "./JobStepper";
import { StageActionBar } from "./StageActionBar";
import { StageContent } from "./StageContent";
import { StageSummaryList } from "./StageSummaryList";
import { WarrantyEvidence } from "../warranty/WarrantyStep";
import { PartsCheckSummary } from "../parts-check/PartsCheckStep";
import { EstimateEvidence } from "../estimate/EstimateStep";
import { WaitingBanner } from "./WaitingBanner";

/** The staged job card: one job, one step, one owner. */
export function JobWorkspace({ id }: { id: string }) {
  const job = useJobCard(id);
  const workspace = useJobWorkspace(id);
  const problem = job.error ?? workspace.error;

  // A failed background refresh keeps showing the job; only a failed first load shows the problem.
  if (problem && (!job.data || !workspace.data))
    return (
      <JobLoadProblem
        kind={loadProblem(problem)}
        jobNumber={job.data?.jobNumber}
        retrying={job.isFetching || workspace.isFetching}
        onRetry={() => {
          void job.refetch();
          void workspace.refetch();
        }}
      />
    );
  if (!job.data || !workspace.data) return <JobFrameSkeleton />;
  return <JobFrame job={job.data} />;
}

function JobFrame({ job }: { job: JobCard }) {
  const { data: workspace } = useJobWorkspace(job.id);
  const stageAction = useJobStageAction(job.id);
  const { hasPermission } = useAuth();
  const consent = useJobOpeningConsent(job.id, hasPermission("jobcard:read"));
  const now = useNow();
  const [drawer, setDrawer] = useState<{ open: boolean; tab: JobFileTab }>({ open: false, tab: "customer" });
  const [openStage, setOpenStage] = useState<JobStep | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const openTab = useCallback((tab: JobFileTab) => setDrawer({ open: true, tab }), []);
  const closeDrawer = useCallback(() => setDrawer((current) => ({ ...current, open: false })), []);

  if (!workspace) return null;

  const pending = stageAction.isPending ? (stageAction.variables?.action ?? null) : null;
  const run = (action: StageAction, note?: string, onDone?: () => void) => {
    if (stageAction.isPending) return;
    setCancelError(null);
    stageAction.mutate(
      { action, note, requestId: crypto.randomUUID() },
      {
        onSuccess: (next) => {
          toast.success(actionToast(action, next));
          if (action === "CANCEL") setCancelling(false);
          onDone?.();
        },
        onError: (error) => {
          const message = apiErrorMessage(error, "Could not update the job. Reload the page and try again.");
          if (action === "CANCEL") setCancelError(message);
          else toast.error(message);
        },
      },
    );
  };

  const { primary, secondary, danger } = splitActions(workspace);
  const bar = {
    primary,
    secondary,
    danger,
    pending,
    onAction: (action: StageAction) => run(action),
    onNoteAction: (action: StageAction, note: string, onDone: () => void) => run(action, note, onDone),
    onDangerAction: (action: StageAction) => {
      if (action === "CANCEL") {
        setCancelError(null);
        setCancelling(true);
      }
    },
  };
  // Check-in and Diagnosis show the bar themselves: check-in with its part buttons, diagnosis with the
  // allocation's "Assign and send to" button and the reviewer's note dialog.
  const ownBar = ["CHECK_IN", "DIAGNOSIS", "PARTS_CHECK", "WARRANTY", "ESTIMATE", "REPAIR", "QUALITY_CHECK", "BILLING", "DELIVERY"].includes(workspace.stage) && workspace.jobType !== "PDI";
  const steps = stepperView(workspace);
  const cancelled = workspace.stage === "CANCELLED";
  const waiting = waitingMessage(workspace, { isStore: hasPermission("partissuance:create") });
  const alerts = alertViews(workspace.alerts, {
    canAssign: hasPermission("assignment:create") && ["DIAGNOSIS", "REPAIR"].includes(workspace.stage),
    canSeeParts: workspace.stage === "REPAIR",
  });
  const plate = job.vehicle?.registrationNumber || job.vehicle?.vin || NOT_PROVIDED;

  const latestEstimate = job.estimates?.[0];
  const signature = consent.data?.signature;
  const printItems: PrintItem[] = [
    // The printed job card is the paper form of a service job; PDI keeps its own documents.
    ...(workspace.jobType !== "PDI" && hasPermission("estimate:print") ? [{ label: "Print job card", href: jobCardPrintHref(job.id) }] : []),
    ...(job.gatePassNumber ? [{ label: "Print gate pass", href: gatePassPrintHref(job.id) }] : []),
    ...(latestEstimate && hasPermission("estimate:print")
      ? [{ label: "Print estimate", href: `/job-cards/${job.id}/estimates/${latestEstimate.id}/print` }]
      : []),
    ...(signature && consent.data?.state !== "invalid" && hasPermission("estimate:print")
      ? [{ label: "Print signed job-opening approval", href: `/job-cards/${job.id}/opening-consent/${signature.id}/print` }]
      : []),
    ...(hasPermission("jobcard:picking-list:print") ? [{ label: "Print picking list", href: `/service-transactions/job-picking/${job.id}/print` }] : []),
    ...jobDocumentPrintItems(job, { invoices: hasPermission("invoice:read"), receipts: hasPermission("receipt:read") }),
  ];

  const openSummary = (stage: JobStep) => {
    setOpenStage(stage);
    window.requestAnimationFrame(() => {
      const target = document.getElementById(`summary-${stage}`);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      target?.querySelector("button")?.focus({ preventScroll: true });
    });
  };

  const subStep = workspace.subStep ? SUB_STEP_LABELS[workspace.subStep] : null;
  const currentTitle = cancelled ? "Cancelled job" : workspace.stage === "CLOSED" ? "Closed job" : phoneStepLabel(workspace.stage);

  return (
    <div className="px-4 lg:px-5">
      <JobHeader job={job} workspace={workspace} now={now} printItems={printItems} onOpenJobFile={() => openTab(drawer.tab)} />
      <div className="space-y-4 pt-4">
        <JobStepper
          steps={steps}
          phoneLabel={phoneStepLabel(workspace.stage)}
          progress={stepProgress(workspace)}
          cancelled={cancelled}
          onOpenSummary={openSummary}
        />
        <AlertStrip alerts={alerts} onOpenTab={openTab} />
        {cancelled && <CancelledPanel cancellation={workspace.cancellation} onViewActivity={() => openTab("activity")} />}
        {waiting && <WaitingBanner message={waiting} />}
        {!cancelled && workspace.jobType !== "PDI" && <JobPartsIssuePanel jobCardId={job.id} branchId={job.branchId} />}
        <StageSummaryList
          items={summaryItems(workspace, job)}
          openStage={openStage}
          onToggle={(stage) => setOpenStage((current) => (current === stage ? null : stage))}
          extra={(stage) =>
            workspace.jobType === "PDI" ? null : stage === "PARTS_CHECK" ? (
              <PartsCheckSummary jobCardId={job.id} />
            ) : stage === "WARRANTY" ? (
              <WarrantyEvidence jobCardId={job.id} />
            ) : stage === "ESTIMATE" ? (
              <EstimateEvidence jobCardId={job.id} />
            ) : null
          }
        />
        {!cancelled && (
          // "contents": the steps that draw their own sticky bar then stick within the whole job page, not
          // just this section, so on a phone the bar is fully visible before scrolling.
          <section aria-labelledby="current-step-title" className="contents">
            <div>
              <h2 id="current-step-title" className="text-base font-semibold">
                {currentTitle}
              </h2>
              {subStep && <p className="text-sm text-muted-foreground">{subStep}</p>}
            </div>
            <StageContent job={job} workspace={workspace} bar={bar} onOpenTab={openTab} />
          </section>
        )}
      </div>
      {!ownBar && <StageActionBar {...bar} />}
      <div className="pb-4" />
      <JobFileDrawer
        open={drawer.open}
        tab={drawer.tab}
        onTabChange={(tab) => setDrawer({ open: true, tab })}
        onClose={closeDrawer}
        job={job}
        workspace={workspace}
      />
      <CancelJobDialog
        key={cancelling ? "open" : "closed"}
        open={cancelling}
        jobNumber={job.jobNumber}
        plate={plate}
        pending={pending === "CANCEL"}
        error={cancelError}
        onConfirm={(reason) => run("CANCEL", reason)}
        onClose={() => setCancelling(false)}
      />
    </div>
  );
}
