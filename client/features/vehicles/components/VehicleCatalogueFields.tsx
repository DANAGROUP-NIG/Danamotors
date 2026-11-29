"use client";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api/apiClient";
import { NOT_PROVIDED } from "@/lib/format";
import { WorkshopPicker } from "@/features/job-cards/components/WorkshopPicker";
import { isUnlinkedVariant, variantSpecRows, type VariantDetail } from "../lib/vehicle-master.logic";

/**
 * The vehicle's identity: a workshop variant and colour. Specifications and the warranty policy come from
 * the variant's catalogue links (Settings, Workshop masters) and show read-only.
 */
export function VehicleCatalogueFields({ catalogueId, colourId, onChange, disabled, required = true, variantError, colourError, currentLabel }: {
  catalogueId?: string | null;
  colourId?: string | null;
  onChange: (catalogueId: string | null, colourId: string | null) => void;
  disabled?: boolean;
  required?: boolean;
  variantError?: string;
  colourError?: string;
  /** An older vehicle's saved make, model and trim, shown while it has no variant. */
  currentLabel?: string | null;
}) {
  const detail = useQuery({
    queryKey: ["vehicle-workshop-catalogue", catalogueId],
    queryFn: ({ signal }) => apiGet<{ item: VariantDetail }>(`/vehicle-catalog/workshop-variants/${catalogueId}`, { signal }),
    enabled: !!catalogueId,
    staleTime: 60_000,
    retry: 1,
  });
  const variant = detail.data?.item;
  const colours = variant?.colours.filter(colour => colour.active) ?? [];
  const savedColour = variant?.colours.find(colour => colour.id === colourId);
  const variantLabel = variant ? { id: variant.id, code: variant.code,
    make: variant.make, model: variant.model,
    description: `${variant.description}${variant.active ? "" : " (inactive)"}` } : undefined;
  return <div className="grid gap-4 sm:grid-cols-2">
    {!catalogueId && currentLabel && <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm text-muted-foreground sm:col-span-2">
      Saved as {currentLabel}, without a workshop variant. Choose its variant and colour so reports, service types and warranty use the right model.
    </p>}
    <div className="sm:col-span-2"><WorkshopPicker
      label="Variant" required={required} value={catalogueId ?? ""} disabled={disabled}
      endpoint="/vehicle-catalog/workshop-variants" collection="items"
      requestLimit={20} loadOnValue={false} staleTime={60_000}
      selectedRecord={variantLabel} error={variantError}
      onChange={id => { if (id !== catalogueId) onChange(id || null, null); }}
      formatLabel={row => [row.make, row.model, row.description].filter(Boolean).join(" / ")}
      renderOption={row => <span><span className="block font-medium">{row.make} / {row.model} / {row.description}</span>
        <span className="text-sm text-muted-foreground">{row.code}</span></span>}
      emptyMessage="No matching variant. Variants are added in Settings, Workshop masters."
    /></div>
    <div className="sm:col-span-2"><WorkshopPicker label="Colour" required={required && !!catalogueId}
      endpoint="/vehicle-catalog/workshop-variants" collection="items"
      value={colourId ?? ""} selectedRecord={savedColour}
      disabled={disabled || !catalogueId || detail.isPending || detail.isError}
      localOptions={colours} error={colourError}
      onChange={id => onChange(catalogueId ?? null, id || null)}
      emptyMessage="No active colours for this model. Add them in Settings, Workshop masters."
    /></div>
    {catalogueId && detail.isPending && <p role="status" className="text-sm text-muted-foreground sm:col-span-2">Loading variant details...</p>}
    {detail.isError && <p role="alert" className="text-sm text-destructive sm:col-span-2">Could not load the selected variant. <button type="button" className="underline" onClick={() => detail.refetch()}>Retry</button></p>}
    {variant && !variant.active && <p className="text-sm text-muted-foreground sm:col-span-2">This saved variant is inactive. Choose an active variant to change the vehicle model or colour.</p>}
    {variant && <section aria-label="Specifications from the variant" className="rounded-lg border border-border p-3 sm:col-span-2">
      <h3 className="text-sm font-semibold">Specifications</h3>
      {isUnlinkedVariant(variant)
        ? <p className="mt-1 text-sm text-muted-foreground">This model is not linked to the Kia catalogue yet, so no specifications are shown. Link it in Settings, Workshop masters.</p>
        : <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
          {variantSpecRows(variant).map(row => <div key={row.label} className="min-w-0">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className={row.value ? "break-words" : "text-muted-foreground"}>{row.value ?? NOT_PROVIDED}</dd>
          </div>)}
        </dl>}
    </section>}
  </div>;
}
