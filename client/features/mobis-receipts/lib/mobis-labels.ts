import type { StatusTone } from "@/components/ui/table-components/StatusBadge";
import { formatDate } from "@/lib/format";
import type { MitStatus, ReceivedMode } from "../types/mobis.types";

export const MIT_STATUS_LABELS: Record<MitStatus, string> = {
  IN_TRANSIT: "Awaiting MRN",
  VERIFIED: "Verified",
  PARTIALLY_RECEIVED: "Partly received",
  RECEIVED: "Received (MRN posted)",
  CANCELLED: "Cancelled",
};

export const MIT_STATUS_TONES: Record<MitStatus, StatusTone> = {
  IN_TRANSIT: "amber",
  VERIFIED: "blue",
  PARTIALLY_RECEIVED: "orange",
  RECEIVED: "emerald",
  CANCELLED: "gray",
};

// Legacy MIT "Received mode" codes: 1 sea, 2 air (AWB), 3 courier (DHL, the most used); road kept.
export const RECEIVED_MODE_LABELS: Record<ReceivedMode, string> = {
  COURIER: "Courier",
  AIR: "Air",
  SEA: "Ship",
  ROAD: "Road",
};

/**
 * Vendor price with two decimals (the invoice currency). Prices and values are left out of the response
 * for users without sparepart:cost:read, so a missing value shows a dash instead of breaking the page.
 */
export const fmtPrice = (n?: number | null) =>
  n == null || !Number.isFinite(n) ? "—" : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtNaira = (n?: number | null) => (n == null || !Number.isFinite(n) ? "—" : `₦${fmtPrice(n)}`);
/** The app's shared date format ("30 Nov 2026", Lagos time); "—" when there is no date. */
export const fmtDate = (iso?: string | null) => (iso ? formatDate(iso) : "—");

/** The Central Parts Department receives Mobis stock; it is ticked as the central store in Branch Master. */
/** An MIT's vendor as people read it: "Mobis" for Mobis (and for MITs with no vendor recorded), else its name. */
export const mitVendorName = (vendor?: string | null) => (!vendor || /\bmobis\b/i.test(vendor) ? "Mobis" : vendor);

export function isCpd(branch: { isCentralStore?: boolean }) {
  return !!branch.isCentralStore;
}
