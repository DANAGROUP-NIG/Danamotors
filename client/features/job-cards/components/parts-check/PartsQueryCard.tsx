"use client";
import { useId, useState } from "react";
import { Check, Clock, Loader2, MessageSquareText, PackageSearch, RefreshCw, Search, Undo2 } from "lucide-react";
import { toast } from "sonner";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/forms/FormField";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { apiErrorMessage } from "@/features/warranty/lib/warranty-format";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { NOT_PROVIDED, formatDateTime, formatMoney, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  useAnswerQuery,
  useApplyOption,
  useAskStore,
  useJobPartsQueries,
  usePartSearch,
  useQuerySuggestions,
  useWithdrawQuery,
} from "../../hooks/use-job-parts-check";
import { optionSource, priceText, queryLineAnswer, queryableLines, savingPerUnitFor, savingText, stockLine } from "../../lib/parts-check.logic";
import type { EstimateLine } from "../../types/job-estimate.types";
import type { PartsQuery, PartsQueryLine, QueryOption } from "../../types/job-parts-check.types";
import { StageCard } from "../workspace/StageCard";
import { PartSourceBadge } from "@/features/inventory/components/PartNumber";

const MAX_OPTIONS = 5;

/**
 * The estimate's link to the store: the advisor asks for cheaper (or other) parts when the customer cannot
 * afford the estimate; the store holds the job until it offers parts; the advisor puts one on the estimate
 * with "Use this part" and presents the estimate again. Shown only before the customer answers.
 */
export function PartsQueryCard({ jobCardId, estimate = null }: { jobCardId: string; estimate?: { id: string; lines: EstimateLine[] } | null }) {
  const query = useJobPartsQueries(jobCardId);
  const [asking, setAsking] = useState(false);
  const withdraw = useWithdrawQuery(jobCardId);
  if (query.isLoading) return null;
  if (query.isError || !query.data)
    return (
      <StageCard title="Parts from the store">
        <p role="alert" className="text-sm">
          The parts queries could not be loaded. Check your connection and try again.
        </p>
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
            {query.isFetching ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            Try again
          </Button>
        </div>
      </StageCard>
    );
  const { access, queries } = query.data;
  const open = queries.find((row) => row.status === "OPEN") ?? null;
  const answered = queries.filter((row) => row.status === "ANSWERED");
  const lines = estimate ? queryableLines(estimate.lines) : [];
  if (!open && !answered.length && !(access.canAsk && lines.length)) return null;

  return (
    <StageCard
      title="Parts from the store"
      description={
        access.canAnswer
          ? "The service advisor asked for other parts for this estimate. Offer parts that do the same job, or say there is no other option."
          : "When the customer cannot afford a part, ask the store for a cheaper part that does the same job. The store answers on this job."
      }
      actions={
        access.canAsk && lines.length > 0 ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setAsking(true)}>
            <PackageSearch aria-hidden="true" />
            Ask store for other parts
          </Button>
        ) : undefined
      }
    >
      {open &&
        (access.canAnswer ? (
          <StoreQueryAnswer jobCardId={jobCardId} query={open} />
        ) : (
          <div className="grid gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="flex items-start gap-2">
              <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Waiting for the store. Asked by {open.askedBy ?? NOT_PROVIDED}, {formatDateTime(open.askedAt)}, about {open.lines.length}{" "}
                {open.lines.length === 1 ? "part" : "parts"}: {open.lines.map((line) => line.description).join(", ")}. Note: {open.note}
              </span>
            </p>
            {access.canApply && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={withdraw.isPending}
                  onClick={() =>
                    withdraw.mutate(open.id, {
                      onSuccess: () => toast.success("Parts query withdrawn. The job is back with you."),
                      onError: (error) => toast.error(apiErrorMessage(error, "The query was not withdrawn. Check your connection and try again.")),
                    })
                  }
                >
                  {withdraw.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}
                  Withdraw query
                </Button>
              </div>
            )}
          </div>
        ))}
      {answered.map((row, index) => (
        <AnsweredQuery key={row.id} jobCardId={jobCardId} query={row} canApply={access.canApply} latest={index === 0} />
      ))}
      {asking && estimate && <AskStoreDialog jobCardId={jobCardId} estimateId={estimate.id} lines={lines} onClose={() => setAsking(false)} />}
    </StageCard>
  );
}

function AskStoreDialog({ jobCardId, estimateId, lines, onClose }: { jobCardId: string; estimateId: string; lines: EstimateLine[]; onClose: () => void }) {
  const ask = useAskStore(jobCardId);
  const [requestId] = useState(() => crypto.randomUUID());
  const [chosen, setChosen] = useState<string[]>(() => (lines.length === 1 ? [lines[0].id] : []));
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const noteId = useId();
  const linesProblem = tried && !chosen.length ? "Choose at least one part to ask the store about" : null;
  const noteProblem = tried && !note.trim() ? "Tell the store what the customer needs, for example a cheaper part" : null;
  const submit = () => {
    setTried(true);
    if (!chosen.length || !note.trim() || ask.isPending) return;
    ask.mutate(
      { estimateId, lineIds: chosen, note: note.trim(), requestId },
      {
        onSuccess: () => {
          toast.success("Parts query sent to the store. You get a notification when they answer.");
          onClose();
        },
        onError: (error) => toast.error(apiErrorMessage(error, "The query was not sent. Check your connection and try again.")),
      },
    );
  };
  return (
    <ModalFame
      isOpen
      onClose={() => !ask.isPending && onClose()}
      preventAccidentalClose
      title="Ask store for other parts"
      description="The store looks for parts that do the same job, for example a cheaper source. The customer answers the estimate after the store replies."
    >
      <div className="grid gap-4">
        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold">
            Parts to ask about<span className="text-red-500" aria-hidden="true"> *</span>
          </legend>
          <ul className="grid gap-2">
            {lines.map((line) => {
              const checked = chosen.includes(line.id);
              return (
                <li key={line.id}>
                  <label
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm focus-within:ring-2 focus-within:ring-ring",
                      checked ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={checked}
                      disabled={ask.isPending}
                      onChange={() => setChosen((current) => (checked ? current.filter((id) => id !== line.id) : [...current, line.id]))}
                    />
                    <span className="min-w-0 flex-1 break-words">{line.description}</span>
                    <span className="text-right tabular-nums">
                      {formatQuantity(line.quantity)} x {formatMoney(line.rate)}
                      <span className="block font-medium">{formatMoney(line.amount)}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {linesProblem && <p className="text-sm text-destructive">{linesProblem}</p>}
        </fieldset>
        <div className="grid gap-1.5">
          <label htmlFor={noteId} className="text-sm font-semibold">
            Note to the store<span className="text-red-500" aria-hidden="true"> *</span>
          </label>
          <textarea
            id={noteId}
            className={cn(inputCls, "h-24 py-2")}
            maxLength={500}
            value={note}
            disabled={ask.isPending}
            aria-invalid={!!noteProblem}
            aria-describedby={noteProblem ? `${noteId}-error` : `${noteId}-help`}
            onChange={(event) => setNote(event.target.value)}
          />
          {noteProblem ? (
            <span id={`${noteId}-error`} className="text-sm text-destructive">
              {noteProblem}
            </span>
          ) : (
            <span id={`${noteId}-help`} className="text-xs text-muted-foreground">
              For example: the customer can pay up to 300,000 naira for the compressor.
            </span>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={ask.isPending}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={ask.isPending}>
            {ask.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {ask.isPending ? "Sending" : "Send to store"}
          </Button>
        </div>
      </div>
    </ModalFame>
  );
}

function OptionSummary({ option }: { option: QueryOption }) {
  const saving = savingText(option);
  return (
    <span className="min-w-0 flex-1 space-y-0.5">
      <span className="block font-medium">
        <span className="font-mono text-xs">
          {option.partNumber}
          <PartSourceBadge flag={option.partFlag} />
        </span>{" "}
        {option.name}
      </span>
      <span className="block text-xs text-muted-foreground">
        {optionSource(option)}. {stockLine(option)}.
      </span>
      {saving && (
        <span className={cn("block text-xs font-medium", Number(option.savingPerUnit) > 0 ? "text-emerald-700" : "text-muted-foreground")}>{saving}</span>
      )}
    </span>
  );
}

function AnsweredQuery({ jobCardId, query, canApply, latest }: { jobCardId: string; query: PartsQuery; canApply: boolean; latest: boolean }) {
  const apply = useApplyOption(jobCardId);
  const [using, setUsing] = useState<string | null>(null);
  return (
    <details open={latest} className="group rounded-lg border border-border">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex items-center gap-2 font-medium">
          <MessageSquareText className="size-4 text-muted-foreground" aria-hidden="true" />
          Store answered, {formatDateTime(query.answeredAt)}
        </span>
        <span className="text-xs text-muted-foreground">
          {query.answeredBy ?? NOT_PROVIDED}. You asked: {query.note}
        </span>
      </summary>
      <div className="grid gap-3 border-t border-border p-3">
        {query.answerNote && <p className="text-sm">Store note: {query.answerNote}</p>}
        {query.lines.map((line) => (
          <div key={line.id} className="grid gap-2">
            <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
              <p className="min-w-0 font-medium">
                {line.description}
                <span className="block text-xs font-normal text-muted-foreground">
                  On the estimate at {formatMoney(line.rate)} each, quantity {formatQuantity(line.quantity)}
                </span>
              </p>
              <StatusBadge status={queryLineAnswer(line)} tone={line.appliedPartId ? "emerald" : line.noOption ? "gray" : "blue"} className="text-xs normal-case" />
            </div>
            {line.storeNote && <p className="text-xs text-muted-foreground">Store note: {line.storeNote}</p>}
            <ul className="grid gap-2">
              {line.options.map((option) => {
                const applied = line.appliedPartId === option.id;
                return (
                  <li key={option.id} className={cn("flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm", applied ? "border-emerald-200 bg-emerald-50/40" : "border-border")}>
                    <OptionSummary option={option} />
                    <span className="tabular-nums">{priceText(option.retailRate)}</span>
                    {applied ? (
                      <StatusBadge status="On the estimate" tone="emerald" className="text-xs normal-case" />
                    ) : (
                      canApply &&
                      !line.appliedPartId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={apply.isPending}
                          onClick={() => {
                            setUsing(option.id);
                            apply.mutate(
                              { lineId: line.id, sparePartId: option.id },
                              {
                                onSuccess: () => toast.success(`${option.name} is on the estimate. Present the estimate to the customer again.`),
                                onError: (error) => toast.error(apiErrorMessage(error, "The estimate was not changed. Check your connection and try again.")),
                                onSettled: () => setUsing(null),
                              },
                            );
                          }}
                        >
                          {apply.isPending && using === option.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
                          Use this part
                        </Button>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

interface LineAnswer {
  options: QueryOption[];
  noOption: boolean;
  note: string;
}

/** The store's answer: for each part asked about, up to 5 parts to offer, or "no other part". */
function StoreQueryAnswer({ jobCardId, query }: { jobCardId: string; query: PartsQuery }) {
  const answer = useAnswerQuery(jobCardId);
  const [requestId] = useState(() => crypto.randomUUID());
  const [answers, setAnswers] = useState<Record<string, LineAnswer>>(() =>
    Object.fromEntries(query.lines.map((line) => [line.id, { options: [], noOption: false, note: "" }])),
  );
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const noteId = useId();
  const missing = query.lines.filter((line) => !answers[line.id].noOption && !answers[line.id].options.length);

  const submit = () => {
    setTried(true);
    if (missing.length || answer.isPending) return;
    answer.mutate(
      {
        requestId,
        note: note.trim() || undefined,
        lines: query.lines.map((line) => ({
          lineId: line.id,
          optionPartIds: answers[line.id].options.map((option) => option.id),
          noOption: answers[line.id].noOption,
          note: answers[line.id].note.trim() || undefined,
        })),
      },
      {
        onSuccess: () => toast.success("Answer sent to the service advisor"),
        onError: (error) => toast.error(apiErrorMessage(error, "The answer was not sent. Check your connection and try again.")),
      },
    );
  };

  return (
    <div className="grid gap-4">
      <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        {query.askedBy ?? "The service advisor"} asked, {formatDateTime(query.askedAt)}: {query.note}
      </p>
      {query.lines.map((line) => (
        <QueryLineAnswer
          key={line.id}
          jobCardId={jobCardId}
          line={line}
          value={answers[line.id]}
          disabled={answer.isPending}
          problem={tried && missing.includes(line) ? "Offer at least one part, or tick No other part" : null}
          onChange={(value) => setAnswers((current) => ({ ...current, [line.id]: value }))}
        />
      ))}
      <div className="grid gap-1.5">
        <label htmlFor={noteId} className="text-sm font-semibold">
          Note to the service advisor
        </label>
        <textarea id={noteId} className={cn(inputCls, "h-20 py-2")} maxLength={500} value={note} disabled={answer.isPending} onChange={(event) => setNote(event.target.value)} />
        <span className="text-xs text-muted-foreground">Optional. For example how long an ordered part takes.</span>
      </div>
      <div className="flex justify-end">
        <Button type="button" onClick={submit} disabled={answer.isPending}>
          {answer.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {answer.isPending ? "Sending" : "Send answer to service advisor"}
        </Button>
      </div>
    </div>
  );
}

function QueryLineAnswer({
  jobCardId,
  line,
  value,
  disabled,
  problem,
  onChange,
}: {
  jobCardId: string;
  line: PartsQueryLine;
  value: LineAnswer;
  disabled: boolean;
  problem: string | null;
  onChange: (value: LineAnswer) => void;
}) {
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState("");
  const debounced = useDebouncedValue(text.trim(), 350);
  const suggestions = useQuerySuggestions(jobCardId, line.id, true);
  const search = usePartSearch(jobCardId, debounced, searching && debounced.length >= 2);
  const id = useId();
  const chosenIds = new Set(value.options.map((option) => option.id));
  const full = value.options.length >= MAX_OPTIONS;
  const toggle = (option: QueryOption) =>
    onChange({
      ...value,
      noOption: false,
      options: chosenIds.has(option.id) ? value.options.filter((row) => row.id !== option.id) : full ? value.options : [...value.options, option],
    });
  const searchOptions: QueryOption[] = (search.data?.options ?? [])
    .filter((option) => option.id !== line.sparePartId)
    .map((option) => ({ ...option, savingPerUnit: savingPerUnitFor(line.rate, option.retailRate) }));
  const list = [...(suggestions.data?.options ?? []), ...(searching ? searchOptions : [])].filter(
    (option, index, all) => all.findIndex((other) => other.id === option.id) === index,
  );

  return (
    <fieldset className={cn("grid gap-3 rounded-lg border p-3", problem ? "border-red-300" : "border-border")} aria-describedby={problem ? `${id}-error` : undefined}>
      <legend className="px-1 text-sm font-semibold">
        <span className="font-mono text-xs">
          {line.partNumber ?? NOT_PROVIDED}
          <PartSourceBadge flag={line.partFlag} />
        </span>{" "}
        {line.description}
      </legend>
      <p className="text-xs text-muted-foreground">
        On the estimate at {formatMoney(line.rate)} each, quantity {formatQuantity(line.quantity)}. {stockLine({ available: line.available, rack: null })}.
      </p>
      {suggestions.isLoading && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Finding alternates and other sources
        </p>
      )}
      {suggestions.isError && <p role="alert" className="text-sm text-destructive">The suggestions could not be loaded. Search all parts instead.</p>}
      {!suggestions.isLoading && !list.length && !searching && (
        <p className="text-sm text-muted-foreground">This part has no alternates or other sources in the part master. Search all parts, or tick No other part.</p>
      )}
      <ul className="grid gap-2">
        {list.map((option) => {
          const checked = chosenIds.has(option.id);
          return (
            <li key={option.id}>
              <label
                className={cn(
                  "flex cursor-pointer flex-wrap items-center gap-3 rounded-lg border p-3 text-sm focus-within:ring-2 focus-within:ring-ring",
                  checked ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                )}
              >
                <input type="checkbox" checked={checked} disabled={disabled || (!checked && full)} onChange={() => toggle(option)} />
                <OptionSummary option={option} />
                <span className="tabular-nums">{priceText(option.retailRate)}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {searching ? (
        <div className="relative">
          <label htmlFor={`${id}-search`} className="sr-only">
            Search all parts by number or name
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            id={`${id}-search`}
            className={cn(inputCls, "pl-9")}
            value={text}
            maxLength={80}
            autoFocus
            disabled={disabled}
            placeholder="Part number or name, at least 2 characters"
            onChange={(event) => setText(event.target.value)}
          />
        </div>
      ) : (
        <div>
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => setSearching(true)}>
            <Search aria-hidden="true" />
            Search all parts
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={value.noOption} disabled={disabled} onChange={() => onChange({ ...value, noOption: !value.noOption, options: [] })} />
          No other part
        </label>
        {full && <span className="text-xs text-muted-foreground">Up to {MAX_OPTIONS} parts can be offered.</span>}
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-note`} className="text-sm font-medium">
          Note on this part
        </label>
        <input id={`${id}-note`} className={inputCls} maxLength={500} value={value.note} disabled={disabled} onChange={(event) => onChange({ ...value, note: event.target.value })} />
      </div>
      {problem && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
