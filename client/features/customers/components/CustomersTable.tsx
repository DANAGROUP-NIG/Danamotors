"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Pencil,
  Download,
  Share2,
  Mail,
  MessageCircle,
  Link2,
  Trash2,
  Eye,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import ModalFame from "@/components/modals/ModalFame";
import { ConfirmDeleteModal } from "@/components/modals/ConfirmDeleteModal";
import { DataTableToolbar } from "@/components/ui/table-components/DataTableToolbar";
import {
  DataTable,
  type Column,
} from "@/components/ui/table-components/DataTable";
import { DataTableRowActions } from "@/components/ui/table-components/DataTableRowActions";
import { useDataTableSelection } from "@/hooks/use-data-table-selection";
import {
  downloadCsv,
  shareItems,
  openMailto,
  openWhatsApp,
  copyToClipboard,
  pluralize,
} from "@/lib/table-actions";
import { useBranchStore } from "@/store/branch.store";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useCustomers } from "../hooks/use-customers";
import { useBulkDeleteCustomers } from "../hooks/use-bulk-delete-customers";
import {
  getCustomerAddress,
  getCustomerFullName,
  getCustomerInitials,
  getCustomerPhone,
} from "../services/customer.service";
import { CustomerEditForm } from "./CustomerEditForm";
import type { Customer } from "../types/customer.types";
import { customerCategories, customerCategoryLabel, customerCategoryLabels, type CustomerCategory } from "../lib/customer-category";
import { inputCls } from "@/components/forms/FormField";

const PAGE_SIZE = 10;

function formatCustomerText(c: Customer) {
  return `*${c.firstName} ${c.lastName}*\nEmail: ${c.email}\nPhone: ${c.phoneNumber ?? "N/A"}\nAddress: ${c.address ?? "N/A"}`;
}

function exportColumns() {
  return [
    { key: "firstName", label: "First Name" },
    { key: "lastName", label: "Last Name" },
    { key: "email", label: "Email" },
    { key: "phoneNumber", label: "Phone" },
    { key: "address", label: "Address" },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "country", label: "Country" },
  ];
}

export function CustomersTable() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState<CustomerCategory | "">("");
  // Stand-ins the data migration made for customers deleted in legacy (they hold old job cards, bills and receipts).
  const [showDeleted, setShowDeleted] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteCandidates, setDeleteCandidates] = useState<Customer[] | null>(null);

  const router = useRouter();
  const activeBranch = useBranchStore((s) => s.activeBranch);
  const { hasPermission } = useAuth();
  const canEdit = hasPermission("customer:update");
  const canDelete = hasPermission("customer:delete");

  useEffect(() => {
    setPage(1);
  }, [activeBranch?.id]);

  const { data, isLoading, isError, isFetching } = useCustomers({
    page,
    limit: PAGE_SIZE,
    search: debouncedSearch || undefined,
    category: category || undefined,
    branchId: activeBranch?.id,
    deleted: showDeleted || undefined,
  });

  const customers = useMemo(() => data?.customers ?? [], [data?.customers]);
  const meta = data?.meta;
  const total = meta?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const selection = useDataTableSelection<Customer>({
    data: customers,
    rowKey: (c) => c.id,
  });

  const bulkDelete = useBulkDeleteCustomers();

  const editingCustomer = customers.find((c) => c.id === editingId) ?? null;

  function commitSearch() {
    setPage(1);
    setDebouncedSearch(search);
  }

  function clearSearch() {
    setSearch("");
    setDebouncedSearch("");
    setPage(1);
  }

  function exportSelected(items: Customer[]) {
    downloadCsv(
      `customers-${new Date().toISOString().split("T")[0]}`,
      items as unknown as Record<string, string | number | boolean | null | undefined>[],
      exportColumns(),
    );
  }

  function confirmDeleteSelected(items: Customer[]) {
    setDeleteCandidates(items);
  }

  function handleConfirmDelete() {
    if (!deleteCandidates) return;
    bulkDelete.mutate(deleteCandidates, {
      onSuccess: () => {
        setDeleteCandidates(null);
        selection.clear();
      },
    });
  }

  const columns: Column<Customer>[] = [
    {
      header: "Customer",
      render: (c) => (
        <div className="flex items-center gap-3">
          <span className="inline-grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-black text-primary">
            {getCustomerInitials(c)}
          </span>
          <span className="font-medium">
            {getCustomerFullName(c)}
          </span>
        </div>
      ),
    },
    { header: "Category", render: customerCategoryLabel },
    {
      header: "Email",
      render: (c) => (
        <span className="text-muted-foreground">
          {c.email?.trim() || <span className="text-border">—</span>}
        </span>
      ),
    },
    {
      header: "Phone",
      render: (c) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {getCustomerPhone(c) ?? <span className="text-border">—</span>}
        </span>
      ),
    },
    {
      header: "Address",
      render: (c) => {
        const address = getCustomerAddress(c);
        return address ? (
          <span className="block max-w-64 truncate text-muted-foreground" title={address}>
            {address}
          </span>
        ) : (
          <span className="text-border">—</span>
        );
      },
    },
    {
      header: "Agent",
      render: (c) => (
        <span className="text-muted-foreground">
          {c.createdBy ? c.createdBy.firstName : <span className="text-border">—</span>}
        </span>
      ),
    },
    {
      header: "Actions",
      headerClassName: "text-right",
      className: "text-right",
      render: (c) => (
        <DataTableRowActions
          item={c}
          quickActions={[
            canEdit && {
              id: "edit",
              label: "Edit",
              icon: <Pencil className="size-3.5" />,
              onClick: () => setEditingId(c.id),
            },
          ]}
          actions={[
            {
              id: "view",
              label: "View details",
              icon: <Eye className="size-4" />,
              onClick: () => router.push(`/customers/${c.id}`),
            },
            {
              id: "download",
              label: "Download CSV",
              icon: <Download className="size-4" />,
              onClick: () => exportSelected([c]),
            },
            {
              id: "share",
              label: "Share",
              icon: <Share2 className="size-4" />,
              onClick: () =>
                shareItems({
                  title: `${c.firstName} ${c.lastName}`,
                  text: formatCustomerText(c),
                }),
            },
            {
              id: "email",
              label: "Email",
              icon: <Mail className="size-4" />,
              onClick: () =>
                openMailto({
                  subject: `Customer: ${c.firstName} ${c.lastName}`,
                  body: formatCustomerText(c),
                }),
            },
            {
              id: "whatsapp",
              label: "WhatsApp",
              icon: <MessageCircle className="size-4" />,
              onClick: () => openWhatsApp({ message: formatCustomerText(c) }),
            },
            {
              id: "copy-link",
              label: "Copy link",
              icon: <Link2 className="size-4" />,
              shortcut: "⌘C",
              onClick: () =>
                copyToClipboard(
                  `${window.location.origin}/customers/${c.id}`,
                  "Customer link copied",
                ),
            },
            canDelete && {
              id: "delete",
              label: "Delete",
              icon: <Trash2 className="size-4" />,
              destructive: true,
              onClick: () => setDeleteCandidates([c]),
            },
          ]}
        />
      ),
    },
  ];

  if (isError) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <p className="text-sm text-red-500">
            Failed to load customers. Check the API connection and try again.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <DataTable
        columns={columns}
        data={customers}
        isLoading={isLoading}
        isFetching={isFetching}
        emptyMessage={
          showDeleted
            ? "No deleted customers."
            : category
            ? "No customers match the current filters. Choose All categories to broaden the results."
            : debouncedSearch
            ? `No customers matching "${debouncedSearch}"`
            : "No customers yet. Add one above."
        }
        rowKey={(c) => c.id}
        bulk={{
          noun: "customer",
          filename: () => `customers-${new Date().toISOString().split("T")[0]}`,
          columns: exportColumns(),
          rows: (items) => items as unknown as Record<string, string | number | boolean | null | undefined>[],
          formatText: formatCustomerText,
          actions: [
            canDelete && {
              id: "delete",
              label: "Delete",
              icon: <Trash2 className="size-3.5" />,
              variant: "destructive",
              onClick: confirmDeleteSelected,
            },
          ],
        }}
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        totalPages={totalPages}
        onPageChange={setPage}
        selection={selection}
      >
        <div className="flex flex-col gap-4">
          <label className="grid w-full max-w-xs gap-1.5 text-sm font-medium">
            Customer category
            <select className={inputCls} value={category} onChange={(event) => {
              setCategory(event.target.value as CustomerCategory | "");
              setPage(1);
            }}>
              <option value="">All categories</option>
              {customerCategories.map(value => <option key={value} value={value}>{customerCategoryLabels[value]}</option>)}
            </select>
          </label>
          <label className="flex w-fit items-center gap-2 text-sm" title="Customers deleted in the old system. They are kept only because old job cards, bills and receipts name them.">
            <input type="checkbox" checked={showDeleted} onChange={(event) => {
              setShowDeleted(event.target.checked);
              setPage(1);
            }} />
            Show deleted customers only
          </label>
          <DataTableToolbar
            search={search}
            onSearchChange={setSearch}
            onSearch={commitSearch}
            onClearSearch={clearSearch}
            placeholder="Search by name, email, or phone…"
            isLoading={isLoading}
            isFetching={isFetching}
          />

        </div>
      </DataTable>

      <ModalFame
        isOpen={!!editingId}
        preventAccidentalClose
        onClose={() => setEditingId(null)}
        title="Edit customer"
      >
        {editingCustomer && (
          <CustomerEditForm
            customer={editingCustomer}
            onSuccess={() => setEditingId(null)}
          />
        )}
      </ModalFame>

      <ConfirmDeleteModal
        isOpen={!!deleteCandidates}
        onClose={() => setDeleteCandidates(null)}
        onConfirm={handleConfirmDelete}
        title={
          deleteCandidates && deleteCandidates.length > 1
            ? `Delete ${pluralize(deleteCandidates.length, "customer")}?`
            : "Delete customer?"
        }
        message={
          deleteCandidates && deleteCandidates.length > 1
            ? `This will permanently remove ${pluralize(deleteCandidates.length, "customer")}. This cannot be undone.`
            : `Are you sure you want to delete ${deleteCandidates?.[0]?.firstName ?? ""} ${deleteCandidates?.[0]?.lastName ?? "this customer"}? This action cannot be undone.`
        }
        isPending={bulkDelete.isPending}
      />
    </>
  );
}
