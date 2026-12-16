"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { useSimilarParts } from "../hooks/use-parts";
import type { SimilarPart } from "../types/inventory.types";
import { PartSourceBadge } from "./PartNumber";

/**
 * Shown under a part number field when Part Master already holds the number in another form: the same
 * letters and digits with different spaces, hyphens, case or a hidden character ("0K566 12121" and
 * "0K56612121"). Legacy took both and split the stock between them; here the user must either use the
 * existing part or confirm this is a different one (some are, e.g. two tyre brands of one size).
 */
export function SimilarPartsList({
  similar,
  confirmed,
  onConfirmedChange,
  partNumber,
}: {
  similar: SimilarPart[];
  confirmed: boolean;
  onConfirmedChange?: (confirmed: boolean) => void;
  partNumber?: string;
}) {
  if (!similar.length) return null;
  return (
    <div role="alert" className="grid gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="flex items-start gap-2 font-medium">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span>
          Part Master already has {similar.length === 1 ? "this part" : "these parts"} with the same letters and digits
          {partNumber ? ` as ${partNumber}` : ""}, differing only by spaces, hyphens, case or hidden characters:
        </span>
      </p>
      <ul className="ml-6 grid gap-1">
        {similar.map((p) => (
          <li key={p.id}>
            <Link
              href={`/part-master/${p.id}`}
              target="_blank"
              className="font-mono font-medium text-primary underline-offset-2 hover:underline"
            >
              {p.partNumber}
            </Link>
            <PartSourceBadge flag={p.partFlag} />{" "}
            <span className="text-amber-800">
              {p.name}
              {p.partFlag ? ` · flag ${p.partFlag}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="ml-6 text-amber-800">If it is the same part, use the existing record instead of creating another.</p>
      {onConfirmedChange && (
        <label className="ml-6 flex items-center gap-2 font-medium">
          <input type="checkbox" checked={confirmed} onChange={(e) => onConfirmedChange(e.target.checked)} />
          It is a different part; save it anyway
        </label>
      )}
    </div>
  );
}

/**
 * Looks the typed number up as the user types and shows {@link SimilarPartsList}. Returns nothing while
 * there is no match. `blocking` tells the form to hold the save until the user confirms.
 */
export function SimilarPartsWarning({
  partNumber,
  excludeId,
  enabled = true,
  confirmed,
  onConfirmedChange,
}: {
  partNumber: string;
  excludeId?: string | null;
  enabled?: boolean;
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
}) {
  const { data } = useSimilarParts(partNumber, excludeId, enabled);
  if (!enabled || !data?.length) return null;
  return <SimilarPartsList similar={data} confirmed={confirmed} onConfirmedChange={onConfirmedChange} />;
}

/** True while the typed number has a similar part and the user has not confirmed it is different. */
export function useSimilarPartsBlocking(partNumber: string, excludeId: string | null | undefined, enabled: boolean, confirmed: boolean) {
  const { data } = useSimilarParts(partNumber, excludeId, enabled);
  return enabled && !!data?.length && !confirmed;
}
