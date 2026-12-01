"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Search, Loader2 } from "lucide-react";
import { inputCls } from "@/components/forms/FormField";
import { getCatalogModels, matchesModel, type CatalogModel } from "../api/vehicle-catalog.api";

const catalogCache = {
  staleTime: 60_000,
  gcTime: 300_000,
  retry: false,
  refetchOnWindowFocus: false,
} as const;

/** Searches the Kia catalogue for one model. Used to link a workshop model to it (Settings, Workshop masters). */
export function CatalogueModelPicker({ value, onChange, error, disabled }: {
  value: string | null;
  onChange: (modelId: string | null) => void;
  error?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(-1);
  const refreshRequested = useRef(false);
  const models = useQuery({
    queryKey: ["vehicle-catalog", "models"],
    queryFn: ({ signal }) => {
      const refresh = refreshRequested.current;
      refreshRequested.current = false;
      return getCatalogModels(signal, refresh);
    },
    ...catalogCache,
  });
  function refreshModels() {
    refreshRequested.current = true;
    void models.refetch();
  }
  const selected = models.data?.find(model => model.id === value);
  const filtered = (models.data ?? []).filter(model => matchesModel(model, search)).slice(0, 8);
  const label = selected ? `${selected.make} ${selected.name}` : "";

  function commit(model: CatalogModel | null) {
    onChange(model?.id ?? null);
    setSearch("");
    setOpen(false);
    setActive(-1);
  }

  useEffect(() => {
    if (open && active >= 0) {
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active, id]);

  return (
    <div className="relative space-y-1.5" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <label htmlFor={id} className="text-sm font-semibold">Kia catalogue model</label>
      <div className="relative">
        <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? `${id}-options` : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          aria-invalid={!!error}
          aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
          autoComplete="off"
          maxLength={80}
          disabled={disabled}
          className={`${inputCls} pl-9 pr-9`}
          value={open ? search : label}
          placeholder="Search Kia models, e.g. Rio or Sportage"
          onFocus={() => { setSearch(label); setOpen(true); }}
          onChange={event => {
            setSearch(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              setActive(current => filtered.length === 0 ? -1 : Math.max(0, Math.min(filtered.length - 1,
                current + (event.key === "ArrowDown" ? 1 : -1))));
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              if (active >= 0 && active < filtered.length) commit(filtered[active]);
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {models.isFetching && <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />}
      </div>
      {open && (
        <ul id={`${id}-options`} role="listbox" aria-label="Kia catalogue models"
          className="absolute z-30 max-h-64 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
          {models.isPending && <li role="presentation" className="p-3 text-sm text-muted-foreground">Loading catalogue...</li>}
          {filtered.map((model, index) => (
            <li key={model.id} id={`${id}-${index}`} role="option"
              aria-selected={model.id === value}
              className={`flex cursor-pointer items-center justify-between gap-2 rounded-md p-3 text-sm ${active === index ? "bg-accent" : "hover:bg-muted"}`}
              onMouseDown={event => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => commit(model)}>
              <span>
                <span className="block font-medium">{model.name}</span>
                <span className="text-sm text-muted-foreground">{model.make}, {model.yearStart} to {model.yearEnd ?? "present"}</span>
              </span>
              {model.id === value && <Check className="h-4 w-4" aria-hidden="true" />}
            </li>
          ))}
          {!models.isPending && !filtered.length && (
            <li role="presentation" className="p-3 text-sm text-muted-foreground">No Kia model matches this search.</li>
          )}
        </ul>
      )}
      <p id={`${id}-help`} className="text-sm text-muted-foreground">
        Vehicles of this model take its specifications.{" "}
        {value && <button type="button" className="underline" disabled={disabled} onClick={() => commit(null)}>Remove link</button>}
      </p>
      {models.isSuccess && models.data.length === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          The Kia catalogue has not been loaded on this server.{" "}
          <button type="button" className="underline" disabled={models.isFetching} onClick={refreshModels}>Refresh catalogue</button>
        </p>
      )}
      {models.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load the Kia catalogue.{" "}
          <button type="button" className="underline" disabled={models.isFetching} onClick={refreshModels}>Retry</button>
        </p>
      )}
      {error && <p role="alert" id={`${id}-error`} className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
