"use client";
import { useId, useState } from "react";
import { ArrowLeftRight, CheckCheck, Info, Loader2, PackageSearch, RefreshCw, RotateCcw, Save, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/forms/FormField";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { apiErrorMessage } from "@/features/warranty/lib/warranty-format";
import { NOT_PROVIDED, formatDateTime, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAnswerPart, useJobPartsCheck } from "../../hooks/use-job-parts-check";
import {
  STOCK_ANSWERS,
  STOCK_ANSWER_BADGE,
  answerDraft,
  answerProblems,
  answeredLine,
  changeText,
  priceText,
  stockAnswerBadge,
  stockAnswerText,
  type AnswerDraft,
} from "../../lib/parts-check.logic";
import type { JobCard } from "../../types/job-card.types";
import type { JobPartsCheck, PartAnswerPayload, PartOption, PartsCheckItem, StoreChangeReason } from "../../types/job-parts-check.types";
import type { StageAction } from "../../types/job-workspace.types";
import type { StageBarProps } from "../check-in/CheckInStep";
import { ReturnDialog } from "../diagnosis/DiagnosisParts";
import { StageActionBar } from "../workspace/StageActionBar";
import { StageCard } from "../workspace/StageCard";
import { ChangePartDialog } from "./ChangePartDialog";
import { NoteActionDialog } from "./NoteActionDialog";
import { PartSourceBadge } from "@/features/inventory/components/PartNumber";
import { partNumberText } from "@/features/inventory/lib/part-codes";

function LoadProblem({ onRetry, fetching }: { onRetry: () => void; fetching: boolean }) {
  return (
    <StageCard title="Parts check">
      <p role="alert" className="text-sm">
        The parts check could not be loaded. Check your connection and try again.
      </p>
      <div>
        <Button type="button" variant="outline" disabled={fetching} onClick={onRetry}>
          {fetching ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
          Try again
        </Button>
      </div>
    </StageCard>
  );
}

/** A finished parts check, read only: for the step summary and for staff who do not work it. */
export function PartsCheckSummary({ jobCardId }: { jobCardId: string }) {
  const query = useJobPartsCheck(jobCardId);
  if (query.isLoading) return <LoadingSkeleton label="Loading the parts check" />;
  if (query.isError || !query.data) return <LoadProblem onRetry={() => void query.refetch()} fetching={query.isFetching} />;
  return <PartsCheckLayout check={query.data} editable={false} />;
}

/**
 * The parts check step: the store answers every part the technician asked for (stock, order date or not
 * available, an alternate or the correct part number), then the workshop supervisor confirms the answers
 * and sends the job to the warranty officer or the service advisor.
 */
export function PartsCheckStep({ job, bar }: { job: JobCard; bar: StageBarProps }) {
  const query = useJobPartsCheck(job.id);
  const [returning, setReturning] = useState<"STORE" | "TECHNICIAN" | null>(null);
  const [sending, setSending] = useState(false);
  if (query.isLoading)
    return (
      <>
        <LoadingSkeleton label="Loading the parts check" />
        <StageActionBar {...bar} primary={null} secondary={[]} />
      </>
    );
  if (query.isError || !query.data)
    return (
      <>
        <LoadProblem onRetry={() => void query.refetch()} fetching={query.isFetching} />
        <StageActionBar {...bar} />
      </>
    );
  const check = query.data;
  const technician = job.technician ? `${job.technician.firstName} ${job.technician.lastName}` : null;

  const onAction = (action: StageAction) => {
    if (action === "RETURN_TO_STORE") return setReturning("STORE");
    if (action === "RETURN_TO_TECHNICIAN") return setReturning("TECHNICIAN");
    if (action === "STORE_TO_SUPERVISOR") return setSending(true);
    bar.onAction(action);
  };

  return (
    <>
      <PartsCheckLayout check={check} editable={check.access.canAnswer} />
      <StageActionBar
        {...bar}
        onAction={onAction}
        note={
          check.access.canAnswer
            ? "The workshop supervisor confirms your answers next."
            : check.access.canReview
              ? "Confirm only when the store's answers will do the job. Otherwise return the check to the store or the technician."
              : undefined
        }
      />
      {sending && (
        <NoteActionDialog
          title="Send to workshop supervisor"
          description={check.summary ?? "Your answers go to the workshop supervisor, who confirms them."}
          label="Note to the workshop supervisor"
          help="Optional. For example when the ordered part arrives, or why you chose an alternate."
          confirmLabel="Send to workshop supervisor"
          pendingLabel="Sending"
          required={false}
          pending={bar.pending === "STORE_TO_SUPERVISOR"}
          onClose={() => setSending(false)}
          onConfirm={(note) => bar.onNoteAction("STORE_TO_SUPERVISOR", note, () => setSending(false))}
        />
      )}
      {returning === "STORE" && (
        <NoteActionDialog
          title="Return to store"
          description="The store gets a notification and sees your note at the top of the parts check."
          label="Note to the store"
          help="Say what to check again, for example that the alternate part does not fit this model."
          confirmLabel="Return to store"
          pendingLabel="Returning"
          required
          requiredMessage="Write a note for the store saying what to check again"
          pending={bar.pending === "RETURN_TO_STORE"}
          onClose={() => setReturning(null)}
          onConfirm={(note) => bar.onNoteAction("RETURN_TO_STORE", note, () => setReturning(null))}
        />
      )}
      <ReturnDialog
        key={returning === "TECHNICIAN" ? "open" : "closed"}
        open={returning === "TECHNICIAN"}
        technician={technician}
        pending={bar.pending === "RETURN_TO_TECHNICIAN"}
        onClose={() => setReturning(null)}
        onConfirm={(note) => bar.onNoteAction("RETURN_TO_TECHNICIAN", note, () => setReturning(null))}
      />
    </>
  );
}

function PartsCheckLayout({ check, editable }: { check: JobPartsCheck; editable: boolean }) {
  const answer = useAnswerPart(check.jobCardId);
  const [bulk, setBulk] = useState(false);
  const inStock = check.items.filter((item) => !item.answer && item.suggested === "IN_STOCK");

  const markInStock = async () => {
    setBulk(true);
    let saved = 0;
    for (const item of inStock) {
      try {
        await answer.mutateAsync({ itemId: item.id, body: { answer: "IN_STOCK" } });
        saved += 1;
      } catch (error) {
        toast.error(`${item.description}: not saved. ${apiErrorMessage(error, "Check your connection and try again.")}`);
        break;
      }
    }
    setBulk(false);
    if (saved) toast.success(`${saved} ${saved === 1 ? "part" : "parts"} marked in stock`);
  };

  const description =
    check.subStep === "STORE_CHECK"
      ? "Check each part the technician asked for against the shelf. Mark it in stock, partly in store, to order or not available. Put an alternate or the correct part number in its place when needed."
      : check.subStep === "PARTS_REVIEW"
        ? "The store has answered every part. Check any changed part will do the job before you confirm."
        : "What the store found for each part the technician asked for.";

  return (
    <div className="grid min-w-0 gap-4">
      <StageCard
        title="Parts check"
        description={description}
        actions={
          editable && inStock.length > 0 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void markInStock()} disabled={bulk || answer.isPending}>
              {bulk ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CheckCheck aria-hidden="true" />}
              Mark {inStock.length} in-stock {inStock.length === 1 ? "part" : "parts"} as in stock
            </Button>
          ) : undefined
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge status={answeredLine(check.items)} tone={check.problems.length ? "amber" : "emerald"} className="normal-case" />
          {check.summary && <span className="text-muted-foreground">{check.summary}</span>}
        </div>
        {check.check?.returnedNote && !check.check.answeredAt && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="note">
            <RotateCcw className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Returned by {check.check.returnedBy ?? "the workshop supervisor"}, {formatDateTime(check.check.returnedAt)}. Note: {check.check.returnedNote}
            </span>
          </p>
        )}
        {check.check?.answeredAt && (
          <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm" role="note">
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>
              Answered by {check.check.answeredBy ?? "the store"}, {formatDateTime(check.check.answeredAt)}.
              {check.check.storeNote ? ` Note: ${check.check.storeNote}` : ""}
            </span>
          </p>
        )}
      </StageCard>

      {check.items.length === 0 ? (
        <StageCard title="No parts">
          <p className="text-sm text-muted-foreground">The diagnosis asks for no parts, so the store has nothing to check on this job.</p>
        </StageCard>
      ) : (
        <ol className="grid gap-3" aria-label="Parts to check">
          {check.items.map((item, index) => (
            <li key={`${item.id}:${item.sparePartId}:${item.answer?.at ?? ""}`}>
              <PartRow jobCardId={check.jobCardId} item={item} number={index + 1} today={check.today} editable={editable} disabled={bulk} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function PartRow({
  jobCardId,
  item,
  number,
  today,
  editable,
  disabled,
}: {
  jobCardId: string;
  item: PartsCheckItem;
  number: number;
  today: string;
  editable: boolean;
  disabled: boolean;
}) {
  const save = useAnswerPart(jobCardId);
  const [draft, setDraft] = useState<AnswerDraft>(() => answerDraft(item));
  const [tried, setTried] = useState(false);
  const [changing, setChanging] = useState(false);
  const id = useId();
  const problems = tried ? answerProblems(draft, today) : {};
  const badge = stockAnswerBadge(item.answer?.stockAnswer);
  const change = changeText(item);
  const dirty = JSON.stringify(draft) !== JSON.stringify(answerDraft(item)) || !item.answer;

  const send = (body: PartAnswerPayload, success: string, after?: () => void) =>
    save.mutate(
      { itemId: item.id, body },
      {
        onSuccess: () => {
          toast.success(success);
          after?.();
        },
        onError: (error) => toast.error(`${item.description}: not saved. ${apiErrorMessage(error, "Check your connection and try again.")}`),
      },
    );

  const payload = (): PartAnswerPayload => ({
    answer: draft.answer,
    expectedOn: draft.answer === "ORDER_REQUIRED" && draft.expectedOn ? draft.expectedOn : null,
    note: draft.note.trim() || undefined,
    quantity: Number(draft.quantity),
  });

  const onSave = () => {
    setTried(true);
    if (Object.keys(answerProblems(draft, today)).length) return;
    send(payload(), `${item.description}: ${STOCK_ANSWER_BADGE[draft.answer].label.toLowerCase()}`);
  };

  const onChange = (option: PartOption, reason: StoreChangeReason) => {
    const quantity = Number(draft.quantity) || Number(item.quantity);
    const answer = option.available >= quantity ? "IN_STOCK" : option.available > 0 ? "PARTLY_IN_STOCK" : "ORDER_REQUIRED";
    send(
      { answer, quantity, note: draft.note.trim() || undefined, replacement: { sparePartId: option.id, reason } },
      `${item.description} changed to ${partNumberText(option.partNumber, option.partFlag)}. Check the stock answer.`,
      () => setChanging(false),
    );
  };

  const busy = save.isPending || disabled;
  const unit = item.uom ? ` ${item.uom.toLowerCase()}` : "";
  return (
    <article
      aria-labelledby={`${id}-title`}
      className={cn("min-w-0 rounded-xl border bg-card p-4 sm:p-5", item.answer ? "border-border" : "border-amber-200")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 id={`${id}-title`} className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
            <span className="text-muted-foreground tabular-nums">{number}.</span>
            <span className="font-mono text-sm">
              {item.partNumber ?? NOT_PROVIDED}
              <PartSourceBadge flag={item.partFlag} />
            </span>
            <span className="break-words">{item.description}</span>
          </h3>
          <p className="text-sm text-muted-foreground">
            Quantity {formatQuantity(item.quantity)}
            {unit}. {item.request ? `For: ${item.request}.` : item.finding ? `Finding: ${item.finding}.` : ""}
          </p>
        </div>
        <StatusBadge
          status={item.answer ? stockAnswerText(item.answer.stockAnswer, item.answer.expectedOn) : badge.label}
          tone={badge.tone}
          className="normal-case"
        />
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-5">
        <div>
          <dt className="text-muted-foreground">On hand</dt>
          <dd className="font-medium tabular-nums">{formatQuantity(item.stock.onHand)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Reserved</dt>
          <dd className="font-medium tabular-nums">{formatQuantity(item.stock.reserved)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Available</dt>
          <dd className={cn("font-semibold tabular-nums", item.stock.available < Number(item.quantity) && "text-red-700")}>{formatQuantity(item.stock.available)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Rack</dt>
          <dd className="font-medium">{item.stock.rack ?? NOT_PROVIDED}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Price each</dt>
          <dd className="font-medium tabular-nums">{priceText(item.retailRate)}</dd>
        </div>
      </dl>

      {change && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-purple-200 bg-purple-50 p-3 text-sm text-purple-900">
          <ArrowLeftRight className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{change}</span>
        </p>
      )}

      {editable ? (
        <div className="mt-4 grid gap-4">
          <fieldset className="grid gap-2">
            <legend className="text-sm font-semibold">
              What the store has<span className="text-red-500" aria-hidden="true"> *</span>
            </legend>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {STOCK_ANSWERS.map((value) => (
                <label
                  key={value}
                  className={cn(
                    "flex min-h-12 cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm focus-within:ring-2 focus-within:ring-ring",
                    draft.answer === value ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-answer`}
                    className="mt-0.5"
                    checked={draft.answer === value}
                    disabled={busy}
                    onChange={() => setDraft((current) => ({ ...current, answer: value }))}
                  />
                  <span>
                    <span className="block font-medium">{STOCK_ANSWER_BADGE[value].label}</span>
                    <span className="block text-xs text-muted-foreground">{STOCK_ANSWER_BADGE[value].help}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-[10rem_12rem_minmax(0,1fr)]">
            <div className="grid content-start gap-1.5">
              <label htmlFor={`${id}-qty`} className="text-sm font-semibold">
                Quantity<span className="text-red-500" aria-hidden="true"> *</span>
              </label>
              <input
                id={`${id}-qty`}
                className={cn(inputCls, "text-right tabular-nums")}
                inputMode="decimal"
                value={draft.quantity}
                disabled={busy}
                aria-invalid={!!problems.quantity}
                aria-describedby={problems.quantity ? `${id}-qty-error` : `${id}-qty-help`}
                onChange={(event) => setDraft((current) => ({ ...current, quantity: event.target.value }))}
              />
              {problems.quantity ? (
                <span id={`${id}-qty-error`} className="text-sm text-destructive">
                  {problems.quantity}
                </span>
              ) : (
                <span id={`${id}-qty-help`} className="text-xs text-muted-foreground">
                  Change it for a pack size, for example.
                </span>
              )}
            </div>
            {draft.answer === "ORDER_REQUIRED" && (
              <div className="grid content-start gap-1.5">
                <label htmlFor={`${id}-date`} className="text-sm font-semibold">
                  Expected arrival
                </label>
                <input
                  id={`${id}-date`}
                  type="date"
                  className={inputCls}
                  min={today}
                  value={draft.expectedOn}
                  disabled={busy}
                  aria-invalid={!!problems.expectedOn}
                  aria-describedby={problems.expectedOn ? `${id}-date-error` : `${id}-date-help`}
                  onChange={(event) => setDraft((current) => ({ ...current, expectedOn: event.target.value }))}
                />
                {problems.expectedOn ? (
                  <span id={`${id}-date-error`} className="text-sm text-destructive">
                    {problems.expectedOn}
                  </span>
                ) : (
                  <span id={`${id}-date-help`} className="text-xs text-muted-foreground">
                    Leave empty if not known yet.
                  </span>
                )}
              </div>
            )}
            <div className={cn("grid content-start gap-1.5", draft.answer !== "ORDER_REQUIRED" && "sm:col-span-2")}>
              <label htmlFor={`${id}-note`} className="text-sm font-semibold">
                Note
                {draft.answer === "NOT_AVAILABLE" && <span className="text-red-500" aria-hidden="true"> *</span>}
              </label>
              <textarea
                id={`${id}-note`}
                className={cn(inputCls, "h-20 py-2")}
                maxLength={500}
                value={draft.note}
                disabled={busy}
                aria-invalid={!!problems.note}
                aria-describedby={problems.note ? `${id}-note-error` : undefined}
                onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))}
              />
              {problems.note && (
                <span id={`${id}-note-error`} className="text-sm text-destructive">
                  {problems.note}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setChanging(true)}>
                <PackageSearch aria-hidden="true" />
                Change part
              </Button>
              {item.change && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => send({ answer: draft.answer, restoreRequested: true }, `${item.description}: back to the part the technician asked for`)}
                >
                  <Undo2 aria-hidden="true" />
                  Use the requested part
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {item.answer && !dirty && (
                <span className="text-xs text-muted-foreground">
                  Saved by {item.answer.by ?? "the store"}, {formatDateTime(item.answer.at)}
                </span>
              )}
              <Button type="button" size="sm" disabled={busy || !dirty} onClick={onSave}>
                {save.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
                {save.isPending ? "Saving" : "Save answer"}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        item.answer && (
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">Store answer</dt>
              <dd>{stockAnswerText(item.answer.stockAnswer, item.answer.expectedOn)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Checked by</dt>
              <dd>
                {item.answer.by ?? NOT_PROVIDED}, {formatDateTime(item.answer.at)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">Note</dt>
              <dd className="break-words">{item.answer.note || NOT_PROVIDED}</dd>
            </div>
          </dl>
        )
      )}

      {changing && (
        <ChangePartDialog jobCardId={jobCardId} item={item} pending={save.isPending} onClose={() => setChanging(false)} onConfirm={onChange} />
      )}
    </article>
  );
}
