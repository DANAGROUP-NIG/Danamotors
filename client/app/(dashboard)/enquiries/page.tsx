"use client";

import { useState } from "react";
import { Download, FileSpreadsheet, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/headers/page-header";
import { Button } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { ActionMenuItem } from "@/components/ui/ActionMenuItem";
import { useBranchStore } from "@/store/branch.store";
import { getEnquiriesRequest } from "@/features/enquiry/api/enquiry.api";
import { downloadCsv, downloadExcel } from "@/lib/table-actions";
import type { Enquiry } from "@/features/enquiry/types/enquiry.types";
import { EnquiriesTable } from "@/features/enquiry/components/EnquiriesTable";
import { formatDate as sharedFormatDate } from "@/lib/format";

type ExportableEnquiryRow = Record<string, string | number | boolean | null | undefined>;

function formatDate(value: string | null | undefined): string {
  if (!value) return "";
  return sharedFormatDate(value);
}

function vehicleLabel(e: Enquiry): string {
  const parts = [e.vehicleMake, e.vehicleModel, e.vehicleRegNumber].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "";
}

function exportColumns() {
  return [
    { key: "id", label: "ID" },
    { key: "customer", label: "Customer" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
    { key: "vehicle", label: "Vehicle" },
    { key: "preferredDate", label: "Preferred Date" },
    { key: "status", label: "Status" },
    { key: "branch", label: "Branch" },
    { key: "serviceDescription", label: "Service Description" },
    { key: "submittedAt", label: "Submitted" },
  ];
}

function toExportableRow(e: Enquiry): ExportableEnquiryRow {
  return {
    id: e.id,
    customer: `${e.firstName} ${e.lastName}`.trim(),
    email: e.email ?? "",
    phone: e.phoneNumber,
    vehicle: vehicleLabel(e),
    preferredDate: formatDate(e.preferredDate),
    status: e.status,
    branch: e.branch.name,
    serviceDescription: e.serviceDescription,
    submittedAt: formatDate(e.createdAt),
  };
}

/** The list endpoint returns at most 100 rows a page, so an export walks every page. */
async function fetchAllEnquiries(branchId: string): Promise<Enquiry[]> {
  const rows: Enquiry[] = [];
  for (let page = 1; ; page += 1) {
    const data = await getEnquiriesRequest({ branchId, page, limit: 100 });
    rows.push(...data.enquiries);
    if (page >= data.meta.totalPages) return rows;
  }
}

export default function EnquiriesPage() {
  const activeBranch = useBranchStore((s) => s.activeBranch);
  const branchId = activeBranch?.id;
  const [exporting, setExporting] = useState(false);

  async function handleExport(kind: "csv" | "excel") {
    if (!branchId || exporting) return;
    setExporting(true);
    try {
      const enquiries = await fetchAllEnquiries(branchId);
      if (!enquiries.length) {
        toast.info(`There are no enquiries for ${activeBranch?.name ?? "this branch"} to export.`);
        return;
      }
      const rows = enquiries.map(toExportableRow);
      const branchSlug = (activeBranch?.name ?? "all").replace(/\s+/g, "-").toLowerCase();
      const filename = `enquiries-${branchSlug}-${new Date().toISOString().split("T")[0]}`;
      if (kind === "csv") downloadCsv(filename, rows, exportColumns());
      else downloadExcel(filename, rows, exportColumns());
    } catch {
      toast.error("The enquiries could not be exported. Check your connection and try again.");
    } finally {
      setExporting(false);
    }
  }

  const exportDisabled = !branchId || exporting;

  return (
    <div className="space-y-6 p-4 lg:p-6">
      <PageHeader
        title="Enquiry Queue"
        description="Open enquiries awaiting review."
        actions={
          <ActionMenu
            trigger={
              <Button
                variant="outline"
                size="sm"
                disabled={exportDisabled}
                className="h-9 gap-1.5"
              >
                {exporting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
                {exporting ? "Exporting" : "Export"}
              </Button>
            }
          >
            <ActionMenuItem
              icon={<Download className="size-4" />}
              onClick={() => void handleExport("csv")}
            >
              Export CSV
            </ActionMenuItem>
            <ActionMenuItem
              icon={<FileSpreadsheet className="size-4" />}
              onClick={() => void handleExport("excel")}
            >
              Export Excel
            </ActionMenuItem>
          </ActionMenu>
        }
      />
      <EnquiriesTable />
    </div>
  );
}
