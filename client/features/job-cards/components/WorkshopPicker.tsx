"use client";
import { formatDateTime, formatMoney } from "@/lib/format";
import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Loader2, Search, X } from "lucide-react";
import { apiGet } from "@/lib/api/apiClient";
import { inputCls } from "@/components/forms/FormField";
import type { ReactNode } from "react";

export type PickerRecord = {
  id: string;
  code?: string | null;
  description?: string;
  firstName?: string;
  lastName?: string;
  /** Staff lists: the person's role, for example "ServiceManager". */
  roleName?: string | null;
  companyName?: string | null;
  phoneNumber?: string;
  registrationNumber?: string | null;
  vin?: string;
  jobNumber?: string;
  receiptNumber?: string;
  requisitionNumber?: string;
  slipNumber?: string;
  partNumber?: string;
  scheduledAt?: string;
  customerId?: string | null;
  customer?: {
    id: string;
    firstName?: string;
    lastName?: string;
  } | null;
  vehicleId?: string;
  vehicle?: {
    registrationNumber?: string | null;
    vin?: string;
  } | null;
  branch?: {
    name: string;
  };
  name?: string;
  make?: string | null;
  model?: string | null;
  category?: string | null;
  durationMins?: number | null;
  price?: number;
  serviceId?: string | null;
  serviceTypeId?: string | null;
  mileage?: number | null;
  acFitted?: boolean | null;
  requests?: { complaintCodeId?: string | null; defectCode?: string | null; description: string; estimatedParts: number | string; estimatedOil: number | string; estimatedLabour: number | string }[];
  parentId?: string | null;
  /** Workshop MODEL: its Kia catalogue model (one vehicle master). */
  catalogModelId?: string | null;
  currency?: string;
  lines?: { type: string; description: string; amount: number }[];
  jobCard?: {
    jobNumber: string;
    customer?: { id: string };
    vehicle?: { id: string };
    branch?: { name: string };
  };
};

export function recordLabel(row: PickerRecord) {
  if (row.scheduledAt)
    return `${formatDateTime(row.scheduledAt)}, ${row.vehicle?.registrationNumber || row.vehicle?.vin || "Booking"}`;

  return (
    row.registrationNumber ||
    row.vin ||
    row.jobNumber ||
    row.receiptNumber ||
    row.requisitionNumber ||
    row.slipNumber ||
    row.partNumber ||
    row.companyName ||
    [row.firstName, row.lastName].filter(Boolean).join(" ") ||
    [row.code, row.description].filter(Boolean).join(" | ") ||
    row.name ||
    row.id
  );
}

/** Customer pickers lead with the customer code, then the name; search still matches names. */
export function customerLabel(row: PickerRecord) {
  return [row.code, row.companyName || [row.firstName, row.lastName].filter(Boolean).join(" ") || row.name].filter(Boolean).join(", ") || row.id;
}

export function customerOption(row: PickerRecord) {
  return <span className="min-w-0">
    <span className="block break-words font-medium">{customerLabel(row)}</span>
    {row.phoneNumber && <span className="block text-sm text-muted-foreground">{row.phoneNumber}</span>}
  </span>;
}

function recordHint(row: PickerRecord) {
  if (row.vin && row.registrationNumber) return row.vin;

  if (row.price != null || row.durationMins != null) {
    return [
      row.description,
      row.category,
      row.durationMins != null ? `${row.durationMins} min` : null,
      row.price != null ? formatMoney(row.price) : null,
    ]
      .filter(Boolean)
      .join(" | ");
  }

  return [row.code, row.phoneNumber].filter(Boolean).join(" | ");
}

export function WorkshopPicker({
  label,
  hideLabel = false,
  endpoint,
  collection,
  value,
  onChange,
  onSelect,
  disabled,
  required = false,
  selectedRecord,
  error,
  onBlur,
  onCustom,
  localOptions,
  optionsLoading = false,
  optionsError = false,
  onRetry,
  emptyMessage = "No matching records. Try another search.",
  renderOption,
  formatLabel = recordLabel,
  requestLimit = 50,
  loadOnValue = true,
  staleTime = 30_000,
  getOptionId = row => row.id,
  placeholder,
}: {
  label: string;
  hideLabel?: boolean;
  endpoint: string;
  collection: string;
  value?: string;
  onChange: (id: string) => void;
  onSelect?: (row: PickerRecord) => void;
  disabled?: boolean;
  required?: boolean;
  selectedRecord?: PickerRecord;
  error?: string;
  onBlur?: () => void;
  onCustom?: (code: string) => void;
  localOptions?: PickerRecord[];
  optionsLoading?: boolean;
  optionsError?: boolean;
  onRetry?: () => void;
  emptyMessage?: string;
  renderOption?: (row: PickerRecord) => ReactNode;
  formatLabel?: (row: PickerRecord) => string;
  requestLimit?: number;
  loadOnValue?: boolean;
  staleTime?: number;
  getOptionId?: (row: PickerRecord) => string;
  /** Shown when nothing is chosen, for example "All technicians" on a filter. */
  placeholder?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (open && active >= 0)
      document.getElementById(`${id}-option-${active}`)?.scrollIntoView({
        block: "nearest",
      });
  }, [active, open, id]);

  const [chosen, setChosen] = useState<PickerRecord>();

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setActive(-1);
    }, 250);

    return () => clearTimeout(timer);
  }, [search]);

  const query = useQuery({
    queryKey: ["workshop-picker", endpoint, debouncedSearch, requestLimit],

    queryFn: ({ signal }) =>
      apiGet<Record<string, PickerRecord[]>>(
        `${endpoint}${endpoint.includes("?") ? "&" : "?"}limit=${requestLimit}&search=${encodeURIComponent(debouncedSearch)}`,
        { signal },
      ),

    enabled: localOptions === undefined && !disabled && (open || (loadOnValue && !!value)),
    staleTime,
  });

  const rows = localOptions
    ? localOptions.filter(row => `${row.description ?? ""} ${row.code ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()))
    : query.data?.[collection] ?? [];
  const failed = localOptions === undefined ? query.isError : optionsError;
  const selectedId = value === undefined ? chosen && getOptionId(chosen) : value;
  const selected =
    selectedRecord && getOptionId(selectedRecord) === selectedId
      ? selectedRecord
      : (rows.find((row) => getOptionId(row) === selectedId) ??
        (chosen && getOptionId(chosen) === selectedId ? chosen : undefined));
  const loading = localOptions === undefined ? query.isFetching || search !== debouncedSearch : optionsLoading;

  const choose = (row: PickerRecord) => {
    setChosen(row);
    onChange(getOptionId(row));
    onSelect?.(row);
    setOpen(false);
    setSearch("");
    setActive(-1);
    input.current?.focus();
  };

  return (
    <div
      className="relative min-w-0 space-y-1.5"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
          setSearch("");
          onBlur?.();
        }
      }}
    >
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm font-medium"}>
        {label}
        {required && (
          <span className="ml-1 text-destructive" aria-hidden="true">
            *
          </span>
        )}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-options`}
          aria-autocomplete="list"
          aria-required={required}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          aria-activedescendant={
            open && active >= 0 && rows[active]
              ? `${id}-option-${active}`
              : undefined
          }
          autoComplete="off"
          maxLength={100}
          disabled={disabled}
          className={`${inputCls} rounded-lg pl-9 pr-16 ${error ? "border-destructive" : ""}`}
          value={
            open
              ? search
              : selected
                ? formatLabel(selected)
                : selectedId
                  ? query.isFetching
                    ? "Loading selection"
                    : "Selected record - search to change"
                  : ""
          }
          placeholder={
            open
              ? `Search ${label.toLowerCase()}...`
              : placeholder ?? `Select ${label.toLowerCase()}`
          }
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setSearch(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();

              setOpen(true);
              setActive((current) =>
                Math.max(
                  0,
                  Math.min(
                    rows.length - 1,
                    current + (event.key === "ArrowDown" ? 1 : -1),
                  ),
                ),
              );
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              if (!loading && active >= 0 && rows[active]) choose(rows[active]);
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              setSearch("");
            }
          }}
        />
        <div className="absolute right-2 top-2 flex items-center gap-1">
          {selectedId && !disabled && (
            <button
              type="button"
              className="rounded p-1 text-muted-foreground hover:bg-muted"
              aria-label={`Clear ${label}`}
              onClick={() => {
                setChosen(undefined);
                onChange("");
                setSearch("");
                input.current?.focus();
              }}
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {loading && open ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Open ${label} options`}
              disabled={disabled}
              onClick={() => {
                input.current?.focus();
                setOpen(true);
              }}
            >
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            </button>
          )}
        </div>
      </div>
      {open && !disabled && (
        <div className="absolute z-30 w-full overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl">
          {loading && (
            <p
              role="status"
              className="px-3 py-2 text-sm text-muted-foreground"
            >
              Searching...
            </p>
          )}
          {failed && (
            <p role="alert" className="p-3 text-sm text-destructive">
              Could not load options.{" "}
              <button
                type="button"
                className="underline"
                onClick={() => onRetry ? onRetry() : query.refetch()}
              >
                Retry
              </button>
            </p>
          )}
          <ul
            id={`${id}-options`}
            role="listbox"
            aria-label={label}
            className="max-h-56 overflow-y-auto overscroll-contain p-1"
          >
            {!loading && !failed && !rows.length && (
              <li
                role="presentation"
                className="p-3 text-sm text-muted-foreground"
              >
                {emptyMessage}
              </li>
            )}
            {!failed &&
              rows.map((row, index) => (
                <li
                  key={row.id}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={selectedId === getOptionId(row)}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-md px-3 py-2 text-sm ${active === index || selectedId === getOptionId(row) ? "bg-accent text-accent-foreground" : "hover:bg-muted"}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => setActive(index)}
                  onClick={() => {
                    if (!loading) choose(row);
                  }}
                >
                  {renderOption ? renderOption(row) : <span className="min-w-0">
                    <span className="block break-words font-medium">
                      {recordLabel(row)}
                    </span>
                    {recordHint(row) && (
                      <span className="block text-sm text-muted-foreground">
                        {recordHint(row)}
                      </span>
                    )}
                  </span>}
                  {selectedId === getOptionId(row) && (
                    <Check className="h-4 w-4 shrink-0" />
                  )}
                </li>
              ))}
          </ul>
          {onCustom && search.trim() && !loading && (
            <button
              type="button"
              className="w-full border-t px-3 py-3 text-left text-sm font-medium text-primary hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onCustom(search.trim().toUpperCase());
                setOpen(false);
                setSearch("");
                input.current?.focus();
              }}
            >
              Use code &quot;{search.trim().toUpperCase()}&quot;
            </button>
          )}
          {localOptions === undefined && rows.length === requestLimit && (
            <p className="border-t px-3 py-2 text-sm text-muted-foreground">
              Showing {requestLimit} results. Search to narrow the list.
            </p>
          )}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
