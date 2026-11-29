"use client";
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut } from "@/lib/api/apiClient";
import { PageHeader } from "@/components/headers/page-header";
import { DataTable } from "@/components/ui/table-components/DataTable";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import ModalFame from "@/components/modals/ModalFame";
import { Field, inputCls } from "@/components/forms/FormField";
import { NumberInput } from "@/components/forms/NumberInput";
import { Button } from "@/components/ui/button";
import { WorkshopPicker } from "@/features/job-cards/components/WorkshopPicker";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { ServiceTypeModelSettings } from "./service-type-model-settings";
import { DefectModelEstimates } from "./defect-model-estimates";
import { MASTER_KIND_GROUPS, MASTER_KINDS, SERVICE_CATEGORY_LABELS, type AttributeField } from "./master-kinds";
import { NOT_PROVIDED } from "@/lib/format";
import { toast } from "sonner";
import { ModelLinkFields, VariantLinkFields } from "./catalogue-link-fields";

/** The API's error message, or the fallback. */
const apiMessage = (error: unknown, fallback: string) =>
  (error as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

type Master = {
  id: string;
  code: string;
  description: string;
  shortDescription?: string | null;
  attributes?: Record<string, unknown> | null;
  active: boolean;
  parentId?: string | null;
  parent?: { code: string; description: string; catalogModelId?: string | null } | null;
  category?: string | null;
  chargedTo?: string;
  freeService?: boolean;
  displayOrder?: number | null;
  preDelivery?: boolean;
  /** SERVICE_TYPE: counted by the warranty service history rule. */
  isPeriodicMaintenance?: boolean;
  fuel?: string | null;
  gearbox?: string | null;
  acFitted?: boolean;
  warrantyDays?: number | null;
  warrantyKm?: number | null;
  /** MODEL: Kia catalogue model and warranty policy. VARIANT: catalogue generation and engine. */
  catalogModelId?: string | null;
  warrantyModelId?: string | null;
  catalogGenerationId?: string | null;
  catalogEngineId?: string | null;
};

function AttributeInput({ field, value, onChange }: {
  field: AttributeField;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (field.type === "checkbox")
    return <label className="flex gap-2"><input
        type="checkbox"
        checked={value === true}
        onChange={e => onChange(e.target.checked)} />{field.label}</label>;

  if (field.type === "master")
    return <WorkshopPicker
      label={field.label}
      endpoint={`/workshop-masters?kind=${field.kind}`}
      collection="items"
      value={typeof value === "string" ? value : ""}
      getOptionId={row => row.code ?? row.id}
      onChange={code => onChange(code || null)} />;

  if (field.type === "select")
    return <Field label={field.label}><select
        className={inputCls}
        value={typeof value === "string" ? value : ""}
        onChange={e => onChange(e.target.value || null)}><option value="">Not set</option>{field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field>;

  if (field.type === "textarea")
    return <Field label={field.label}><textarea
        className={inputCls}
        rows={4}
        value={typeof value === "string" ? value : ""}
        onChange={e => onChange(e.target.value || null)} /></Field>;

  if (field.type === "number")
    return <Field label={field.label}><NumberInput
        className={inputCls}
        min={1}
        value={typeof value === "number" ? value : value == null || value === "" ? null : Number(value)}
        onValueChange={onChange} /></Field>;

  return <Field label={field.label}><input
      className={inputCls}
      type={field.type}
      value={value == null ? "" : String(value)}
      onChange={e => onChange(e.target.value === "" ? null : e.target.value)} /></Field>;
}

export function WorkshopMastersPage() {
  const {
    isAdminOrAbove,
  } = useAuth();

  const queryClient = useQueryClient();
  const [kind, setKind] = useState("SERVICE_TYPE");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<Master | null>(null);
  const config = MASTER_KINDS[kind];

  const query = useQuery({
    queryKey: ["workshop-masters", kind, search, page],

    queryFn: () => apiGet<{
      items: Master[];
      meta: {
        total: number;
        totalPages: number;
      };
    }>(
      `/workshop-masters?kind=${kind}&includeInactive=true&page=${page}&limit=20&search=${encodeURIComponent(search)}`,
    ),
  });

  const save = useMutation({
    mutationFn: (record: Master) => {
      const payload = {
        code: record.code,
        description: record.description,
        shortDescription: record.shortDescription || null,
        attributes: config.attributes ? record.attributes ?? {} : undefined,
        active: record.active,
        parentId: record.parentId,
        category: record.category,
        chargedTo: record.chargedTo,
        freeService: record.freeService,
        displayOrder: kind === "SERVICE_TYPE" ? record.displayOrder : undefined,
        preDelivery: kind === "SERVICE_TYPE" ? record.preDelivery : undefined,
        isPeriodicMaintenance: kind === "SERVICE_TYPE" ? record.isPeriodicMaintenance : undefined,
        fuel: record.fuel,
        gearbox: record.gearbox,
        acFitted: record.acFitted,
        warrantyDays: record.warrantyDays,
        warrantyKm: record.warrantyKm,
        ...(kind === "MODEL" && { catalogModelId: record.catalogModelId ?? null, warrantyModelId: record.warrantyModelId ?? null }),
        ...(kind === "VARIANT" && { catalogGenerationId: record.catalogGenerationId ?? null, catalogEngineId: record.catalogEngineId ?? null }),
      };

      return record.id ? apiPut<{ item: Master & { vehiclesUpdated?: number } }>(`/workshop-masters/${record.id}`, payload) : apiPost<{ item: Master & { vehiclesUpdated?: number } }>("/workshop-masters", {
        ...payload,
        kind,
      });
    },

    onSuccess: (saved, record) => {
      setForm(null);
      const updated = saved?.item?.vehiclesUpdated ?? 0;
      toast.success(`${config.label} ${record.code} saved.${updated ? ` ${updated} ${updated === 1 ? "vehicle was" : "vehicles were"} updated to match.` : ""}`);
      if (updated) queryClient.invalidateQueries({ queryKey: ["vehicle-workshop-catalogue"] });

      queryClient.invalidateQueries({
        queryKey: ["workshop-masters"],
      });

      queryClient.invalidateQueries({
        queryKey: ["workshop-picker"],
      });
      queryClient.invalidateQueries({ queryKey: ["job-card-service-types"] });
    },
    onError: (error, record) => toast.error(apiMessage(error, `Could not save ${config.label.toLowerCase()} ${record.code}. Check the code is unique and the parent is selected.`)),
  });

  return (
    <div className="grid gap-5 p-4 lg:p-6">
      <PageHeader
        title="Workshop master data"
        description="Maintain legacy codes, workshop lists and vehicle catalogue entries." />
      <Link className="text-primary underline" href="/labour-catalogue">Labour operations</Link>
      <Link className="text-primary underline" href="/settings/labour-rates">Model labour rates</Link>
      <div className="flex gap-3"><select
          aria-label="Master type"
          className={inputCls}
          value={kind}
          onChange={e => {
            setKind(e.target.value);
            setPage(1);
          }}>{MASTER_KIND_GROUPS.map(group => <optgroup key={group} label={group}>{Object.entries(MASTER_KINDS).filter(([, value]) => value.group === group).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}</optgroup>)}</select><input
          aria-label="Search masters"
          className={inputCls}
          value={search}
          placeholder="Search code or description"
          onChange={e => {
            setSearch(e.target.value);
            setPage(1);
          }} />{isAdminOrAbove && <Button
          onClick={() => setForm({
            id: "",
            code: "",
            description: "",
            active: true,
          })}>Create</Button>}</div>
      {query.isError && <p role="alert" className="text-red-600">Could not load master data. <button onClick={() => query.refetch()}>Retry</button></p>}
      <DataTable
        data={query.data?.items ?? []}
        rowKey={row => row.id}
        isLoading={query.isLoading}
        page={page}
        pageSize={20}
        total={query.data?.meta.total}
        totalPages={query.data?.meta.totalPages}
        onPageChange={setPage}
        columns={[{
          header: "Code",
          render: row => row.code,
        }, {
          header: "Short",
          render: row => row.shortDescription ?? "",
        }, {
          header: "Description",
          render: row => row.description,
        }, ...(kind === "SERVICE_TYPE" ? [{
          header: "MIS category",
          render: (row: Master) => SERVICE_CATEGORY_LABELS[row.category ?? ""] ?? NOT_PROVIDED,
        }] : []), ...(config.parent ? [{
          header: config.parent.label,
          render: (row: Master) => row.parent ? `${row.parent.code} | ${row.parent.description}` : "",
        }] : []), {
          header: "Status",
          render: row => <StatusBadge status={row.active ? "Active" : "Inactive"} tone={row.active ? "emerald" : "gray"} />,
        }, {
          header: "Actions",
          render: row => isAdminOrAbove && <Button variant="outline" size="sm" onClick={() => setForm(row)}>Edit</Button>,
        }]} />
      <ModalFame isOpen={!!form} size={kind === "SERVICE_TYPE" || kind === "COMPLAINT" ? "wide" : "default"} title={`${form?.id ? "Edit" : "Create"} ${config.label.toLowerCase()}`} onClose={() => setForm(null)}>{form && <form
          className="grid gap-3 p-5"
          onSubmit={e => {
            e.preventDefault();
            save.mutate(form);
          }}>
          <Field label="Code"><input
              required
              className={inputCls}
              value={form.code}
              onChange={e => setForm({
                ...form,
                code: e.target.value,
              })} /></Field>
          <Field label="Description"><input
              required
              className={inputCls}
              value={form.description}
              onChange={e => setForm({
                ...form,
                description: e.target.value,
              })} /></Field>
          <Field label="Short description"><input
              className={inputCls}
              maxLength={50}
              value={form.shortDescription ?? ""}
              onChange={e => setForm({
                ...form,
                shortDescription: e.target.value,
              })} /></Field>
          {config.parent && <WorkshopPicker
            required={config.parent.required}
            label={config.parent.label}
            endpoint={`/workshop-masters?kind=${config.parent.kind}`}
            collection="items"
            value={form.parentId ?? ""}
            disabled={!!form.id && config.parent.fixed}
            onChange={id => setForm({
              ...form,
              parentId: id || null,
              // A variant's generation belongs to its model's catalogue model; a new model clears it.
              ...(kind === "VARIANT" && id !== form.parentId && { parent: null, catalogGenerationId: null, catalogEngineId: null }),
            })}
            onSelect={row => kind === "VARIANT" && setForm(current => current && {
              ...current,
              parent: { code: row.code ?? "", description: row.description ?? "", catalogModelId: row.catalogModelId ?? null },
            })} />}
          {config.attributes?.map(field => <AttributeInput
            key={field.key}
            field={field}
            value={form.attributes?.[field.key]}
            onChange={value => setForm({
              ...form,
              attributes: {
                ...form.attributes,
                [field.key]: value,
              },
            })} />)}
          {kind === "SERVICE_TYPE" && <><Field label="Charged to"><select
                className={inputCls}
                value={form.chargedTo ?? "CUSTOMER"}
                onChange={e => setForm({
                  ...form,
                  chargedTo: e.target.value,
                })}><option>CUSTOMER</option><option>COMPANY</option></select></Field><label><input
                type="checkbox"
                checked={form.freeService ?? false}
                onChange={e => setForm({
                  ...form,
                  freeService: e.target.checked,
                })} />Free service</label>
            <Field label="MIS category"><select
                className={inputCls}
                value={form.category ?? ""}
                onChange={e => setForm({
                  ...form,
                  category: e.target.value || null,
                })}><option value="">Set from the service flags</option>{Object.entries(SERVICE_CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field></>}
          {kind === "SERVICE_TYPE" && <>
            <Field label="Display order"><NumberInput className={inputCls} min="0" max="100000" step="1"
              value={form.displayOrder} onValueChange={v => setForm({ ...form, displayOrder: v })} /></Field>
            <label className="flex gap-2"><input type="checkbox" checked={form.preDelivery ?? false}
              onChange={event => setForm({ ...form, preDelivery: event.target.checked })} />Pre-delivery service (unsold vehicles only)</label>
            <label className="flex gap-2"><input type="checkbox" checked={form.isPeriodicMaintenance ?? false}
              onChange={event => setForm({ ...form, isPeriodicMaintenance: event.target.checked })} />Periodic maintenance (counts in the warranty service history)</label>
          </>}
          {kind === "BAY" && <Field label="Bay group"><input
              className={inputCls}
              value={form.category ?? ""}
              onChange={e => setForm({
                ...form,
                category: e.target.value,
              })} /></Field>}
          {(kind === "MODEL" || kind === "VARIANT") && <>{(["fuel", "gearbox"] as const).filter(key => kind === "VARIANT" || key === "fuel").map(key => <Field key={key} label={key === "fuel" ? "Fuel" : "Gearbox"}><input
                className={inputCls}
                value={form[key] ?? ""}
                onChange={e => setForm({
                  ...form,
                  [key]: e.target.value,
                })} /></Field>)}<label className="flex gap-2"><input
                type="checkbox"
                checked={form.acFitted ?? false}
                onChange={e => setForm({
                  ...form,
                  acFitted: e.target.checked,
                })} />AC fitted</label></>}
          {kind === "MODEL" && <>{(["warrantyDays", "warrantyKm"] as const).map(key => <Field key={key} label={key === "warrantyDays" ? "Warranty days" : "Warranty km"}><NumberInput
                min="0"
                className={inputCls}
                value={form[key]}
                onValueChange={v => setForm({
                  ...form,
                  [key]: v,
                })} /></Field>)}</>}
          {kind === "MODEL" && <ModelLinkFields catalogModelId={form.catalogModelId ?? null} warrantyModelId={form.warrantyModelId ?? null}
            onChange={links => setForm({ ...form, ...links })} />}
          {kind === "VARIANT" && <VariantLinkFields parentCatalogModelId={form.parent?.catalogModelId}
            generationId={form.catalogGenerationId ?? null} engineId={form.catalogEngineId ?? null}
            onChange={links => setForm({ ...form, ...links })} />}
          <label><input
              type="checkbox"
              checked={form.active}
              onChange={e => setForm({
                ...form,
                active: e.target.checked,
              })} />Active</label>
          {save.isError && <p role="alert" className="text-red-600">{apiMessage(save.error, "Could not save. Check the code is unique and the parent is selected.")}</p>}
          <Button disabled={save.isPending}>{save.isPending ? "Saving..." : `Save ${config.label.toLowerCase()}`}</Button>
        </form>}
        {form?.id && kind === "SERVICE_TYPE" && <ServiceTypeModelSettings key={form.id} serviceTypeId={form.id} />}
        {form && !form.id && kind === "SERVICE_TYPE" && <p className="px-5 pb-5 text-sm text-muted-foreground">Save the service type first, then edit it to configure model charges.</p>}
        {form?.id && (kind === "COMPLAINT" || kind === "PDI_DEFECT") && <DefectModelEstimates key={form.id} defectId={form.id} />}
        {form && !form.id && kind === "COMPLAINT" && <p className="px-5 pb-5 text-sm text-muted-foreground">Save the defect first, then edit it to enter model-wise estimates.</p>}
      </ModalFame>
    </div>
  );
}
