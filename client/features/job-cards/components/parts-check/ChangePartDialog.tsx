"use client";
import { useId, useState } from "react";
import { Loader2, Search } from "lucide-react";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/forms/FormField";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";
import { usePartSearch } from "../../hooks/use-job-parts-check";
import { optionSource, priceText, stockLine } from "../../lib/parts-check.logic";
import type { PartOption, PartsCheckItem, StoreChangeReason } from "../../types/job-parts-check.types";
import { PartSourceBadge } from "@/features/inventory/components/PartNumber";
import { partNumberText } from "@/features/inventory/lib/part-codes";

const REASONS: { value: StoreChangeReason; label: string; help: string }[] = [
  { value: "ALTERNATE", label: "Alternate part", help: "The requested part is not available; this part does the same job." },
  { value: "PART_NUMBER", label: "Correct part number", help: "The technician chose the wrong part number; this is the right one." },
];

/**
 * "Change part": the store puts an alternate or the correct part number in place of the part the
 * technician asked for. Alternates and other sources of the part come first; any active part can be
 * searched. Closes only on Cancel, Close or after the change is saved.
 */
export function ChangePartDialog({
  jobCardId,
  item,
  pending,
  onConfirm,
  onClose,
}: {
  jobCardId: string;
  item: PartsCheckItem;
  pending: boolean;
  onConfirm: (option: PartOption, reason: StoreChangeReason) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"related" | "search">(item.related.length ? "related" : "search");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<PartOption | null>(null);
  const [reason, setReason] = useState<StoreChangeReason | null>(null);
  const [tried, setTried] = useState(false);
  const debounced = useDebouncedValue(query.trim(), 350);
  const search = usePartSearch(jobCardId, debounced, tab === "search" && debounced.length >= 2);
  const searchId = useId();
  const reasonId = useId();

  const options = tab === "related" ? item.related : debounced.length >= 2 ? (search.data?.options ?? []).filter((row) => row.id !== item.sparePartId) : [];
  const partProblem = tried && !chosen ? "Choose the part to use instead" : null;
  const reasonProblem = tried && !reason ? "Say why the part changes" : null;

  const submit = () => {
    setTried(true);
    if (!chosen || !reason || pending) return;
    onConfirm(chosen, reason);
  };

  return (
    <ModalFame
      isOpen
      onClose={() => !pending && onClose()}
      preventAccidentalClose
      size="wide"
      title="Change part"
      description={`In place of ${[item.partNumber && partNumberText(item.partNumber, item.partFlag), item.description].filter(Boolean).join(" ")}, quantity ${Number(item.quantity)}. The workshop supervisor confirms the change.`}
    >
      <div className="grid gap-4">
        <div role="tablist" aria-label="Where to find the part" className="flex flex-wrap gap-2">
          <Button type="button" role="tab" aria-selected={tab === "related"} variant={tab === "related" ? "default" : "outline"} size="sm" onClick={() => setTab("related")}>
            Alternates and other sources ({item.related.length})
          </Button>
          <Button type="button" role="tab" aria-selected={tab === "search"} variant={tab === "search" ? "default" : "outline"} size="sm" onClick={() => setTab("search")}>
            Search all parts
          </Button>
        </div>

        {tab === "search" && (
          <div className="grid gap-1.5">
            <label htmlFor={searchId} className="text-sm font-semibold">
              Part number or name
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                id={searchId}
                className={cn(inputCls, "pl-9")}
                value={query}
                autoFocus
                maxLength={80}
                placeholder="For example 58101 or brake pad"
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <span className="text-xs text-muted-foreground">Type at least 2 characters.</span>
          </div>
        )}

        <fieldset className="grid gap-2" aria-describedby={partProblem ? `${reasonId}-part` : undefined}>
          <legend className="sr-only">Part to use instead</legend>
          {tab === "search" && search.isFetching && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Searching parts
            </p>
          )}
          {tab === "search" && search.isError && (
            <p role="alert" className="text-sm text-destructive">
              The parts could not be searched. Check your connection and try again.
            </p>
          )}
          {!options.length && !(tab === "search" && (search.isFetching || debounced.length < 2)) && (
            <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
              {tab === "related"
                ? "This part has no alternates or other sources in the part master. Search all parts instead."
                : "No active part matches. Try the part number or another word."}
            </p>
          )}
          <ul className="grid max-h-[22rem] gap-2 overflow-y-auto pr-1">
            {options.map((option) => {
              const selected = chosen?.id === option.id;
              return (
                <li key={option.id}>
                  <label
                    className={cn(
                      "flex cursor-pointer flex-wrap items-start gap-3 rounded-lg border p-3 text-sm focus-within:ring-2 focus-within:ring-ring",
                      selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                    )}
                  >
                    <input type="radio" name="replacement" className="mt-1" checked={selected} onChange={() => setChosen(option)} disabled={pending} />
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="block font-medium">
                        <span className="font-mono text-xs">
                          {option.partNumber}
                          <PartSourceBadge flag={option.partFlag} />
                        </span>{" "}
                        {option.name}
                      </span>
                      <span className="block text-xs text-muted-foreground">{optionSource(option)}</span>
                    </span>
                    <span className="grid justify-items-end gap-1 text-right">
                      <span className="tabular-nums">{priceText(option.retailRate)}</span>
                      <StatusBadge
                        status={stockLine(option)}
                        tone={option.available >= Number(item.quantity) ? "emerald" : option.available > 0 ? "amber" : "gray"}
                        className="text-xs normal-case"
                      />
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {partProblem && (
            <p id={`${reasonId}-part`} className="text-sm text-destructive">
              {partProblem}
            </p>
          )}
        </fieldset>

        <fieldset className="grid gap-2" aria-describedby={reasonProblem ? reasonId : undefined}>
          <legend className="text-sm font-semibold">
            Why the part changes<span className="text-red-500" aria-hidden="true"> *</span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {REASONS.map((row) => (
              <label
                key={row.value}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm focus-within:ring-2 focus-within:ring-ring",
                  reason === row.value ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                )}
              >
                <input type="radio" name="reason" className="mt-1" checked={reason === row.value} onChange={() => setReason(row.value)} disabled={pending} />
                <span>
                  <span className="block font-medium">{row.label}</span>
                  <span className="block text-xs text-muted-foreground">{row.help}</span>
                </span>
              </label>
            ))}
          </div>
          {reasonProblem && (
            <p id={reasonId} className="text-sm text-destructive">
              {reasonProblem}
            </p>
          )}
        </fieldset>

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {pending ? "Saving" : "Use this part"}
          </Button>
        </div>
      </div>
    </ModalFame>
  );
}
