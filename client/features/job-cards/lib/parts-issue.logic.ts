import type { PartToIssue } from "../types/parts-issue.types";

/** What the store issues by default: what is still to issue, as far as the stock at the branch allows. */
export function defaultIssueQuantity(part: Pick<PartToIssue, "outstanding" | "available">): number {
  return Math.max(0, Math.min(Math.ceil(part.outstanding), part.available));
}

/** Why a quantity cannot be issued, naming the fix; null when it can. */
export function issueQuantityProblem(part: Pick<PartToIssue, "outstanding" | "available">, quantity: number | null): string | null {
  if (quantity === null || quantity === 0) return null;
  if (!Number.isInteger(quantity) || quantity < 0) return "Enter a whole number of 0 or more.";
  if (quantity > part.available) return part.available ? `Only ${part.available} in stock at this branch. Issue ${part.available} or fewer.` : "None in stock at this branch. Receive the part first.";
  if (quantity > Math.ceil(part.outstanding)) return `The job needs ${Math.ceil(part.outstanding)}. Issue that many or fewer.`;
  return null;
}

/** The lines to issue for one job, or the reason the button is disabled. */
export function issuePlan(parts: PartToIssue[], quantities: Record<string, number | null>) {
  const lines = parts.flatMap((part) => {
    const quantity = quantities[part.sparePartId] ?? defaultIssueQuantity(part);
    return quantity > 0 ? [{ part, quantity }] : [];
  });
  const invalid = parts.some((part) => issueQuantityProblem(part, quantities[part.sparePartId] ?? defaultIssueQuantity(part)));
  const blocked = invalid ? "Correct the quantities marked in red." : lines.length ? null : "Nothing to issue: no part has stock, or every quantity is 0.";
  return { lines, blocked };
}
