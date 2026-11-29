"use client";
import { useQuery } from "@tanstack/react-query";
import { Field, inputCls } from "@/components/forms/FormField";
import { CatalogueModelPicker } from "@/features/vehicles/components/CatalogueModelPicker";
import { getCatalogOptions } from "@/features/vehicles/api/vehicle-catalog.api";
import { yearRange } from "@/features/vehicles/lib/vehicle-master.logic";
import { useVehicleModels } from "@/features/warranty/hooks/use-warranty";

/**
 * One vehicle master: a workshop model links to a Kia catalogue model and a warranty policy, and a variant to
 * a generation and engine of that catalogue model. Vehicles of the model or variant take these links.
 */

export function ModelLinkFields({ catalogModelId, warrantyModelId, onChange }: {
  catalogModelId: string | null;
  warrantyModelId: string | null;
  onChange: (links: { catalogModelId: string | null; warrantyModelId: string | null }) => void;
}) {
  const policies = useVehicleModels({ includeInactive: true });
  // Inactive policies stay listed only when already chosen, so the saved value shows.
  const options = (policies.data ?? []).filter(policy => policy.isActive || policy.id === warrantyModelId);
  return <fieldset className="grid gap-4 rounded-lg border border-border p-4">
    <legend className="px-1 text-sm font-semibold">Vehicle master links</legend>
    <CatalogueModelPicker value={catalogModelId} onChange={id => onChange({ catalogModelId: id, warrantyModelId })} />
    <Field label="Warranty policy">
      <select className={inputCls} value={warrantyModelId ?? ""} disabled={policies.isPending}
        onChange={event => onChange({ catalogModelId, warrantyModelId: event.target.value || null })}>
        <option value="">{policies.isPending ? "Loading warranty policies..." : "Not linked"}</option>
        {options.map(policy => <option key={policy.id} value={policy.id}>
          {policy.make} {policy.name} ({policy.code}){policy.isActive ? "" : ", inactive"}
        </option>)}
      </select>
      <span className="text-sm text-muted-foreground">Vehicles of this model use this policy for warranty checks and campaigns.</span>
    </Field>
    {policies.isError && <p role="alert" className="text-sm text-destructive">Could not load warranty policies. <button type="button" className="underline" onClick={() => policies.refetch()}>Retry</button></p>}
  </fieldset>;
}

export function VariantLinkFields({ parentCatalogModelId, generationId, engineId, onChange }: {
  /** The catalogue model linked to the variant's workshop model. */
  parentCatalogModelId: string | null | undefined;
  generationId: string | null;
  engineId: string | null;
  onChange: (links: { catalogGenerationId: string | null; catalogEngineId: string | null }) => void;
}) {
  const options = useQuery({
    queryKey: ["vehicle-catalog", "options", parentCatalogModelId],
    queryFn: ({ signal }) => getCatalogOptions(parentCatalogModelId!, signal),
    enabled: !!parentCatalogModelId,
    staleTime: 60_000,
    retry: false,
  });
  const generation = options.data?.find(item => item.id === generationId);
  const engines = generation?.engines ?? [];
  return <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
    <legend className="px-1 text-sm font-semibold">Kia catalogue specifications</legend>
    {!parentCatalogModelId
      ? <p className="text-sm text-muted-foreground sm:col-span-2">Choose a model linked to the Kia catalogue to set this variant&apos;s generation and engine. Edit the model to add the link.</p>
      : <>
        <Field label="Generation">
          <select className={inputCls} value={generationId ?? ""} disabled={options.isPending || options.isError}
            onChange={event => onChange({ catalogGenerationId: event.target.value || null, catalogEngineId: null })}>
            <option value="">{options.isPending ? "Loading generations..." : "Not specified"}</option>
            {options.data?.map(item => <option key={item.id} value={item.id}>
              {item.name}, {yearRange(item.yearStart, item.yearEnd)}{item.bodyType ? `, ${item.bodyType}` : ""}
            </option>)}
          </select>
        </Field>
        <Field label="Engine">
          <select className={inputCls} value={engineId ?? ""} disabled={!generationId || options.isPending || options.isError}
            onChange={event => onChange({ catalogGenerationId: generationId, catalogEngineId: event.target.value || null })}>
            <option value="">{generationId ? "Not specified" : "Choose a generation first"}</option>
            {engines.map(engine => <option key={engine.id} value={engine.id}>
              {engine.label}{engine.transmission ? `, ${engine.transmission}` : ""}
            </option>)}
          </select>
        </Field>
        <p className="text-sm text-muted-foreground sm:col-span-2">Vehicles of this variant show these specifications.</p>
        {options.isError && <p role="alert" className="text-sm text-destructive sm:col-span-2">Could not load the catalogue generations. <button type="button" className="underline" onClick={() => options.refetch()}>Retry</button></p>}
      </>}
  </fieldset>;
}
