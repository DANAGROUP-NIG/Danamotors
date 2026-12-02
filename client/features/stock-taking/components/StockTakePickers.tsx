"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { inputCls } from "@/components/forms/FormField";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { searchStockTakePartsRequest, stockTakeKeys } from "../api/stock-taking.api";
import type { BinSummary, Checker } from "../types/stock-taking.types";

/**
 * Bin from / To with the bins to pick from (typing "1D" lists 1D1, 1D2, ...), still taking any text.
 * `scope` says what each bin's count means: parts with stock at the branch, or parts left to issue in
 * a batch. Picking only From fills To with the same bin, for a one-bin count.
 */
export function BinRangeInputs({
  bins,
  scope,
  from,
  to,
  onFrom,
  onTo,
  placeholders,
  children,
}: {
  bins?: BinSummary[];
  scope: "branch" | "batch";
  from: string;
  to: string;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
  placeholders?: [string, string];
  children: (from: React.ReactNode, to: React.ReactNode) => React.ReactNode;
}) {
  const listId = useId();
  const known = (value: string) => bins?.some((b) => b.bin === value.trim().toUpperCase());
  const input = (value: string, onChange: (v: string) => void, placeholder?: string, onBlur?: () => void) => (
    <input
      className={inputCls}
      maxLength={40}
      list={bins?.length ? listId : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      placeholder={placeholder}
      autoComplete="off"
    />
  );
  return (
    <>
      {children(
        input(from, onFrom, placeholders?.[0], () => {
          if (!to.trim() && known(from)) onTo(from.trim().toUpperCase());
        }),
        input(to, onTo, placeholders?.[1]),
      )}
      {!!bins?.length && (
        <datalist id={listId}>
          {bins.map((b) => (
            <option key={b.bin} value={b.bin}>
              {scope === "branch"
                ? `${b.parts} part(s), ${b.open} with stock`
                : b.open
                  ? `${b.open} of ${b.parts} part(s) left to issue`
                  : `all ${b.parts} part(s) counted or on a sheet`}
            </option>
          ))}
        </datalist>
      )}
    </>
  );
}

/** One part-number box that suggests parts by number or description (Part Master), still taking any text. */
function PartInput({ branchId, value, onChange, placeholder }: { branchId: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const listId = useId();
  const search = useDebouncedValue(value.trim(), 300);
  const { data: parts = [] } = useQuery({
    queryKey: stockTakeKeys.parts(search, branchId),
    queryFn: () => searchStockTakePartsRequest(search, branchId),
    enabled: !!branchId && search.length >= 2,
    staleTime: 60_000,
  });
  return (
    <>
      <input
        className={inputCls}
        maxLength={40}
        list={parts.length ? listId : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
      {!!parts.length && (
        <datalist id={listId}>
          {parts.map((p) => (
            <option key={p.id} value={p.partNumber}>
              {p.name}
            </option>
          ))}
        </datalist>
      )}
    </>
  );
}

/** Part from / To: type a part number or description (two letters or more) and pick the part. */
export function PartRangeInputs({
  branchId,
  from,
  to,
  onFrom,
  onTo,
  placeholders,
  children,
}: {
  branchId: string;
  from: string;
  to: string;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
  placeholders?: [string, string];
  children: (from: React.ReactNode, to: React.ReactNode) => React.ReactNode;
}) {
  return (
    <>
      {children(
        <PartInput branchId={branchId} value={from} onChange={onFrom} placeholder={placeholders?.[0]} />,
        <PartInput branchId={branchId} value={to} onChange={onTo} placeholder={placeholders?.[1]} />,
      )}
    </>
  );
}

/**
 * Checker for a count sheet: store staff (store officers and managers) by default, as legacy checkers
 * were Stores Staff; "Show all staff" adds the rest of the branch (a data entry operator, a supervisor).
 */
export function CheckerSelect({
  checkers = [],
  value,
  onChange,
  placeholder,
}: {
  checkers?: Checker[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
}) {
  const others = checkers.some((c) => c.storeStaff === false);
  const store = checkers.some((c) => c.storeStaff);
  const [showAll, setShowAll] = useState(false);
  const all = showAll || !store;
  // A checker chosen before (a sheet's own checker) is always listed.
  const shown = checkers.filter((c) => all || c.storeStaff !== false || c.id === value);
  return (
    <div className="grid gap-1.5">
      <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {shown.map((c) => (
          <option key={c.id} value={c.id}>
            {c.firstName} {c.lastName}
            {all && c.storeStaff === false && c.role ? ` (${c.role})` : ""}
          </option>
        ))}
      </select>
      {others && store && (
        <label className="flex items-center gap-2 text-xs text-slate-500">
          <input type="checkbox" className="size-3.5" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Show all staff at the branch, not only store staff
        </label>
      )}
    </div>
  );
}
