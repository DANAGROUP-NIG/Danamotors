"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { PageHeader } from "@/components/headers/page-header";

type FinanceCard = {
  title: string;
  href: string;
  description: string;
  /** Shown when the user holds any of these (the same permissions the page itself needs). */
  permissions: string[];
};

/** Grouped and ordered as in the sidebar's Finance menu. */
const FINANCE_SECTIONS: { title: string; cards: FinanceCard[] }[] = [
  {
    title: "Receipts and outstanding",
    cards: [
      {
        title: "Payments",
        href: "/payments",
        description: "Payment transactions and receipts.",
        permissions: ["payment:read"],
      },
      {
        title: "Debit Notes",
        href: "/finance/receipts/debit-notes",
        description: "Record a debit to a party, review it, and cancel eligible notes.",
        permissions: ["debitnote:read", "debitnote:create"],
      },
      {
        title: "Credit Notes",
        href: "/finance/receipts/credit-notes",
        description: "Record a credit to a party, review it, and cancel eligible notes.",
        permissions: ["creditnote:read", "creditnote:create"],
      },
      {
        title: "Update Outstanding",
        href: "/finance/receipts/update-outstanding",
        description: "Compare stored balances with documents, then apply audited repairs.",
        permissions: ["outstanding:recalculate"],
      },
      {
        title: "Outstanding Letters",
        href: "/finance/receipts/outstanding-letters",
        description: "Preview dated balances, save numbered letters, and reprint them.",
        permissions: ["letter:outstanding"],
      },
      {
        title: "Advance Adjustment",
        href: "/finance/receipts/advance-adjustment",
        description: "Apply available receipts and credits to bills and opening debits.",
        permissions: ["receipt:adjust"],
      },
    ],
  },
  {
    title: "Billing",
    cards: [
      {
        title: "Quotations",
        href: "/quotations",
        description: "Service cost estimates awaiting customer approval.",
        permissions: ["jobcard:read"],
      },
      {
        title: "Invoices",
        href: "/invoices",
        description: "Customer invoices for completed services.",
        permissions: ["invoice:read"],
      },
    ],
  },
  {
    title: "Pricing and accounts",
    cards: [
      {
        title: "Mobis Pricing",
        href: "/finance/mobis-pricing",
        description: "The conversion rate for Mobis invoices and price lists, and Mobis price bulletins.",
        permissions: ["mobispricing:manage", "audit:read"],
      },
      {
        title: "Banks",
        href: "/finance/banks",
        description: "Receiving banks and accounts offered on POS, transfer and cheque receipts.",
        permissions: ["bank:manage"],
      },
      {
        title: "Tally",
        href: "/finance/tally",
        description: "Prepare voucher XML, import ledgers, and record confirmed voucher references.",
        permissions: ["tally:post", "tally:import"],
      },
    ],
  },
  {
    title: "Reports",
    cards: [
      {
        title: "Finance Reports",
        href: "/reports",
        description: "Receipt register, debit and credit note registers, party ledger and outstanding.",
        permissions: [
          "financereport:read",
          "report:receipt-register",
          "report:debit-note-register",
          "report:credit-note-register",
          "report:party-ledger",
          "report:party-outstanding",
          "report:party-outstanding-age",
          "report:party-outstanding-bill",
        ],
      },
    ],
  },
];

export function FinancePage() {
  const { hasPermission } = useAuth();
  const sections = FINANCE_SECTIONS.map((section) => ({
    ...section,
    cards: section.cards.filter((card) => card.permissions.some((p) => hasPermission(p))),
  })).filter((section) => section.cards.length > 0);

  return (
    <div className="flex flex-col gap-6 p-4 lg:p-6">
      <PageHeader title="Finance" description="Receipts, notes and outstanding, billing, Mobis pricing, Tally and finance reports." />
      {sections.length === 0 && <p className="text-sm text-muted-foreground">You do not have access to any finance screen.</p>}
      {sections.map((section) => (
        <section key={section.title} className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{section.title}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {section.cards.map(({ title, href, description }) => (
              <Link
                key={title}
                href={href}
                className="group flex flex-col rounded-xl border border-border bg-card p-5 shadow-sm transition hover:border-primary/30 hover:shadow-md"
              >
                <p className="font-semibold text-foreground group-hover:text-primary">{title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{description}</p>
                <span className="mt-auto flex items-center gap-1 pt-4 text-sm font-semibold text-primary">
                  Open <ArrowRight aria-hidden className="size-4" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
