"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { formatMoney } from "@/lib/format";
import { apiErrorMessage } from "@/features/warranty/lib/warranty-format";
import {
  useDecideEstimateReview,
  type ReviewDiscount,
} from "../../hooks/use-job-estimate";
import { fromKobo, percentOf, toKobo } from "../../lib/estimate.logic";
import type { JobEstimateStep } from "../../types/job-estimate.types";

const labels = {
  DRAFT: "Draft",
  ESTIMATE_PENDING_APPROVAL: "Awaiting branch approval",
  ESTIMATE_APPROVED: "Branch approved",
  ESTIMATE_REJECTED: "Returned for changes",
} as const;

export function BranchEstimateReview({
  step,
  readOnly = false,
}: {
  step: JobEstimateStep;
  readOnly?: boolean;
}) {
  const estimate = step.estimate;
  const decision = useDecideEstimateReview(step.jobCardId);
  const [discounts, setDiscounts] = useState<Record<string, ReviewDiscount>>(
    {},
  );
  const [rejecting, setRejecting] = useState(false);
  const [remark, setRemark] = useState("");
  const [failure, setFailure] = useState("");
  if (!estimate?.reviewStatus || estimate.reviewStatus === "LEGACY")
    return null;
  const editable = !readOnly && step.access.canReview;
  const showPrices = editable || estimate.reviewStatus === "ESTIMATE_APPROVED";
  const buckets = new Map<number, number>();
  const rows = estimate.lines.map((line) => {
    const gross = toKobo(line.grossAmount ?? line.amount);
    const draft = discounts[line.id];
    const valid = !draft?.value || /^\d{1,14}(?:\.\d{1,2})?$/.test(draft.value);
    const value = valid && draft?.value ? toKobo(draft.value) : 0;
    const invalid =
      !valid || (draft?.type === "PERCENTAGE" ? value > 10000 : value > gross);
    const discount =
      editable && draft
        ? invalid
          ? 0
          : draft?.type === "PERCENTAGE"
            ? percentOf(gross, value)
            : value
        : toKobo(line.discountAmount ?? "0");
    const net = gross - discount;
    const rate =
      line.payer === "CUSTOMER" ? toKobo(line.vatRate ?? estimate.vatRate) : 0;
    const previous = buckets.get(rate) ?? 0;
    buckets.set(rate, previous + net);
    const vat =
      !editable && line.vatAmount != null
        ? toKobo(line.vatAmount)
        : percentOf(previous + net, rate) - percentOf(previous, rate);
    const canDiscount =
      !line.carriedOver &&
      !line.includedInService &&
      ["PART", "SERVICE", "LABOUR"].includes(line.type);
    return { line, gross, discount, net, vat, invalid, canDiscount, draft };
  });
  const sum = (key: "net" | "vat") =>
    rows.reduce(
      (total, row) => total + (row.line.payer === "CUSTOMER" ? row[key] : 0),
      0,
    );
  const money = (kobo: number) => formatMoney(fromKobo(kobo));
  function edit(lineId: string, type: ReviewDiscount["type"], value: string) {
    setDiscounts((current) => ({
      ...current,
      [lineId]: { lineId, type, value },
    }));
  }
  async function save(action: "approve" | "reject") {
    if (!estimate || decision.isPending) return;
    setFailure("");
    if (action === "reject" && !remark.trim()) {
      setFailure("Enter a rejection remark");
      return;
    }
    const identity = { estimateId: estimate.id, updatedAt: estimate.updatedAt };
    try {
      await decision.mutateAsync(
        action === "reject"
          ? { ...identity, action, remark: remark.trim() }
          : {
              ...identity,
              action,
              discounts: Object.values(discounts).filter(
                (discount) => discount.value,
              ),
            },
      );
    } catch (error) {
      setFailure(
        apiErrorMessage(error, "The review could not be saved. Try again."),
      );
    }
  }
  return (
    <section
      className="space-y-3 rounded-lg border border-border bg-card p-4"
      aria-label="Branch estimate approval"
    >
      <h3 className="text-sm font-semibold">
        {labels[estimate.reviewStatus]}
        {estimate.reviewRevision
          ? ` (revision ${estimate.reviewRevision})`
          : ""}
      </h3>
      {estimate.rejectionRemark && (
        <p className="break-words text-sm">{estimate.rejectionRemark}</p>
      )}
      {showPrices &&
        rows.map(
          ({
            line,
            gross,
            discount,
            net,
            vat,
            invalid,
            canDiscount,
            draft,
          }) => (
            <div
              key={line.id}
              className="grid gap-2 rounded-md border border-border p-3"
            >
              <p className="break-words text-sm font-medium">
                {line.description}
              </p>
              {editable && canDiscount && (
                <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                  <Field label="Discount type">
                    <select
                      className={inputCls}
                      value={draft?.type ?? "PERCENTAGE"}
                      disabled={decision.isPending}
                      onChange={(event) =>
                        edit(
                          line.id,
                          event.target.value === "VALUE"
                            ? "VALUE"
                            : "PERCENTAGE",
                          draft?.value ?? "",
                        )
                      }
                    >
                      <option value="PERCENTAGE">Percentage</option>
                      <option value="VALUE">Fixed value</option>
                    </select>
                  </Field>
                  <Field
                    label={
                      line.type === "PART"
                        ? "Part discount"
                        : "Service discount"
                    }
                    error={
                      invalid
                        ? "Enter a percentage from 0 to 100 or a value up to the line amount"
                        : undefined
                    }
                  >
                    <input
                      className={inputCls}
                      value={draft?.value ?? ""}
                      inputMode="decimal"
                      aria-invalid={invalid}
                      disabled={decision.isPending}
                      onChange={(event) =>
                        edit(
                          line.id,
                          draft?.type ?? "PERCENTAGE",
                          event.target.value,
                        )
                      }
                    />
                  </Field>
                </div>
              )}
              <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums sm:grid-cols-5">
                {(
                  [
                    ["Gross", gross],
                    ["Discount", discount],
                    ["Net", net],
                    ["VAT", vat],
                    ["Total", net + vat],
                  ] as const
                ).map(([label, amount]) => (
                  <div key={label} className="min-w-0 text-right">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="break-words">{money(amount)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ),
        )}
      {showPrices && (
        <p
          className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-sm tabular-nums"
          aria-live="polite"
        >
          <span>Customer subtotal {money(sum("net"))}</span>
          <span>VAT {money(sum("vat"))}</span>
          <span>Customer total {money(sum("net") + sum("vat"))}</span>
        </p>
      )}
      {editable && (
        <>
          {rejecting && (
            <Field label="Rejection remark" required>
              <textarea
                className={`${inputCls} h-auto py-2`}
                rows={3}
                maxLength={1000}
                value={remark}
                onChange={(event) => setRemark(event.target.value)}
                disabled={decision.isPending}
                aria-invalid={
                  failure === "Enter a rejection remark" && !remark.trim()
                }
              />
            </Field>
          )}
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {rejecting && (
              <Button
                type="button"
                variant="outline"
                disabled={decision.isPending}
                onClick={() => {
                  setRejecting(false);
                  setFailure("");
                }}
              >
                Cancel rejection
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={decision.isPending}
              onClick={() =>
                rejecting ? void save("reject") : setRejecting(true)
              }
            >
              {decision.isPending
                ? "Saving review"
                : rejecting
                  ? "Confirm rejection"
                  : "Reject estimate"}
            </Button>
            {!rejecting && (
              <Button
                type="button"
                disabled={decision.isPending || rows.some((row) => row.invalid)}
                onClick={() => void save("approve")}
              >
                Approve estimate
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
