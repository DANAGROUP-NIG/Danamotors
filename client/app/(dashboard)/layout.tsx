"use client";
import { CSI_PERMISSIONS } from "@/features/auth/roles";
import { useState } from "react";
import { usePathname } from 'next/navigation';

//components
import SideNav from "@/components/nagivation/SideNav";
import MainHeader from "@/components/headers/MainHeader";
import MobileNav from "@/components/nagivation/MobileNav";
import { RouteGuard } from "@/components/ui/RouteGuard";

//constants
import { NAV_GROUPS } from "@/constant";
import { useAuth } from "@/features/auth/hooks/use-auth";
import {
  CAMPAIGN_PERMISSIONS,
  INVENTORY_PERMISSIONS,
  LABEL_PERMISSIONS,
  PART_SALE_PERMISSIONS,
  STOCK_AUDIT_PERMISSIONS,
  STOCK_TAKE_PERMISSIONS,
  WARRANTY_PERMISSIONS,
} from "@/features/auth/roles";

import {
  FRAMEWORK_REPORT_PERMISSIONS,
  MONTHLY_REPORT_PERMISSIONS,
} from "@/features/auth/roles";
import { MONTHLY_REPORTS } from "@/features/reports/monthly-config";
import { REPORT_CONFIGS } from "@/features/reports/configs";

const ROUTE_PERMISSIONS: Record<string, string[]> = {
  "/dashboard": ["dashboard:read"],
  "/customers": ["customer:read"],
  "/vehicles": ["vehicle:read"],
  "/appointments": ["appointment:read"],
  "/enquiries": ["enquiry:read"],
  "/users": ["user:read"],
  "/branches": ["branch:read"],
  "/job-cards/new": ["jobcard:create"],
  "/job-cards": ["jobcard:read"],
  "/parts-to-issue": ["partissuance:create"],
  "/repeat-jobs": ["repeatjob:read"],
  "/late-deliveries": ["jobcard:late-reason:update"],
  "/psf": ["psf:read"],
  // CSC: the more specific paths first (the guard uses the first prefix that matches).
  "/csc/generate": ["csc:case:generate"],
  "/csc/schedule": ["csc:master:read"],
  "/csc/close-reasons": ["csc:master:read"],
  "/csc/follow-up": ["csc:case:read"],
  "/csc/not-visited": ["csc:case:read"],
  "/csc": ["csc:case:read"],
  "/csi/generate": [CSI_PERMISSIONS.CARD_GENERATE],
  "/csi/response-entry": [CSI_PERMISSIONS.RESPONSE_READ],
  "/csi": [CSI_PERMISSIONS.MASTER_READ],
  "/invoices": ["invoice:read"],
  "/labour-catalogue": ["labour-item:read"],
  "/inspections": ["inspection:read"],
  "/technicians": ["workshop:read"],
  "/inventory/part-query": [INVENTORY_PERMISSIONS.STOCK_READ],
  "/inventory/barcode-labels": [LABEL_PERMISSIONS.PRINT],
  "/inventory/mit/new": [INVENTORY_PERMISSIONS.STOCK_UPDATE],
  "/inventory/mit": [INVENTORY_PERMISSIONS.STOCK_READ],
  "/inventory/mrn-returns": [INVENTORY_PERMISSIONS.STOCK_READ],
  "/inventory/reorder": [INVENTORY_PERMISSIONS.STOCK_READ],
  "/inventory/mrn/new": [INVENTORY_PERMISSIONS.STOCK_UPDATE],
  "/inventory/mrn": [INVENTORY_PERMISSIONS.STOCK_READ],
  "/inventory/stock-taking": [STOCK_TAKE_PERMISSIONS.READ],
  "/inventory/stock-audit": [STOCK_AUDIT_PERMISSIONS.READ],
  "/part-master": [
    INVENTORY_PERMISSIONS.SPAREPART_READ,
    INVENTORY_PERMISSIONS.STOCK_READ,
  ],
  "/inventory/": [
    INVENTORY_PERMISSIONS.SPAREPART_READ,
    INVENTORY_PERMISSIONS.STOCK_READ,
  ],
  // More specific paths must come first: the guard uses the first prefix that matches.
  "/transfers/new": [INVENTORY_PERMISSIONS.TRANSFER_CREATE],
  "/transfers": [INVENTORY_PERMISSIONS.TRANSFER_READ],
  "/data-management/cpo-cancellation": [PART_SALE_PERMISSIONS.ORDER],
  "/data-management/indent-": [INVENTORY_PERMISSIONS.TRANSFER_CANCEL],
  "/data-management": [
    PART_SALE_PERMISSIONS.ORDER,
    INVENTORY_PERMISSIONS.TRANSFER_CANCEL,
    INVENTORY_PERMISSIONS.STOCK_READ,
  ],
  "/purchase-requests": [INVENTORY_PERMISSIONS.PURCHASEREQUEST_READ],
  "/purchasing": ["invoice:read", "payment:read"],
  "/finance/receipts/update-outstanding": ["outstanding:recalculate"],
  "/finance/receipts/outstanding-letters": ["letter:outstanding"],
  "/finance/receipts/debit-notes": ["debitnote:read", "debitnote:create"],
  "/finance/receipts/credit-notes": ["creditnote:read", "creditnote:create"],
  "/finance/receipts/advance-adjustment": ["receipt:adjust"],
  "/finance/tally": ["tally:post", "tally:import"],
  "/finance/mobis-pricing": ["mobispricing:manage", "audit:read"],
  "/finance/banks": ["bank:manage"],
  // The Finance overview opens for anyone who can use one of its cards.
  "/finance": [
    "mobispricing:manage",
    "bank:manage",
    "audit:read",
    "tally:post",
    "tally:import",
    "invoice:read",
    "payment:read",
    "receipt:create",
    "receipt:adjust",
    "outstanding:recalculate",
    "letter:outstanding",
    "debitnote:read",
    "creditnote:read",
    "debitnote:create",
    "creditnote:create",
  ],
  "/credit-control": ["creditcontrol:view", "creditcontrol:approve", "creditcontrol:request:raise"],
  "/apply-advance": ["credit:application:create"],
  "/credit-applications": ["credit:application:create"],
  "/reports/billing-settings": ["role:permission:update"],
  "/reports/corporate-groups": ["corporate:manage"],
  ...Object.fromEntries(
    MONTHLY_REPORTS.map((r) => ["/reports/" + r.slug, ["report:" + r.slug]]),
  ),
  ...Object.fromEntries(
    REPORT_CONFIGS.map((r) => ["/reports/" + r.slug, [r.permission]]),
  ),
  "/reports/finance/receipt-register": ["report:receipt-register"],
  "/reports/finance/debit-note-register": ["report:debit-note-register"],
  "/reports/finance/credit-note-register": ["report:credit-note-register"],
  "/reports/finance/party-ledger": ["report:party-ledger"],
  "/reports/finance/party-outstanding-age": ["report:party-outstanding-age"],
  "/reports/finance/party-outstanding-bill": ["report:party-outstanding-bill"],
  "/reports/finance/party-outstanding": ["report:party-outstanding"],
  "/reports": [
    ...MONTHLY_REPORT_PERMISSIONS,
    ...FRAMEWORK_REPORT_PERMISSIONS,
    "corporate:manage",
    "financereport:read",
    "report:receipt-register",
    "report:party-ledger",
    "report:party-outstanding",
    "report:party-outstanding-age",
    "report:party-outstanding-bill",
    "report:debit-note-register",
    "report:credit-note-register",
  ],
  "/payments": ["payment:read"],
  "/quotations": ["jobcard:read"],
  "/services": ["services:read"],
  "/warranty/settings": [WARRANTY_PERMISSIONS.SETTINGS],
  "/warranty": [WARRANTY_PERMISSIONS.READ],
  "/campaigns/new": [CAMPAIGN_PERMISSIONS.CREATE],
  "/campaigns": [CAMPAIGN_PERMISSIONS.READ, CAMPAIGN_PERMISSIONS.MANUAL_READ],
  "/settings/party-reports": ["role:read", "report:party-outstanding-age"],
  "/settings/mobis-catalogue": [INVENTORY_PERMISSIONS.SPAREPART_READ],
  "/settings": ["role:read"],
};

// ─── Layout ───────────────────────────────────────────────────────────────────

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // // Mobile drawer state
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();
  const printView = pathname.endsWith("/print");
  const { user, hasPermission } = useAuth();
  const role = user?.role?.toLowerCase();
  const navGroups = NAV_GROUPS.flatMap(group => {
    if (!group.items.some(item => item.href === "/credit-control")) return [group];
    if (role === "vp") return [{
      ...group, label: undefined, items: group.items.map(item => ({ ...item, label: "Credit approvals" })),
    }];
    return (hasPermission("creditcontrol:view") || hasPermission("creditcontrol:approve")) ? [group] : [];
  });
  const csiDeniedMessage = pathname.startsWith('/csi') || pathname.startsWith('/reports/csi')
    ? 'You do not have permission to open this CSI screen. Ask your service manager to review your CSI access.'
    : undefined;

  return (
    // Printing: the page content alone, on white, flowing over as many pages as it needs.
    <div data-print-view={printView || undefined} className="flex h-screen overflow-hidden bg-dashboard print:block print:h-auto print:overflow-visible print:bg-white">
      {/* ── Mobile backdrop ─────────────────────────────────────────── */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ── Sidebar ─────────────────────────────────────────────────── */}
      <div className="contents print:hidden">
        <SideNav
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          navGroups={navGroups}
        />
      </div>

      {/* ── Right column ────────────────────────────────────────────── */}
      <div
        className="flex min-w-0 flex-1 flex-col overflow-hidden bg-inherit text-foreground print:block print:overflow-visible print:bg-white"
      >
        {/* ── Top header ──────────────────────────────────────────── */}
        <div className="contents print:hidden">
          <MainHeader setSidebarOpen={setSidebarOpen} printView={printView} />
        </div>

        {/* ── Page content ────────────────────────────────────────── */}
        {/* "relative": absolutely placed children (screen reader labels, for example) stay inside this
            scrolling box. Without it they are placed against the whole page and give it a second scrollbar. */}
        <main
          className="relative flex-1 overflow-y-auto print:overflow-visible"
          id="main-content"
        >
          <RouteGuard routePermissions={ROUTE_PERMISSIONS} deniedMessage={csiDeniedMessage}>
            {children}
          </RouteGuard>
        </main>

        {/* ── Mobile bottom nav ───────────────────────────────────── */}
        <div className="contents print:hidden">
          <MobileNav />
        </div>
      </div>
    </div>
  );
}
