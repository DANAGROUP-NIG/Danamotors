"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  Ban,
  CheckCircle,
  ChevronDown,
  Clock,
  Download,
  Eye,
  FileText,
  FileSpreadsheet,
  History,
  Link2,
  PackageCheck,
  Plus,
  Send,
  Truck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { useListBranchId } from "@/features/branches/hooks/use-list-branch";
import { DataTable, Column } from "@/components/ui/table-components/DataTable";
import { DataTableToolbar } from "@/components/ui/table-components/DataTableToolbar";
import { DataTableFilterChips } from "@/components/ui/table-components/DataTableFilterChips";
import { DataTableRowActions } from "@/components/ui/table-components/DataTableRowActions";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { ActionMenuItem } from "@/components/ui/ActionMenuItem";
import { PageHeader } from "@/components/headers/page-header";
import { copyToClipboard, downloadCsv, downloadExcel } from "@/lib/table-actions";
import { useIndents } from "../hooks/use-indents";
import { useSubmitIndent } from "../hooks/use-indent-mutations";
import { useIndentAbilities } from "../hooks/use-indent-abilities";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { INVENTORY_PERMISSIONS } from "@/features/auth/roles";
import {
  INDENT_FILTER_STATUSES,
  INDENT_STATUS_LABELS,
  INDENT_STATUS_TONES,
  personName,
} from "../lib/indent-status";
import { formatDateTime } from "@/lib/format";
import type { IndentListItem, IndentStatus } from "../types/indent.types";

const PAGE_SIZE = 10;

/** How long a submitted indent has waited for the supplier: "Waiting 3 h", "Waiting 2 days". */
function waitingFor(since: string, now: number) {
  const hours = Math.max(0, Math.floor((now - new Date(since).getTime()) / 3_600_000));
  if (hours < 1) return { label: "Just arrived", days: 0 };
  if (hours < 24) return { label: `Waiting ${hours} h`, days: 0 };
  const days = Math.floor(hours / 24);
  return { label: `Waiting ${days} ${days === 1 ? "day" : "days"}`, days };
}

const STATUS_FILTER_OPTIONS = [
  { label: "All statuses", value: "" },
  ...INDENT_FILTER_STATUSES.map((s) => ({ label: INDENT_STATUS_LABELS[s], value: s })),
];

/** Legacy kept the supplier's view (Branch Indent From Other Branches) apart from the branch's own indents. */
const DIRECTION_OPTIONS = [
  { label: "All directions", value: "" },
  { label: "To supply", value: "SUPPLY" },
  { label: "Requested", value: "REQUESTED" },
];

const EXPORT_COLUMNS = [
  { key: "indentNumber", label: "Indent #" },
  { key: "orderDate", label: "Order Date" },
  { key: "requestingBranch", label: "Requesting Branch" },
  { key: "sourceBranch", label: "Supplying Branch" },
  { key: "lines", label: "Lines" },
  { key: "stnNumber", label: "STN #" },
  { key: "requestedBy", label: "Requested By" },
  { key: "status", label: "Status" },
];

const indentsFilename = () => `indents-${new Date().toISOString().split("T")[0]}`;

function exportRows(items: IndentListItem[]) {
  return items.map((i) => ({
    indentNumber: i.indentNumber,
    orderDate: formatDateTime(i.orderDate),
    requestingBranch: i.requestingBranch.name,
    sourceBranch: i.sourceBranch.name,
    lines: i._count.lines,
    stnNumber: i.stns.map((s) => (s.status === "CANCELLED" ? `${s.stnNumber} (cancelled)` : s.stnNumber)).join(", "),
    requestedBy: personName(i.requestedBy),
    status: INDENT_STATUS_LABELS[i.status],
  }));
}

/** `initialDirection="SUPPLY"` is the legacy Part Sale screen "Branch Indent From Other Branch" (/transfers/supply). */
export function IndentsPage({ initialDirection = "" }: { initialDirection?: "" | "SUPPLY" | "REQUESTED" } = {}) {
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [direction, setDirection] = useState<string>(initialDirection);
  const [search, setSearch] = useState("");
  const [committedSearch, setCommittedSearch] = useState("");
  const { canCreate, abilities, myBranchId: homeBranchId, crossBranch } = useIndentAbilities();
  // Cross-branch users work as the branch picked in the sidebar switcher (none = All Branches); others as their own.
  const listBranchId = useListBranchId();
  const myBranchId = crossBranch ? (listBranchId ?? null) : homeBranchId;
  useEffect(() => setPage(1), [myBranchId]);
  const submit = useSubmitIndent();
  const { hasPermission } = useAuth();
  const canDispatch = hasPermission(INVENTORY_PERMISSIONS.TRANSFER_DISPATCH);
  // /transfers/supply opens as its own screen (legacy "Branch Indent From Other Branch").
  const supplyPage = initialDirection === "SUPPLY";
  const title = supplyPage ? "Branch Indent From Other Branch" : "Stock Transfers";

  // The supplier's view: indents waiting for this branch's approval come first and stand out.
  const supplyView = direction === "SUPPLY";
  const { data, dataUpdatedAt, isLoading, isFetching, isError } = useIndents({
    status: (statusFilter || undefined) as IndentStatus | undefined,
    ...(myBranchId && direction === "SUPPLY" && { sourceBranchId: myBranchId }),
    ...(myBranchId && direction === "REQUESTED" && { requestingBranchId: myBranchId }),
    ...(crossBranch && myBranchId && !direction && { branchId: myBranchId }),
    search: committedSearch || undefined,
    ...(supplyView && { pendingFirst: true }),
    page,
    limit: PAGE_SIZE,
  });

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const total = data?.total ?? 0;
  const pendingCount = data?.pendingCount ?? 0;
  // Waiting times are measured to when the list was loaded, so they stay put between renders.
  const now = dataUpdatedAt;
  /** Submitted to this branch (or, for cross-branch users, to anyone) and not yet approved or rejected. */
  const awaitingUs = (i: IndentListItem) => i.status === "SUBMITTED" && (crossBranch || i.sourceBranchId === myBranchId);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function changeStatus(value: string) {
    setStatusFilter(value);
    setPage(1);
  }

  function commitSearch() {
    setCommittedSearch(search.trim());
    setPage(1);
  }

  function clearSearch() {
    setSearch("");
    setCommittedSearch("");
    setPage(1);
  }

  function exportIndents(list: IndentListItem[], format: "csv" | "excel") {
    const filename = indentsFilename();
    const rows = exportRows(list);
    if (format === "csv") downloadCsv(filename, rows, EXPORT_COLUMNS);
    else downloadExcel(filename, rows, EXPORT_COLUMNS);
  }

  const open = (id: string, action?: string) =>
    router.push(`/transfers/indents/${id}${action ? `?action=${action}` : ""}`);

  const columns: Column<IndentListItem>[] = [
    {
      header: "Indent #",
      className: "whitespace-nowrap",
      render: (i) => (
        <Link href={`/transfers/indents/${i.id}`} className="flex items-center gap-2 hover:underline">
          <ArrowLeftRight className="size-4 text-muted-foreground" />
          <span className="font-mono text-sm font-medium">{i.indentNumber}</span>
        </Link>
      ),
    },
    {
      header: "From → To",
      className: "whitespace-nowrap",
      // Which way the indent runs for this branch sits under the branches (cross-branch users see both ends anyway).
      render: (i) => {
        const outgoing = i.sourceBranchId === myBranchId;
        return (
          <div className="flex flex-col">
            <span className="text-muted-foreground">
              {i.sourceBranch.name} → {i.requestingBranch.name}
            </span>
            {!crossBranch && (
              <span className={cn("text-xs font-medium", outgoing ? "text-purple-700" : "text-blue-700")}>
                {outgoing ? "To supply" : "Requested"}
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: "Parts",
      className: "text-right",
      headerClassName: "text-right",
      render: (i) => <span className="text-muted-foreground">{i._count.lines}</span>,
    },
    {
      header: "STN #",
      headerClassName: "whitespace-nowrap",
      // Cancelled STNs stay visible (a printed copy may be out there) but struck through, so they never read as a live shipment.
      render: (i) =>
        i.stns.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="font-mono text-sm text-muted-foreground">
            {i.stns.map((s, n) => (
              <span key={s.id}>
                {n > 0 && ", "}
                {s.status === "CANCELLED" ? (
                  <span className="text-muted-foreground/60 line-through" title={`STN ${s.stnNumber} was cancelled`}>
                    {s.stnNumber}
                    <span className="sr-only"> (cancelled)</span>
                  </span>
                ) : (
                  s.stnNumber
                )}
              </span>
            ))}
          </span>
        ),
    },
    {
      header: "Requested By",
      headerClassName: "whitespace-nowrap",
      className: "whitespace-nowrap",
      render: (i) => <span className="text-muted-foreground">{personName(i.requestedBy)}</span>,
    },
    {
      header: "Order Date",
      className: "whitespace-nowrap",
      render: (i) => <span className="text-muted-foreground">{formatDateTime(i.orderDate)}</span>,
    },
    {
      header: "Status",
      className: "whitespace-nowrap",
      render: (i) => {
        const badge = <StatusBadge status={INDENT_STATUS_LABELS[i.status]} tone={INDENT_STATUS_TONES[i.status]} />;
        if (!awaitingUs(i)) return badge;
        const wait = waitingFor(i.submittedAt ?? i.createdAt, now);
        return (
          <div className="flex flex-col items-start gap-1">
            {badge}
            <span className={cn("flex items-center gap-1 whitespace-nowrap text-xs font-medium", wait.days >= 2 ? "text-red-600" : "text-amber-700")}>
              <Clock className="size-3" />
              {wait.label}
            </span>
          </div>
        );
      },
    },
    {
      header: "Actions",
      className: "text-right",
      headerClassName: "text-right",
      render: (i) => {
        const can = abilities(i);
        return (
          <DataTableRowActions
            item={i}
            quickActions={[
              can.submit && {
                id: "submit",
                label: "Submit",
                icon: <Send className="size-4" />,
                disabled: submit.isPending,
                onClick: () => submit.mutate(i.id),
              },
              can.approve && {
                id: "approve",
                label: "Approve",
                icon: <CheckCircle className="size-4" />,
                onClick: () => open(i.id, "approve"),
              },
              can.dispatch && {
                id: "dispatch",
                label: "Dispatch",
                icon: <Truck className="size-4" />,
                onClick: () => open(i.id, "dispatch"),
              },
              can.receive && {
                id: "receive",
                label: "Receive",
                icon: <PackageCheck className="size-4" />,
                onClick: () => open(i.id, "receive"),
              },
            ]}
            actions={[
              { id: "view", label: "View details", icon: <Eye className="size-4" />, onClick: () => open(i.id) },
              {
                id: "copy-link",
                label: "Copy link",
                icon: <Link2 className="size-4" />,
                onClick: () =>
                  copyToClipboard(`${window.location.origin}/transfers/indents/${i.id}`, "Indent link copied"),
              },
              {
                id: "download",
                label: "Download CSV",
                icon: <Download className="size-4" />,
                onClick: () => exportIndents([i], "csv"),
              },
              can.cancel && {
                id: "cancel",
                label: "Cancel",
                icon: <Ban className="size-4" />,
                destructive: true,
                onClick: () => open(i.id, "cancel"),
              },
            ]}
          />
        );
      },
    },
  ];

  if (isError) {
    return (
      <div className="flex flex-col gap-5 p-4 lg:p-6">
        <PageHeader title={title} description="CPD and inter-branch transfers" />
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-sm text-red-500">Failed to load indents.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 p-4 lg:p-6">
      <PageHeader
        title={title}
        description={
          data
            ? supplyPage
              ? `${total} ${total === 1 ? "indent" : "indents"} raised on this branch by other branches: approve, pick and dispatch`
              : `${total} ${total === 1 ? "indent" : "indents"} · request, approve, dispatch and receive stock between branches`
            : "CPD and inter-branch transfers"
        }
        actions={
          <>
            {/* Related screens in one menu, so the page's own actions stand out. */}
            <ActionMenu
              align="end"
              trigger={
                <Button variant="outline" size="sm" className="gap-1.5">
                  <ArrowLeftRight className="size-4" />
                  Go to
                  <ChevronDown className="size-3.5" />
                </Button>
              }
            >
              <ActionMenuItem icon={<FileText />} onClick={() => router.push("/transfers/stn")}>
                STNs
              </ActionMenuItem>
              {canDispatch && (
                <>
                  <ActionMenuItem icon={<Truck />} onClick={() => router.push("/transfers/stn/dispatch")}>
                    Case &amp; Pass (dispatch to branch)
                  </ActionMenuItem>
                  <ActionMenuItem icon={<Send />} onClick={() => router.push("/transfers/stn/direct")}>
                    Direct STN
                  </ActionMenuItem>
                </>
              )}
              <ActionMenuItem icon={<History />} onClick={() => router.push("/transfers/legacy")}>
                Earlier transfers
              </ActionMenuItem>
            </ActionMenu>
            <ActionMenu
              align="end"
              trigger={
                <Button variant="outline" size="sm" className="gap-1.5">
                  <Download className="size-4" />
                  Export
                  <ChevronDown className="size-3.5" />
                </Button>
              }
            >
              <ActionMenuItem icon={<Download />} onClick={() => exportIndents(items, "csv")}>
                Export CSV
              </ActionMenuItem>
              <ActionMenuItem icon={<FileSpreadsheet />} onClick={() => exportIndents(items, "excel")}>
                Export Excel
              </ActionMenuItem>
            </ActionMenu>
            {canCreate && !supplyPage && (
              <Button asChild size="sm" className="gap-1.5">
                <Link href="/transfers/new">
                  <Plus className="size-4" />
                  New indent
                </Link>
              </Button>
            )}
          </>
        }
      />

      {supplyView && pendingCount > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <Clock className="size-5 shrink-0 text-amber-600" />
          <span className="font-semibold">
            {pendingCount} {pendingCount === 1 ? "indent is" : "indents are"} waiting for approval
          </span>
          <span className="text-amber-800/80">{statusFilter === "SUBMITTED" ? "Showing only these." : "Shown first, longest waiting at the top."}</span>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
            onClick={() => changeStatus(statusFilter === "SUBMITTED" ? "" : "SUBMITTED")}
          >
            {statusFilter === "SUBMITTED" ? "Show all indents" : "Show only these"}
          </Button>
        </div>
      )}

      <DataTable
        columns={columns}
        data={items}
        rowClassName={(i) => (awaitingUs(i) ? "bg-amber-50/70 hover:bg-amber-50" : undefined)}
        isLoading={isLoading}
        isFetching={isFetching}
        emptyMessage={
          statusFilter
            ? `No ${INDENT_STATUS_LABELS[statusFilter as IndentStatus].toLowerCase()} indents`
            : committedSearch
              ? "No indents match your search."
              : supplyView
                ? "No indents from other branches to supply."
                : "No indents yet. Create one to request stock from CPD or another branch."
        }
        rowKey={(i) => i.id}
        bulk={{
          noun: "indent",
          filename: indentsFilename,
          columns: EXPORT_COLUMNS,
          rows: exportRows,
        }}
        skeletonRowCount={5}
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        totalPages={totalPages}
        onPageChange={setPage}
      >
        <div className="flex flex-col gap-4">
          <DataTableToolbar
            search={search}
            onSearchChange={setSearch}
            onSearch={commitSearch}
            onClearSearch={clearSearch}
            placeholder="Search by indent #, STN #, part # or reg no…"
            filters={
              <div className="flex flex-col gap-2 sm:flex-row">
                {myBranchId && (
                  <DataTableFilterChips
                    options={DIRECTION_OPTIONS}
                    selected={direction}
                    onChange={(v) => {
                      setDirection(v);
                      setPage(1);
                    }}
                  />
                )}
                <DataTableFilterChips options={STATUS_FILTER_OPTIONS} selected={statusFilter} onChange={changeStatus} />
              </div>
            }
          />
        </div>
      </DataTable>
    </div>
  );
}
