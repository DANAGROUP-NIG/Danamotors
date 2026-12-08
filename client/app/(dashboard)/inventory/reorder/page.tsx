"use client";

import { PartsReportView } from "@/features/parts-reports";

/** Legacy Part Purchase → ReOrder Calculation: the Minimum / Maximum Level report, opened on the re-order formula. */
export default function Page() {
  return <PartsReportView kind="stock-levels" title="Re-order Calculation" defaultOption="REORDER" />;
}
