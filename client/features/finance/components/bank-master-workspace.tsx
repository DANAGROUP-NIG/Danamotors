"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { PageHeader } from "@/components/headers/page-header";
import { DataTable } from "@/components/ui/table-components/DataTable";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import ModalFame from "@/components/modals/ModalFame";
import { Field, inputCls } from "@/components/forms/FormField";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { formatDate } from "@/lib/format";
import { BANK_MANAGE, createBankRequest, getBankMasterRequest, updateBankRequest, type BankRow } from "../api/bank.api";

type BankForm = { id: string | null; code: string; name: string; accountNumber: string; active: boolean };
type ApiError = { message?: string; code?: string };

const apiError = (error: unknown): ApiError =>
  isAxiosError(error) ? { message: error.response?.data?.message, code: error.response?.data?.code } : {};

/**
 * Finance → Banks: legacy Bank Master (BankMast). Upgrades on legacy: duplicate and look-alike guard,
 * 10-digit NUBAN, deactivate instead of delete, receipt count and last use per bank.
 */
export function BankMasterWorkspace() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission(BANK_MANAGE);
  const queryClient = useQueryClient();
  const [form, setForm] = useState<BankForm | null>(null);
  // Set when the server says the name matches an existing bank; saving again confirms it is another account.
  const [similarWarning, setSimilarWarning] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const query = useQuery({ queryKey: ["finance", "banks", "master"], queryFn: getBankMasterRequest });
  const save = useMutation({
    mutationFn: (values: BankForm) => {
      const payload = {
        name: values.name,
        accountNumber: values.accountNumber.trim() || null,
        active: values.active,
        confirmSimilar: similarWarning !== null,
      };
      return values.id ? updateBankRequest(values.id, payload) : createBankRequest(payload);
    },
    onSuccess: async () => {
      setForm(null);
      setSimilarWarning(null);
      await queryClient.invalidateQueries({ queryKey: ["finance", "banks"] });
    },
    onError: (error) => {
      const { code, message } = apiError(error);
      if (code === "BANK_SIMILAR") setSimilarWarning(message ?? "This looks like a bank already in the list.");
    },
  });
  const toggle = useMutation({
    mutationFn: (bank: BankRow) => updateBankRequest(bank.id, { active: !bank.active }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["finance", "banks"] }),
  });

  const open = (values: BankForm) => {
    save.reset();
    setSimilarWarning(null);
    setForm(values);
  };
  const edit = (patch: Partial<BankForm>) => {
    if (!form) return;
    // A changed name or account needs a fresh check, so drop any earlier confirmation.
    if (patch.name !== undefined || patch.accountNumber !== undefined) setSimilarWarning(null);
    setForm({ ...form, ...patch });
  };

  const banks = query.data?.banks ?? [];
  const rows = showInactive ? banks : banks.filter((bank) => bank.active);
  const inactiveCount = banks.length - banks.filter((bank) => bank.active).length;
  const saveError = save.isError && apiError(save.error).code !== "BANK_SIMILAR" ? apiError(save.error).message ?? "Could not save the bank" : null;
  const toggleError = toggle.isError ? apiError(toggle.error).message ?? "Could not change the bank" : null;
  const accountValid = !form || form.accountNumber.trim() === "" || /^\d{10}$/.test(form.accountNumber.replace(/\s+/g, ""));

  return (
    <div className="grid gap-5 p-4 lg:p-6">
      <PageHeader
        title="Banks"
        description="Receiving banks offered on POS, transfer and cheque receipts. Banks are deactivated, never deleted, so old receipts keep their bank."
      />
      <div className="flex flex-wrap items-center gap-4">
        {canManage && (
          <Button onClick={() => open({ id: null, code: "", name: "", accountNumber: "", active: true })}>Add bank</Button>
        )}
        {inactiveCount > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
            Show inactive banks ({inactiveCount})
          </label>
        )}
      </div>
      {query.isError && (
        <p role="alert" className="text-destructive">
          Could not load banks.{" "}
          <button type="button" className="underline" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      )}
      {toggleError && <p role="alert" className="text-destructive">{toggleError}</p>}
      <DataTable
        data={rows}
        rowKey={(row) => row.id}
        isLoading={query.isLoading}
        emptyMessage="No banks yet."
        columns={[
          { header: "Code", render: (row) => row.code },
          { header: "Bank", render: (row) => row.name },
          { header: "Account number", render: (row) => row.accountNumber ?? "—" },
          { header: "Receipts", render: (row) => row.receiptCount.toLocaleString() },
          { header: "Last used", render: (row) => (row.lastUsedAt ? formatDate(row.lastUsedAt) : "Never") },
          {
            header: "Status",
            render: (row) => <StatusBadge status={row.active ? "Active" : "Inactive"} tone={row.active ? "emerald" : "gray"} />,
          },
          {
            header: "Actions",
            render: (row) =>
              canManage && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => open({ id: row.id, code: row.code, name: row.name, accountNumber: row.accountNumber ?? "", active: row.active })}
                  >
                    Edit
                  </Button>
                  <Button variant="outline" size="sm" disabled={toggle.isPending} onClick={() => { toggle.reset(); toggle.mutate(row); }}>
                    {row.active ? "Deactivate" : "Reactivate"}
                  </Button>
                </div>
              ),
          },
        ]}
      />
      <ModalFame isOpen={!!form} title={form?.id ? `Bank ${form.code}` : "Add bank"} onClose={() => setForm(null)}>
        {form && (
          <form
            className="grid gap-3 p-5"
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate(form);
            }}
          >
            {form.id ? (
              <Field label="Code">
                <input className={inputCls} value={form.code} disabled />
              </Field>
            ) : (
              <p className="text-sm text-muted-foreground">The code is made from the first letter of the name, e.g. Zenith Bank → Z0001.</p>
            )}
            <Field label="Bank name">
              <input
                className={inputCls}
                required
                maxLength={100}
                placeholder="e.g. Zenith Bank"
                value={form.name}
                onChange={(event) => edit({ name: event.target.value })}
              />
            </Field>
            <Field label="Account number (10-digit NUBAN, optional)">
              <input
                className={inputCls}
                inputMode="numeric"
                maxLength={13}
                placeholder="0123456789"
                value={form.accountNumber}
                onChange={(event) => edit({ accountNumber: event.target.value })}
                aria-invalid={!accountValid}
              />
              {!accountValid && <p className="text-sm text-destructive">Enter all 10 digits, or leave it blank.</p>}
            </Field>
            <p className="text-sm text-muted-foreground">Record the account number when Dana has more than one account at the bank, so receipts show which one.</p>
            <label className="flex gap-2">
              <input type="checkbox" checked={form.active} onChange={(event) => edit({ active: event.target.checked })} />
              Active (offered on receipts)
            </label>
            {similarWarning && (
              <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                {similarWarning}
              </p>
            )}
            {saveError && <p role="alert" className="text-destructive">{saveError}</p>}
            <Button disabled={save.isPending || !accountValid}>{similarWarning ? "Save as a different account" : "Save bank"}</Button>
          </form>
        )}
      </ModalFame>
    </div>
  );
}
