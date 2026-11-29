"use client";
import { VatBreakdownTable } from './VatBreakdownTable';

import Link from "next/link";
import { isAxiosError } from "axios";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { NumberInput } from "@/components/forms/NumberInput";
import { useBranchStore } from "@/store/branch.store";
import {
  getBillableJobCardsRequest,
  getServiceAdvisorsRequest,
  previewJobBillRequest,
} from "../api/invoice.api";
import { invoiceKeys } from "../api/invoice.keys";
import { useCreateInvoice } from "../hooks/use-create-invoice";
import { StorageChargeDecision } from "@/features/job-cards/components/billing/StorageChargeDecision";
import { storageDecisionSchema, type StorageDecisionValues } from "@/features/job-cards/lib/billing.logic";

const currency = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });

interface InvoiceCreateFormProps {
  onSuccess?: () => void;
}

export function InvoiceCreateForm({ onSuccess }: InvoiceCreateFormProps) {
  const searchParams = useSearchParams();
  const branchId = useBranchStore((state) => state.activeBranch?.id);
  const create = useCreateInvoice();
  const [consolidateVehicle, setConsolidateVehicle] = useState(false);
  const [jobCardId, setJobCardId] = useState(searchParams.get("jobCardId") ?? "");
  const [partsDiscountPercent, setPartsDiscountPercent] = useState(0);
  const [labourDiscountPercent, setLabourDiscountPercent] = useState(0);
  const [serviceAdvisorId, setServiceAdvisorId] = useState("");
  const [notes, setNotes] = useState("");
  // Terms clause 3: a due storage charge is accepted or removed with a reason, never skipped.
  const [storage, setStorage] = useState<Partial<StorageDecisionValues>>({ reason: "" });
  const [storageTried, setStorageTried] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const jobCards = useQuery({
    queryKey: [...invoiceKeys.billableJobCards(), branchId],
    queryFn: () => getBillableJobCardsRequest(branchId),
  });
  const advisors = useQuery({
    queryKey: ["finance", "service-advisors", jobCards.data?.jobCards.find((card) => card.id === jobCardId)?.branch.id ?? branchId],
    queryFn: () => getServiceAdvisorsRequest(jobCards.data?.jobCards.find((card) => card.id === jobCardId)?.branch.id ?? branchId),
  });
  const preview = useQuery({
    queryKey: [...invoiceKeys.jobBillPreview(jobCardId, partsDiscountPercent, labourDiscountPercent), consolidateVehicle],
    queryFn: () => previewJobBillRequest({ jobCardId, partsDiscountPercent, labourDiscountPercent, consolidateVehicle }),
    enabled: Boolean(jobCardId) && [partsDiscountPercent, labourDiscountPercent].every((value) => Number.isFinite(value) && value >= 0 && value <= 100),
    retry: false,
  });

  const bill = preview.data?.preview;
  const hasParts = Boolean(bill?.totals.partsTotal);
  const candidateAdvisorId = serviceAdvisorId || bill?.jobCard.serviceAdvisorId || "";
  const effectiveAdvisorId = advisors.data?.advisors.some((advisor) => advisor.id === candidateAdvisorId) ? candidateAdvisorId : "";
  const validDiscounts = [partsDiscountPercent, labourDiscountPercent].every((value) => Number.isFinite(value) && value >= 0 && value <= 100);

  const storageCheck = bill?.storage ? storageDecisionSchema.safeParse({ decision: storage.decision, reason: storage.reason ?? "" }) : null;
  const storageErrors =
    storageTried && storageCheck && !storageCheck.success
      ? Object.fromEntries(storageCheck.error.issues.map((issue) => [String(issue.path[0] ?? "decision"), issue.message]))
      : {};

  function selectJobCard(id: string) {
    setStorage({ reason: "" });
    setStorageTried(false);
    setRequestId(crypto.randomUUID());
    setJobCardId(id);
    setServiceAdvisorId("");
    setPartsDiscountPercent(0);
    setLabourDiscountPercent(0);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStorageTried(true);
    if (storageCheck && !storageCheck.success) return;
    if (!bill?.review.canBill || !jobCardId || !effectiveAdvisorId || !bill || preview.isFetching || preview.isError || !validDiscounts || create.isPending) return;
    create.mutate({
      jobCardId,
      consolidateVehicle,
      partsDiscountPercent,
      labourDiscountPercent,
      serviceAdvisorId: effectiveAdvisorId,
      notes: notes.trim() || undefined,
      requestId,
      ...(storageCheck?.success
        ? { storageCharge: storageCheck.data.decision === "ACCEPT" ? { decision: "ACCEPT" as const } : { decision: "REMOVE" as const, reason: storageCheck.data.reason } }
        : {}),
    }, { onSuccess });
  }

  return (
    <form className="grid gap-5" onSubmit={submit} inert={create.isPending}>
      <Field label="Job card ready for billing">
        <select className={inputCls} value={jobCardId} onChange={(event) => selectJobCard(event.target.value)} required>
          <option value="">Select a job card</option>
          {jobCards.data?.jobCards.map((jobCard) => (
            <option key={jobCard.id} value={jobCard.id}>
              {jobCard.jobNumber} - {jobCard.customer ? jobCard.customer.companyName || `${jobCard.customer.firstName} ${jobCard.customer.lastName}` : "Customer missing"}
            </option>
          ))}
        </select>
        {jobCards.isLoading && <span className="text-sm text-muted-foreground">Loading billable job cards...</span>}
        {jobCards.isError && <div role="alert" className="flex items-center gap-2"><span className="text-sm text-destructive">Could not load billable job cards.</span><Button type="button" variant="outline" size="sm" onClick={() => jobCards.refetch()}>Retry</Button></div>}
        {!jobCards.isLoading && !jobCards.isError && jobCards.data?.jobCards.length === 0 && (
          <span className="text-sm text-muted-foreground">No unbilled job cards are ready in this branch. Complete the job card's quality check and mark it Ready before creating a bill. Credit-approved delivered jobs are also eligible.</span>
        )}
      </Field>

      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consolidateVehicle} onChange={event => setConsolidateVehicle(event.target.checked)} />Bill all open job cards for this vehicle on one Warranty invoice. Every job must be ready and belong to this customer and branch.</label>
      {bill && (
        <section className="grid gap-4 border-y py-4" aria-label="Job bill details">
          <div>
            <p className="font-semibold">{bill.jobCards?.map(card => card.jobNumber).join(", ") || bill.jobCard.jobNumber}</p>
            <p className="text-sm text-muted-foreground">
              {bill.jobCard.customer ? bill.jobCard.customer.companyName || `${bill.jobCard.customer.firstName} ${bill.jobCard.customer.lastName}` : "Customer"}
              {bill.jobCard.vehicle?.registrationNumber ? ` - ${bill.jobCard.vehicle.registrationNumber}` : ""}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr><th className="py-2 font-medium">Type</th><th className="py-2 font-medium">Description</th><th className="py-2 text-right font-medium">Qty / hours</th><th className="py-2 text-right font-medium">Rate</th><th className="py-2 text-right font-medium">Amount</th></tr>
              </thead>
              <tbody>
                {bill.lines.map((line, index) => (
                  <tr key={`${line.type}-${index}`} className="border-b last:border-0">
                    <td className="py-2">{line.type === "PART" ? "Part" : line.type === "SERVICE" ? "Service charge" : "Labour"}</td>
                    <td className="py-2">{line.description}</td>
                    <td className="py-2 text-right">{line.quantity}</td>
                    <td className="py-2 text-right">{currency.format(line.rate)}</td>
                    <td className="py-2 text-right">{currency.format(line.amount)}</td>
                  </tr>
                ))}
                {bill.lines.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-muted-foreground">No parts or labour have been recorded.</td></tr>}
              </tbody>
            </table>
          </div>

          <dl className="ml-auto grid w-full max-w-sm grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <dt>Parts</dt><dd className="text-right">{currency.format(bill.totals.partsTotal)}</dd>
            <dt>Parts discount</dt><dd className="text-right">-{currency.format(bill.totals.partsDiscountAmount)}</dd>
            <dt>Labour</dt><dd className="text-right">{currency.format(bill.totals.labourTotal)}</dd>
            <dt>Labour discount</dt><dd className="text-right">-{currency.format(bill.totals.labourDiscountAmount)}</dd>
            <dt>Service charge</dt><dd className="text-right">{currency.format(bill.totals.serviceTotal ?? 0)}</dd>
            <dt>Total VAT</dt><dd className="text-right">{currency.format(bill.totals.vatAmount)}</dd>
            <dt>Round-off</dt><dd className="text-right">{currency.format(bill.totals.roundOff)}</dd>
            <dt className="border-t pt-2 font-semibold">Total</dt><dd className="border-t pt-2 text-right font-semibold">{currency.format(bill.totals.total)}</dd>
          </dl>
        </section>
      )}

      {bill && <section className="grid gap-3 border-y py-4"><h2 className="font-semibold">Approved estimate vs actual charges</h2><p className="text-sm">{bill.review.status}. Comparison is before discounts, VAT and round-off.</p><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th>Work</th><th>Approved qty</th><th>Actual qty</th><th>Approved</th><th>Actual</th><th>Difference</th></tr></thead><tbody>{bill.review.rows.map((row, index) => <tr key={index} className="border-b"><td className="py-2">{row.description}{row.included ? " (included)" : ""}{row.reason && <p className="text-destructive">{row.reason}</p>}</td><td>{row.approvedQuantity}</td><td>{row.actualQuantity}</td><td>{currency.format(row.approvedAmount)}</td><td>{currency.format(row.actualAmount)}</td><td>{currency.format(row.difference)}</td></tr>)}</tbody></table></div>{!bill.review.canBill && <div role="alert" className="text-sm text-destructive">{bill.review.issues.map((issue, index) => <p key={index}>{issue}</p>)}<Link className="underline" href={`/job-cards/${jobCardId}#estimate-approval`}>Review estimate and approval on the job card</Link></div>}</section>}

      {bill && <VatBreakdownTable rows={bill.vatBreakdown}/>}
      {bill?.storage && (
        <StorageChargeDecision proposal={bill.storage} value={storage} errors={storageErrors} disabled={create.isPending} onChange={setStorage} />
      )}
      {jobCardId && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Parts discount (%)">
            <NumberInput min="0" max="100" step="0.01" className={inputCls} disabled={Boolean(bill && !hasParts)} value={partsDiscountPercent} onValueChange={(v) => setPartsDiscountPercent(v ?? 0)} />
          </Field>
          <Field label="Labour discount (%)">
            <NumberInput min="0" max="100" step="0.01" className={inputCls} value={labourDiscountPercent} onValueChange={(v) => setLabourDiscountPercent(v ?? 0)} />
          </Field>
          <Field label="Service advisor">
            <select className={inputCls} value={effectiveAdvisorId} onChange={(event) => setServiceAdvisorId(event.target.value)} required>
              <option value="">Select advisor</option>
              {advisors.data?.advisors.map((advisor) => (
                <option key={advisor.id} value={advisor.id}>{advisor.firstName} {advisor.lastName}</option>
              ))}
            </select>
            {advisors.isLoading && <p className="text-sm text-muted-foreground">Loading advisors...</p>}
            {advisors.isError && <p role="alert" className="text-sm text-destructive">Could not load advisors. <button type="button" onClick={() => advisors.refetch()}>Retry</button></p>}
          </Field>
        </div>
      )}

      {jobCardId && preview.isFetching && <p className="text-sm text-muted-foreground">Recalculating from job-card lines...</p>}
      {jobCardId && preview.isError && <p role="alert" className="text-sm text-destructive">{isAxiosError(preview.error) ? preview.error.response?.data?.message || "Could not calculate the bill preview" : "Could not calculate the bill preview"}</p>}
      <Field label="Notes (optional)">
        <textarea className={inputCls} rows={3} maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </Field>
      <Button type="submit" disabled={!bill?.review.canBill || !bill || preview.isError || !validDiscounts || preview.isFetching || create.isPending || !effectiveAdvisorId}>
        {create.isPending ? "Creating bill..." : "Create job bill"}
      </Button>
    </form>
  );
}
