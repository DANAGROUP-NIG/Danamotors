import { cn } from "@/lib/utils";
import { partSourceBadge, partSourceLabel } from "../lib/part-codes";

/**
 * The source of a part record as a small label ("Local", "Used"…), beside its number. A source record carries its main
 * part's real number, so this label is what tells it apart on screen. Nothing for Mobis (O) parts.
 * Internal screens only, and left off printouts unless `print` is set (internal store prints such as count sheets):
 * customer documents (bills, estimates, invoices, quotations, the portal) never show a part's source.
 */
export function PartSourceBadge({ flag, print = false, className }: { flag?: string | null; print?: boolean; className?: string }) {
  const badge = partSourceBadge(flag);
  if (!badge) return null;
  return (
    <span
      title={partSourceLabel(flag)}
      className={cn(
        "ml-1.5 inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1 align-middle font-sans text-[10px] font-semibold uppercase leading-4 tracking-wide text-amber-800",
        print ? "print:border-slate-400 print:bg-transparent print:text-slate-700" : "print:hidden",
        className,
      )}
    >
      {badge}
    </span>
  );
}

/** A part number with its source label (see PartSourceBadge). Internal screens only. */
export function PartNumber({
  partNumber,
  flag,
  print = false,
  className,
}: {
  partNumber: string | null | undefined;
  flag?: string | null;
  print?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("whitespace-nowrap", className)}>
      {partNumber}
      <PartSourceBadge flag={flag} print={print} />
    </span>
  );
}
