import { CSI_PERMISSIONS } from "@/features/auth/roles";
import {
  FRAMEWORK_REPORT_PERMISSIONS,
  MONTHLY_REPORT_PERMISSIONS,
} from "@/features/auth/roles";
import { NavGroup, NavItem } from "./type";
import {
  CAMPAIGN_PERMISSIONS,
  CHALLAN_PERMISSIONS,
  INVENTORY_PERMISSIONS,
  JOB_PART_ISSUER_ROLES,
  LABEL_PERMISSIONS,
  PART_SALE_PERMISSIONS,
  STOCK_AUDIT_PERMISSIONS,
  STOCK_TAKE_PERMISSIONS,
  WARRANTY_PERMISSIONS,
} from "./features/auth/roles";

//icons
import {
  LayoutDashboard,
  Wrench,
  Users,
  Bell,
  Car,
  LogOut,
  CircleHelp,
  Package,
  FileText,
  BarChart2,
  UserCog,
  Settings,
  CalendarDays,
  CalendarClock,
  Clock3,
  ClipboardList,
  ClipboardCheck,
  Shield,
  ReceiptText,
  Building2,
  ArrowLeftRight,
  Wallet,
  ListChecks,
  BadgeCheck,
  PackageSearch,
  Ship,
  Truck,
  ShieldAlert,
  Landmark,
  Megaphone,
  ShoppingCart,
  FileBarChart,
  Undo2,
  Fuel,
  RotateCcw,
  FileSearch,
  Database,
  Ban,
  Barcode,
  Repeat2,
  PhoneCall,
  Frown,
  Mail,
  SmilePlus,
  Tags,
} from "lucide-react";

// ─── Nav structure ─────────────────────────────────────────────────────────────
// Every item uses `permissions` — the backend permission strings from
// `server/src/shared/constants/roles.ts`. When a permission is removed
// from the user's role in the DB, the nav item disappears on next page load
// (AuthProvider re-fetches /auth/me → updated permissions[]).

// TODO(issue #96): Parts Reports is absent from this checkout. When its menu,
// page and parts-report API routes are available, gate all three on
// partsreport:read plus each report permission; exclude both store roles.
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Main",
    items: [
      {
        label: "Dashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        permissions: ["dashboard:read"],
      },
      {
        label: "Customers",
        href: "/customers",
        icon: Users,
        permissions: ["customer:read"],
      },
      {
        label: "Vehicles",
        href: "/vehicles",
        icon: Car,
        permissions: ["vehicle:read"],
      },
      {
        label: "Appointments",
        icon: CalendarDays,
        permissions: ["appointment:read", "enquiry:read"],
        children: [
          {
            label: "Service Appointments",
            href: "/appointments",
            icon: CalendarDays,
            permissions: ["appointment:read"],
          },
          {
            label: "Enquiry Appointments",
            href: "/enquiries",
            icon: ClipboardList,
            permissions: ["enquiry:read"],
          },
        ],
      },
    ],
  },
  {
    label: "Workshop",
    permissions: [
      "jobcard:read",
      "pdi:read",
      "repeatjob:read",
      "jobcard:late-reason:update",
      "csc:case:read",
      "csc:master:read",
      CSI_PERMISSIONS.MASTER_READ,
      CSI_PERMISSIONS.CARD_GENERATE,
      CSI_PERMISSIONS.RESPONSE_READ,
      "psf:read",
      "services:read",
      WARRANTY_PERMISSIONS.READ,
      CAMPAIGN_PERMISSIONS.READ,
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
    items: [
      {
        // The technician's home on a phone: assigned jobs by Today, Waiting parts and Done.
        label: "My jobs",
        href: "/my-jobs",
        icon: Wrench,
        roles: ["technician"],
      },
      {
        label: "Job Cards",
        href: "/job-cards",
        icon: ClipboardList,
        permissions: ["jobcard:read"],
      },
      {
        // The store's queue of approved parts to issue to job cards.
        label: "Parts to issue",
        href: "/parts-to-issue",
        icon: PackageSearch,
        roles: JOB_PART_ISSUER_ROLES,
      },
      {
        label: "PDI",
        icon: ClipboardCheck,
        permissions: ["pdi:read"],
        children: [
          {
            label: "PDI Job Cards",
            href: "/pdi",
            icon: ClipboardCheck,
            permissions: ["pdi:read"],
          },
          {
            label: "Open PDI",
            href: "/pdi/new",
            icon: ClipboardList,
            permissions: ["pdi:create"],
          },
          {
            label: "PDI Requisitions",
            href: "/pdi/requisitions",
            icon: Package,
            permissions: ["pdi:read"],
          },
          {
            label: "PDI Returns",
            href: "/pdi/returns",
            icon: Package,
            permissions: ["pdi:read"],
          },
          {
            label: "PDI Labour",
            href: "/pdi/labour-slips",
            icon: ListChecks,
            permissions: ["pdi:read"],
          },
          {
            label: "PDI Bills",
            href: "/pdi/bills",
            icon: FileText,
            permissions: ["pdi:read", "pdi:bill"],
          },
        ],
      },
      {
        label: "Repeat Jobs",
        href: "/repeat-jobs",
        icon: Repeat2,
        permissions: ["repeatjob:read"],
      },
      {
        label: "Late Deliveries",
        icon: CalendarClock,
        permissions: ["jobcard:late-reason:update"],
        children: [
          {
            label: "Promise Date Entry",
            href: "/late-deliveries/date",
            icon: CalendarClock,
            permissions: ["jobcard:late-reason:update"],
          },
          {
            label: "Promise Time Entry",
            href: "/late-deliveries/time",
            icon: Clock3,
            permissions: ["jobcard:late-reason:update"],
          },
        ],
      },
      {
        label: "CSI",
        icon: ListChecks,
        permissions: [CSI_PERMISSIONS.MASTER_READ, CSI_PERMISSIONS.CARD_GENERATE, CSI_PERMISSIONS.RESPONSE_READ, CSI_PERMISSIONS.REPORT, CSI_PERMISSIONS.ATTRIBUTE_REPORT, CSI_PERMISSIONS.CHECKLIST_REPORT],
        children: [
          { label: "CSI report", href: "/reports/csi", icon: ClipboardList, permissions: [CSI_PERMISSIONS.REPORT] },
          { label: "Attribute-wise CSI analysis", href: "/reports/csi-attribute", icon: ClipboardList, permissions: [CSI_PERMISSIONS.ATTRIBUTE_REPORT] },
          { label: "CSI customer checklist", href: "/reports/csi-checklist", icon: ClipboardList, permissions: [CSI_PERMISSIONS.CHECKLIST_REPORT] },
          {
            label: "CSI card responses",
            href: "/csi/response-entry",
            icon: ClipboardList,
            permissions: [CSI_PERMISSIONS.RESPONSE_READ],
          },
          {
            label: "CSI card generation",
            href: "/csi/generate",
            icon: ClipboardCheck,
            permissions: [CSI_PERMISSIONS.CARD_GENERATE],
          },
          {
            label: "CSI attribute master",
            href: "/csi/attributes",
            icon: ListChecks,
            permissions: [CSI_PERMISSIONS.MASTER_READ],
          },
          {
            label: "CSI response master",
            href: "/csi/responses",
            icon: ClipboardList,
            permissions: [CSI_PERMISSIONS.MASTER_READ],
          },
          {
            label: "CSI card master",
            href: "/csi/cards",
            icon: ClipboardCheck,
            permissions: [CSI_PERMISSIONS.MASTER_READ],
          },
        ],
      },
      {
        label: "CSC Follow-up",
        icon: PhoneCall,
        permissions: ["csc:case:read", "csc:master:read"],
        children: [
          { label: "1st Follow-up", href: "/csc/follow-up/first", icon: PhoneCall, permissions: ["csc:case:read"] },
          { label: "2nd Follow-up", href: "/csc/follow-up/second", icon: PhoneCall, permissions: ["csc:case:read"] },
          { label: "Not Visited", href: "/csc/not-visited", icon: CalendarDays, permissions: ["csc:case:read"] },
          { label: "Generate Cases", href: "/csc/generate", icon: ListChecks, permissions: ["csc:case:generate"] },
          { label: "CSC Master", href: "/csc/schedule", icon: Settings, permissions: ["csc:master:read"] },
          { label: "Closure Reasons", href: "/csc/close-reasons", icon: ClipboardList, permissions: ["csc:master:read"] },
        ],
      },
      {
        // Restored: merge 2e0065e (DevPastey ← main, PR #198) dropped this group, added in 70ece80.
        label: "Post-service Follow-up",
        icon: SmilePlus,
        permissions: ["psf:read", "psf:letter"],
        children: [
          { label: "Follow-up Entry", href: "/psf", icon: PhoneCall, permissions: ["psf:read"] },
          { label: "Follow-up List", href: "/reports/psf-followup-list", icon: ListChecks, permissions: ["psf:read"] },
          { label: "Dissatisfied Customers", href: "/reports/psf-dissatisfied", icon: Frown, permissions: ["report:psf-dissatisfied"] },
          { label: "Follow-up Letters", href: "/reports/psf-letter", icon: Mail, permissions: ["psf:letter"] },
          { label: "Mailing List", href: "/reports/psf-mailing-list", icon: Tags, permissions: ["psf:letter"] },
        ],
      },
      {
        label: "Services",
        href: "/services",
        icon: ListChecks,
        permissions: ["services:read"],
      },
      {
        label: "Warranty",
        href: "/warranty",
        icon: BadgeCheck,
        permissions: [WARRANTY_PERMISSIONS.READ],
      },
      {
        label: "Campaigns",
        href: "/campaigns",
        icon: Megaphone,
        permissions: [CAMPAIGN_PERMISSIONS.READ, CAMPAIGN_PERMISSIONS.MANUAL_READ],
      },
      {
        label: "Reports",
        href: "/reports",
        icon: FileText,
        permissions: [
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
      },
    ],
  },
  {
    label: "Operations",
    permissions: [
      INVENTORY_PERMISSIONS.SPAREPART_READ,
      INVENTORY_PERMISSIONS.STOCK_READ,
      INVENTORY_PERMISSIONS.TRANSFER_READ,
      INVENTORY_PERMISSIONS.TRANSFER_CANCEL,
      PART_SALE_PERMISSIONS.READ,
      PART_SALE_PERMISSIONS.ORDER,
      STOCK_TAKE_PERMISSIONS.READ,
      STOCK_AUDIT_PERMISSIONS.READ,
    ],
    // Order set by the user: master, query, sale, purchase, transfer, report, stock take/audit,
    // data management.
    items: [
      {
        label: "Part Master",
        href: "/part-master",
        icon: Package,
        permissions: [
          INVENTORY_PERMISSIONS.SPAREPART_READ,
          INVENTORY_PERMISSIONS.STOCK_READ,
        ],
      },
      {
        label: "Part Query",
        href: "/inventory/part-query",
        icon: PackageSearch,
        permissions: [
          INVENTORY_PERMISSIONS.SPAREPART_READ,
          INVENTORY_PERMISSIONS.STOCK_READ,
        ],
      },
      {
        label: "Part Sale",
        href: "/part-sale/orders",
        icon: ShoppingCart,
        permissions: [PART_SALE_PERMISSIONS.READ, CHALLAN_PERMISSIONS.READ, INVENTORY_PERMISSIONS.TRANSFER_READ],
        children: [
          {
            label: "Customer Orders",
            href: "/part-sale/orders",
            icon: ClipboardList,
            permissions: [PART_SALE_PERMISSIONS.READ],
          },
          {
            label: "Counter Sales",
            href: "/part-sale/counter-sales",
            icon: ReceiptText,
            permissions: [PART_SALE_PERMISSIONS.READ],
          },
          {
            label: "Sale Returns",
            href: "/part-sale/returns",
            icon: Undo2,
            permissions: [PART_SALE_PERMISSIONS.READ],
          },
          {
            label: "Dispatch Challans",
            href: "/part-sale/challans",
            icon: Fuel,
            permissions: [CHALLAN_PERMISSIONS.READ],
          },
          {
            label: "Challan Returns",
            href: "/part-sale/challan-returns",
            icon: RotateCcw,
            permissions: [CHALLAN_PERMISSIONS.READ],
          },
          // Legacy Part Sale menu, supplier side of transfers. Pick List for STN is merged into indent Approve;
          // Case Creation and Packing List cum Gate Pass for STN are made by Dispatch.
          {
            // Own path, not /transfers: a duplicate href made the Transfers link also expand this group.
            label: "Branch Indent From Other Branch",
            href: "/transfers/supply",
            icon: ClipboardList,
            permissions: [INVENTORY_PERMISSIONS.TRANSFER_READ],
          },
          {
            label: "STN",
            href: "/transfers/stn/direct",
            icon: ArrowLeftRight,
            permissions: [INVENTORY_PERMISSIONS.TRANSFER_DISPATCH],
          },
          {
            label: "Dispatch to Branch (cases, packing list)",
            href: "/transfers/stn/dispatch",
            icon: Truck,
            permissions: [INVENTORY_PERMISSIONS.TRANSFER_DISPATCH],
          },
        ],
      },
      {
        // Legacy Part Purchase menu, in its order, with only what is built: Purchase Order Entry is not (no POs
        // since 2009-2013); Branch In Transit and Stock Receipt Note are one STN screen (receive = Generate MRN).
        label: "Part Purchase",
        href: "/parts-reports/stock-levels",
        icon: Truck,
        permissions: [
          INVENTORY_PERMISSIONS.STOCK_READ,
          INVENTORY_PERMISSIONS.STOCK_DISCREPANCY_APPROVE,
          INVENTORY_PERMISSIONS.TRANSFER_READ,
        ],
        children: [
          {
            label: "Re-order Calculation",
            href: "/parts-reports/stock-levels",
            icon: FileBarChart,
            permissions: [INVENTORY_PERMISSIONS.STOCK_READ],
          },
          {
            label: "MIT",
            href: "/inventory/mit",
            icon: Ship,
            permissions: [INVENTORY_PERMISSIONS.STOCK_READ],
          },
          {
            label: "MRN",
            href: "/inventory/mrn",
            icon: Truck,
            permissions: [INVENTORY_PERMISSIONS.STOCK_READ],
          },
          {
            label: "MRN Return",
            href: "/inventory/mrn-returns",
            icon: Undo2,
            permissions: [INVENTORY_PERMISSIONS.STOCK_READ],
          },
          {
            // Upgrade: the legacy S/E Approval button on MIT and Branch In Transit, as one queue.
            label: "Shortage Approvals",
            href: "/inventory/discrepancies",
            icon: ShieldAlert,
            permissions: [INVENTORY_PERMISSIONS.STOCK_DISCREPANCY_APPROVE],
          },
          {
            label: "Branch Indent To Other Branch",
            href: "/transfers/new",
            icon: ArrowLeftRight,
            permissions: [INVENTORY_PERMISSIONS.TRANSFER_CREATE],
          },
          {
            label: "Branch In Transit / SRN",
            href: "/transfers/stn",
            icon: ClipboardCheck,
            permissions: [INVENTORY_PERMISSIONS.TRANSFER_READ],
          },
        ],
      },
      {
        label: "Transfers",
        href: "/transfers",
        icon: ArrowLeftRight,
        permissions: [INVENTORY_PERMISSIONS.TRANSFER_READ],
      },
      {
        label: "Parts Reports",
        href: "/parts-reports",
        icon: FileBarChart,
        // Counter-sale, transfer and stock registers; each report checks its own permission.
        permissions: [
          PART_SALE_PERMISSIONS.READ,
          INVENTORY_PERMISSIONS.TRANSFER_READ,
          INVENTORY_PERMISSIONS.STOCK_READ,
          STOCK_TAKE_PERMISSIONS.READ,
          STOCK_AUDIT_PERMISSIONS.READ,
        ],
      },
      {
        label: "Stock Take/Audit",
        href: "/inventory/stock-taking",
        icon: ClipboardCheck,
        permissions: [STOCK_TAKE_PERMISSIONS.READ, STOCK_AUDIT_PERMISSIONS.READ, LABEL_PERMISSIONS.PRINT],
        children: [
          {
            label: "Stock Taking",
            href: "/inventory/stock-taking",
            icon: ClipboardCheck,
            permissions: [STOCK_TAKE_PERMISSIONS.READ],
          },
          {
            label: "Stock Audit",
            href: "/inventory/stock-audit",
            icon: FileSearch,
            permissions: [STOCK_AUDIT_PERMISSIONS.READ],
          },
          {
            label: "Barcode Labels",
            href: "/inventory/barcode-labels",
            icon: Barcode,
            permissions: [LABEL_PERMISSIONS.PRINT],
          },
        ],
      },
      {
        label: "Data Management",
        href: "/data-management",
        icon: Database,
        permissions: [
          PART_SALE_PERMISSIONS.ORDER,
          INVENTORY_PERMISSIONS.TRANSFER_CANCEL,
          INVENTORY_PERMISSIONS.STOCK_READ,
        ],
        children: [
          {
            label: "CPO Cancellation",
            href: "/data-management/cpo-cancellation",
            icon: Ban,
            permissions: [PART_SALE_PERMISSIONS.ORDER],
          },
          {
            label: "Indent From Branch Cancellation",
            href: "/data-management/indent-inward-cancellation",
            icon: Ban,
            permissions: [INVENTORY_PERMISSIONS.TRANSFER_CANCEL],
          },
          {
            label: "Indent To Branch Cancellation",
            href: "/data-management/indent-outward-cancellation",
            icon: Ban,
            permissions: [INVENTORY_PERMISSIONS.TRANSFER_CANCEL],
          },
          {
            label: "Part List",
            href: "/parts-reports/current-stock",
            icon: FileBarChart,
            permissions: [INVENTORY_PERMISSIONS.STOCK_READ],
          },
        ],
      },
    ],
  },
  {
    label: "Account",
    items: [
      {
        label: "Finance",
        href: "/finance",
        icon: BarChart2,
        permissions: [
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
          "bank:manage",
        ],
        children: [
          {
            label: "Overview",
            href: "/finance",
            icon: BarChart2,
            permissions: [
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
              "bank:manage",
            ],
          },
          {
            label: "Debit Notes",
            href: "/finance/receipts/debit-notes",
            icon: ReceiptText,
            permissions: ["debitnote:read", "debitnote:create"],
          },
          {
            label: "Credit Notes",
            href: "/finance/receipts/credit-notes",
            icon: ReceiptText,
            permissions: ["creditnote:read", "creditnote:create"],
          },
          {
            label: "Update Outstanding",
            href: "/finance/receipts/update-outstanding",
            icon: Wallet,
            permissions: ["outstanding:recalculate"],
          },
          {
            label: "Outstanding Letters",
            href: "/finance/receipts/outstanding-letters",
            icon: Wallet,
            permissions: ["letter:outstanding"],
          },
          {
            label: "Advance Adjustment",
            href: "/finance/receipts/advance-adjustment",
            icon: Wallet,
            permissions: ["receipt:adjust"],
          },
          {
            label: "Banks",
            href: "/finance/banks",
            icon: Landmark,
            permissions: ["bank:manage"],
          },
        ],
      },
      {
        label: "Tally",
        href: "/finance/tally",
        icon: Landmark,
        permissions: ["tally:post", "tally:import"],
      },
      {
        label: "Apply advance",
        href: "/credit-applications",
        icon: Wallet,
        permissions: ["credit:application:create"],
      },
    ],
  },
  {
    label: "Credit Control",
    permissions: ["creditcontrol:view", "creditcontrol:request:approve"],
    items: [{
      label: "Credit Control",
      href: "/credit-control",
      icon: Wallet,
      permissions: ["creditcontrol:view", "creditcontrol:request:approve"],
    }],
  },
  {
    label: "Admin",
    permissions: [
      "branch:read",
      "employee:read",
      "user:read",
      "workshop:read",
      "labour-item:read",
      "role:read",
    ],
    items: [
      {
        label: "Branches",
        href: "/branches",
        icon: Building2,
        permissions: ["branch:read"],
      },
      {
        label: "Employees",
        href: "/employees",
        icon: Users,
        permissions: ["employee:read"],
      },
      {
        label: "Users",
        href: "/users",
        icon: Shield,
        permissions: ["user:read"],
      },
      {
        label: "Technicians",
        href: "/technicians",
        icon: UserCog,
        permissions: ["workshop:read"],
      },
      {
        label: "Labour Catalogue",
        href: "/labour-catalogue",
        icon: ListChecks,
        permissions: ["labour-item:read"],
      },
      {
        label: "Settings",
        href: "/settings",
        icon: Settings,
        permissions: ["role:read"],
      },
    ],
  },
  // No heading: help and log out sit on their own at the bottom, for everyone.
  {
    items: [
      {
        // The staff quick guides, one per role.
        label: "Help",
        href: "/help",
        icon: CircleHelp,
      },
      {
        label: "Log out",
        href: "/logout",
        icon: LogOut,
      },
    ],
  },
];

export const BOTTOM_NAV: NavItem[] = [
  {
    label: "My jobs",
    href: "/my-jobs",
    icon: Wrench,
    roles: ["technician"],
  },
  {
    label: "Home",
    href: "/dashboard",
    icon: LayoutDashboard,
    permissions: ["dashboard:read"],
  },
  {
    label: "Vehicles",
    href: "/vehicles",
    icon: Car,
    permissions: ["vehicle:read"],
  },
  {
    label: "Book",
    href: "/appointments",
    icon: CalendarDays,
    permissions: ["appointment:read"],
  },
  {
    label: "Jobs",
    href: "/job-cards",
    icon: Bell,
    permissions: ["jobcard:read"],
  },
  {
    label: "Settings",
    href: "/settings",
    icon: Settings,
    permissions: ["role:read"],
  },
];

export const SPARKLINES: Record<string, { v: number }[]> = {
  revenue: [
    { v: 1.8 },
    { v: 2.2 },
    { v: 1.9 },
    { v: 3.1 },
    { v: 2.7 },
    { v: 3.4 },
    { v: 3.4 },
  ],
  jobs: [
    { v: 95 },
    { v: 100 },
    { v: 107 },
    { v: 98 },
    { v: 110 },
    { v: 108 },
    { v: 112 },
  ],
  inProgress: [
    { v: 20 },
    { v: 17 },
    { v: 22 },
    { v: 19 },
    { v: 21 },
    { v: 18 },
    { v: 18 },
  ],
  completed: [
    { v: 60 },
    { v: 65 },
    { v: 68 },
    { v: 64 },
    { v: 70 },
    { v: 69 },
    { v: 72 },
  ],
};

// ─── Hero / Landing Static Data ───────────────────────────────────────────────

export const HERO_STATS = [
  { value: "24/7", label: "service updates" },
  { value: "6", label: "clear service stages" },
  { value: "12k+", label: "vehicles supported" },
];

export const HERO_SLIDER_IMAGES = [
  "/bg/hero-1.jpg",
  "/bg/hero-2.jpg",
  "/bg/hero-3.jpg",
  "/bg/hero-5.jpg",
  "/bg/pexels-shvetsa-4315570.jpg",
];
