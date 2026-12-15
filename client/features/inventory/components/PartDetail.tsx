"use client";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Barcode,
  Boxes,
  CheckCircle,
  GitBranch,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Receipt,
  Search,
  Tag,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import ModalFame from "@/components/modals/ModalFame";
import { ConfirmDeleteModal } from "@/components/modals/ConfirmDeleteModal";
import { Field, inputCls } from "@/components/forms/FormField";
import { cn } from "@/lib/utils";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { INVENTORY_PERMISSIONS, LABEL_PERMISSIONS } from "@/features/auth/roles";
import { PrintLabelDialog } from "@/features/labels";
import { usePart, usePartAlternates, usePartStock, usePriceCategories } from "../hooks/use-parts";
import { useCreateAlternate, useDeletePart, useSetPartStatus } from "../hooks/use-part-mutations";
import { alternatePartSchema, type AlternatePartFormValues } from "../schemas/inventory.schema";
import { PartForm } from "./PartForm";
import { PartSources } from "./PartSources";
import { SimilarPartsWarning, useSimilarPartsBlocking } from "./SimilarPartsWarning";
import { StockLocationForm } from "./StockLocationForm";
import { useBranchStore } from "@/store/branch.store";
import type { PartStockItem } from "../types/inventory.types";
import { PartRoleBadge, PartStatusBadge, fmtNaira } from "./PartStatusBadge";
import type { PartMaster } from "../types/inventory.types";
import { codeLabel, PART_FLAG_LABELS, PART_TYPE_LABELS, partNumberText, partSourceLabel } from "../lib/part-codes";
import { PartSourceBadge } from "./PartNumber";
import { formatDateTime } from "@/lib/format";

const fmtDateTime = (iso: string) => formatDateTime(iso);

function SectionCard({ icon, title, action, children }: { icon: ReactNode; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          {icon}
          {title}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function DetailField({
  label,
  value,
  mono,
}: {
  label: string;
  value?: ReactNode;
  mono?: boolean;
}) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div>
      <p className="text-sm font-medium uppercase tracking-wider text-slate-400">{label}</p>
      <p className={cn("mt-0.5 text-sm text-slate-700", mono && "font-mono")}>{empty ? "—" : value}</p>
    </div>
  );
}

function AlternateForm({ mainPartId, onDone }: { mainPartId: string; onDone: () => void }) {
  const create = useCreateAlternate(mainPartId);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<AlternatePartFormValues>({ resolver: zodResolver(alternatePartSchema) });
  const typedNumber = (watch("partNumber") ?? "").trim();
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null);
  const confirmedDifferent = !!typedNumber && confirmedFor === typedNumber;
  const similarBlocking = useSimilarPartsBlocking(typedNumber, null, true, confirmedDifferent);

  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={handleSubmit((values) =>
        create.mutate({ ...values, confirmDifferentPart: confirmedDifferent || undefined }, { onSuccess: onDone }),
      )}
    >
      <p className="text-sm text-slate-600">
        The alternate copies part category, unit of measure, tax, stock levels and unit rate from the main
        part. You can change them afterwards on the alternate’s own page.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Part number" error={errors.partNumber?.message}>
          <input className={inputCls} placeholder="e.g. 96611P2710" {...register("partNumber")} />
        </Field>
        <Field label="Part description" error={errors.name?.message}>
          <input className={inputCls} {...register("name")} />
        </Field>
      </div>
      <SimilarPartsWarning
        partNumber={typedNumber}
        confirmed={confirmedDifferent}
        onConfirmedChange={(yes) => setConfirmedFor(yes ? typedNumber : null)}
      />
      <Button type="submit" disabled={create.isPending || similarBlocking}>
        {create.isPending ? "Adding…" : "Add alternate"}
      </Button>
    </form>
  );
}

function FamilyRow({ part, current }: { part: PartMaster; current?: boolean }) {
  return (
    <tr className="border-t border-slate-100">
      <td className="px-3 py-2">
        {current ? (
          <span className="font-mono text-sm font-medium text-slate-800">
            {part.partNumber}
            <PartSourceBadge flag={part.partFlag} /> (this part)
          </span>
        ) : (
          <>
            <Link href={`/part-master/${part.id}`} className="font-mono text-sm font-medium text-primary hover:underline">
              {part.partNumber}
            </Link>
            <PartSourceBadge flag={part.partFlag} />
          </>
        )}
        <p className="text-sm text-slate-500">{part.name}</p>
      </td>
      <td className="px-3 py-2">
        <PartRoleBadge role={part.role} />
      </td>
      <td className="px-3 py-2 text-slate-600">{(part.unitRate != null ? fmtNaira(part.unitRate) : "—")}</td>
      <td className="px-3 py-2">
        <PartStatusBadge status={part.partStatus} />
      </td>
    </tr>
  );
}

export function PartDetail({ id }: { id: string }) {
  const router = useRouter();
  const { data: part, isLoading, error } = usePart(id);
  const { hasPermission } = useAuth();
  const canEdit = hasPermission(INVENTORY_PERMISSIONS.SPAREPART_UPDATE);
  const canDelete = hasPermission(INVENTORY_PERMISSIONS.SPAREPART_DELETE);
  const canCreate = hasPermission(INVENTORY_PERMISSIONS.SPAREPART_CREATE);
  const canReadStock = hasPermission(INVENTORY_PERMISSIONS.STOCK_READ);
  const canUpdateStock = hasPermission(INVENTORY_PERMISSIONS.STOCK_UPDATE);
  const canPrintLabel = hasPermission(LABEL_PERMISSIONS.PRINT);
  const crossBranch = hasPermission(INVENTORY_PERMISSIONS.INVENTORY_CROSS_BRANCH);
  const { user } = useAuth();
  const activeBranch = useBranchStore((s) => s.activeBranch);
  const [editingStock, setEditingStock] = useState<
    { branchId: string; branchName: string; stock?: PartStockItem } | null
  >(null);
  const [editing, setEditing] = useState(false);
  const [addingAlt, setAddingAlt] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [printingLabel, setPrintingLabel] = useState(false);
  const setStatus = useSetPartStatus();
  const { data: priceCategories } = usePriceCategories();
  const del = useDeletePart();

  // For a main part, list its alternates; for an alternate, list its main part's family.
  const familyRootId = part ? (part.role === "MAIN" ? part.id : part.mainPartId) : null;
  const { data: family, isLoading: familyLoading } = usePartAlternates(familyRootId);
  const { data: mainPart } = usePart(part?.role === "ALTERNATE" && part.mainPartId ? part.mainPartId : "");
  // A source record (local, used, repaired…) names the main part it is a source of.
  const { data: sourceOf } = usePart(part?.sourceOfPartId ?? "");
  const sourcesBranchId = activeBranch?.id ?? user?.branchId ?? null;
  const { data: stock, isLoading: stockLoading, isError: stockError } = usePartStock(id, canReadStock);

  if (isLoading) {
    return <LoadingSkeleton variant="detail" />;
  }

  if (error || !part) {
    return (
      <div className="px-4 py-10 lg:px-6">
        <Link href="/part-master" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="size-4" /> Back to Inventory
        </Link>
        <p className="text-sm text-red-500">Part not found.</p>
      </div>
    );
  }

  const totalStock = (stock ?? []).reduce((s, x) => s + x.quantity, 0);
  const belowMin = part.minLevel != null && stock && stock.length > 0 && totalStock <= part.minLevel;
  const siblings = (family ?? []).filter((p) => p.id !== part.id);

  return (
    <div className="px-4 py-6 lg:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href="/part-master" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="size-4" /> Back to Inventory
        </Link>
        <div className="flex flex-wrap gap-2">
          {canReadStock && (
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <Link href={`/inventory/part-query?part=${encodeURIComponent(part.partNumber)}${part.sourceOfPartId ? `&source=${part.partFlag}` : ""}`}>
                <Search className="size-4" /> Part query
              </Link>
            </Button>
          )}
          {canPrintLabel && part.partStatus === "ACTIVE" && (
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPrintingLabel(true)}>
              <Barcode className="size-4" /> Print label
            </Button>
          )}
          {canEdit &&
            (part.partStatus === "ACTIVE" ? (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate({ id: part.id, partStatus: "BLOCKED" })}
              >
                <Ban className="size-4" /> Block
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate({ id: part.id, partStatus: "ACTIVE" })}
              >
                <CheckCircle className="size-4" /> Activate
              </Button>
            ))}
          {canDelete && (
            <Button size="sm" variant="outline" className="gap-1.5 text-red-600" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" /> Delete
            </Button>
          )}
          {canEdit && (
            <Button size="sm" className="gap-1.5" onClick={() => setEditing(true)}>
              <Pencil className="size-4" /> Edit
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-5">
        {/* ── Header ── */}
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-xl font-semibold text-slate-800">{part.name}</h1>
              <p className="mt-1 font-mono text-sm text-slate-500">
                {part.partNumber}
                <PartSourceBadge flag={part.partFlag} />
              </p>
              {sourceOf && (
                <p className="mt-1 text-sm text-slate-500">
                  {partSourceLabel(part.partFlag)} source of{" "}
                  <Link href={`/part-master/${sourceOf.id}`} className="font-mono font-medium text-primary hover:underline">
                    {sourceOf.partNumber}
                  </Link>
                </p>
              )}
              {part.role === "ALTERNATE" && mainPart && (
                <p className="mt-1 text-sm text-slate-500">
                  Alternate for{" "}
                  <Link href={`/part-master/${mainPart.id}`} className="font-mono font-medium text-primary hover:underline">
                    {mainPart.partNumber}
                  </Link>
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <PartRoleBadge role={part.role} />
              <PartStatusBadge status={part.partStatus} />
            </div>
          </div>
          {part.partStatus === "BLOCKED" && (
            <p className="mb-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <Ban className="mt-0.5 size-4 shrink-0" />
              This part is blocked. It cannot be requested on new indents or supplied as an alternate.
            </p>
          )}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <DetailField label="Unit of measure" value={part.uom} />
            <DetailField label="Part type" value={codeLabel(PART_TYPE_LABELS, part.partType ?? "S")} />
            <DetailField label="Purchase source" value={codeLabel(PART_FLAG_LABELS, part.partFlag)} />
            <DetailField
              label="Part category"
              value={
                part.priceCategoryCode
                  ? (() => {
                      const c = priceCategories?.find((x) => x.code === part.priceCategoryCode);
                      return c ? `${c.code} · ${c.description} (×${c.markupMultiplier})` : part.priceCategoryCode;
                    })()
                  : null
              }
            />
            {part.unitRate != null && <DetailField label="Dealer rate" value={fmtNaira(part.unitRate)} />}
            <DetailField label="Retail rate" value={part.retailRate != null ? fmtNaira(part.retailRate) : null} />
            <DetailField label="Tax status" value={part.taxable ? "Taxable" : "Not taxable"} />
            <DetailField
              label="Warranty"
              value={
                part.warrantyApplicable
                  ? `Applicable${part.warrantyRate != null ? ` · ${fmtNaira(part.warrantyRate)}` : ""}`
                  : "Not applicable"
              }
            />
            <DetailField label="Vehicle system / group" value={[part.vehicleSystem, part.vehicleGroup].filter(Boolean).join(" / ") || null} />
            <DetailField label="Models" value={part.applicableModels?.length ? part.applicableModels.join(", ") : "All models"} />
            <DetailField label="MOQ" value={part.moq != null ? String(part.moq) : null} />
            <DetailField label="NSP / NLA date" value={[part.nspDate, part.nlaDate].map((d) => d?.slice(0, 10) ?? "—").join(" / ")} />
            <DetailField
              label="Flags"
              value={[part.blockReserve && "Block reserve", part.topMover && "Top mover", part.includeInTopN && "Top-N", part.underAmc && "Under AMC"]
                .filter(Boolean)
                .join(", ") || null}
            />
          </div>
        </div>

        <SectionCard icon={<Tag className="size-4" />} title="Sources">
          <PartSources part={part} branchId={sourcesBranchId} branchName={activeBranch?.name} canCreate={canCreate} />
        </SectionCard>

        <SectionCard icon={<Receipt className="size-4" />} title="Tax">
          <div className="grid grid-cols-2 gap-4">
            <DetailField label="Tax category" value={part.taxCategory} />
            <DetailField label="Tax form" value={part.taxForm} />
          </div>
        </SectionCard>

        <SectionCard icon={<Tag className="size-4" />} title="Stock levels">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <DetailField label="Min level" value={part.minLevel} />
            <DetailField label="Max level" value={part.maxLevel} />
            <DetailField label="Reorder qty" value={part.reorderQty} />
            <DetailField label="Total on hand" value={canReadStock ? totalStock : null} />
          </div>
          {belowMin && (
            <p className="mt-4 flex items-center gap-2 text-sm text-amber-700">
              <AlertTriangle className="size-4" /> Total stock is at or below the minimum level.
            </p>
          )}
        </SectionCard>

        {canReadStock && (
          <SectionCard
            icon={<Boxes className="size-4" />}
            title="Stock by branch"
            action={(() => {
              const homeId = user?.branchId ?? activeBranch?.id;
              const homeName = activeBranch?.id === homeId ? activeBranch?.name : "your branch";
              if (!canUpdateStock || !homeId || stockLoading || stock?.some((x) => x.branchId === homeId)) return null;
              return (
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={() => setEditingStock({ branchId: homeId, branchName: homeName ?? "your branch" })}
                >
                  <MapPin className="size-4" /> Set location at {homeName}
                </Button>
              );
            })()}
          >
            {stockLoading ? (
              <Loader2 className="size-5 animate-spin text-slate-400" />
            ) : stockError ? (
              <p className="text-sm text-red-500">Could not load stock.</p>
            ) : !stock || stock.length === 0 ? (
              <p className="text-sm text-muted-foreground">No stock recorded for this part yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr className="text-left text-sm font-medium uppercase tracking-wider text-slate-400">
                      <th className="px-3 py-2">Branch</th>
                      <th className="px-3 py-2 text-right">On hand</th>
                      <th className="px-3 py-2 text-right">Reserved</th>
                      <th className="px-3 py-2 text-right">Available</th>
                      <th className="px-3 py-2 text-right">Min stock</th>
                      <th className="px-3 py-2">Location</th>
                      <th className="px-3 py-2">Bin card</th>
                      {canUpdateStock && <th className="px-3 py-2" />}
                    </tr>
                  </thead>
                  <tbody>
                    {stock.map((s) => (
                      <tr key={s.id} className="border-t border-slate-100">
                        <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                          {s.branch.name}
                          {(crossBranch || s.branch.id === user?.branchId) && (
                            <Link
                              href={`/parts-reports/stock-ledger?partId=${part.id}&branchId=${s.branch.id}&partLabel=${encodeURIComponent(part.partNumber)}`}
                              className="ml-2 text-xs font-medium text-primary hover:underline print:hidden"
                              title="Receipts and issues of this part at this branch, opening with the stock on 1 January"
                            >
                              Stock ledger
                            </Link>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-medium">{s.quantity}</td>
                        <td className="px-3 py-2 text-right text-slate-500">{s.reservedQuantity}</td>
                        <td
                          className={cn(
                            "px-3 py-2 text-right font-medium",
                            s.minimumStock > 0 && s.availableQuantity <= s.minimumStock ? "text-amber-700" : "text-emerald-700",
                          )}
                        >
                          {s.availableQuantity}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-500">{s.minimumStock}</td>
                        <td className="px-3 py-2 text-slate-500">{s.rackLocation ?? "—"}</td>
                        <td className="px-3 py-2 text-slate-500">{s.binCard ?? "—"}</td>
                        {canUpdateStock && (
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              className="rounded-md p-1.5 text-slate-400 hover:bg-muted hover:text-slate-700"
                              aria-label={`Edit location at ${s.branch.name}`}
                              onClick={() => setEditingStock({ branchId: s.branchId, branchName: s.branch.name, stock: s })}
                            >
                              <Pencil className="size-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        )}

        <SectionCard
          icon={<GitBranch className="size-4" />}
          title={part.role === "MAIN" ? "Alternate parts" : "Part family"}
          action={
            part.role === "MAIN" &&
            !part.sourceOfPartId &&
            canCreate && (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAddingAlt(true)}>
                <Plus className="size-4" /> Add alternate
              </Button>
            )
          }
        >
          {familyLoading ? (
            <Loader2 className="size-5 animate-spin text-slate-400" />
          ) : part.sourceOfPartId ? (
            <p className="text-sm text-muted-foreground">
              Source records have no alternates and are never offered as replacements; alternates belong to the main part.
            </p>
          ) : part.role === "MAIN" && siblings.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No alternates yet. Alternates can be supplied in place of this part on branch indents.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50">
                  <tr className="text-left text-sm font-medium uppercase tracking-wider text-slate-400">
                    <th className="px-3 py-2">Part</th>
                    <th className="px-3 py-2">Role</th>
                    <th className="px-3 py-2">Dealer rate</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {part.role === "ALTERNATE" && mainPart && <FamilyRow part={mainPart} />}
                  {part.role === "ALTERNATE" && <FamilyRow part={part} current />}
                  {siblings.map((p) => (
                    <FamilyRow key={p.id} part={p} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <p className="text-sm text-slate-400">
          Created {fmtDateTime(part.createdAt)} · Last updated {fmtDateTime(part.updatedAt)}
        </p>
      </div>

      <ModalFame isOpen={editing} onClose={() => setEditing(false)} title={`Edit ${partNumberText(part.partNumber, part.partFlag)}`}>
        {editing && <PartForm part={part} onSuccess={() => setEditing(false)} onCancel={() => setEditing(false)} />}
      </ModalFame>

      <ModalFame
        isOpen={!!editingStock}
        onClose={() => setEditingStock(null)}
        title={`Location at ${editingStock?.branchName ?? ""}`}
      >
        {editingStock && (
          <StockLocationForm
            branchId={editingStock.branchId}
            branchName={editingStock.branchName}
            partId={part.id}
            initial={editingStock.stock}
            onDone={() => setEditingStock(null)}
          />
        )}
      </ModalFame>

      <ModalFame isOpen={addingAlt} onClose={() => setAddingAlt(false)} title={`Add alternate for ${part.partNumber}`}>
        {addingAlt && <AlternateForm mainPartId={part.id} onDone={() => setAddingAlt(false)} />}
      </ModalFame>

      {printingLabel && (
        <PrintLabelDialog
          part={part}
          branchId={crossBranch ? (activeBranch?.id ?? user?.branchId ?? undefined) : undefined}
          onClose={() => setPrintingLabel(false)}
        />
      )}

      <ConfirmDeleteModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          del.mutate(part.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              router.push("/part-master");
            },
            onError: () => setConfirmDelete(false),
          })
        }
        title="Delete part?"
        message={`This permanently removes ${partNumberText(part.partNumber, part.partFlag)} from Part Master. A part that is in use cannot be deleted; block it instead.`}
        isPending={del.isPending}
      />
    </div>
  );
}
