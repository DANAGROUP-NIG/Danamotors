"use client";

import Link from "next/link";
import { api } from "@/lib/api/axios";
import { useState, type FormEvent } from "react";
import { Download, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/headers/page-header";
import { NumberInput } from "@/components/forms/NumberInput";
import { Field, inputCls } from "@/components/forms/FormField";
import ModalFame from "@/components/modals/ModalFame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { useJobCards } from "@/features/job-cards/hooks/use-job-cards";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { CustomerSelectWithCreate } from "@/features/customers/components/CustomerSelectWithCreate";
import { formatEstimateMoney } from "@/features/job-cards/components/repair-workspace-helpers";
import {
  creditError,
  creditTypes,
  getCreditCustomers,
  statusLabels,
  useCreditControlLists,
  useCreditControlMutation,
  type CreditRequest,
  type CreditType,
} from "./use-credit-control";

type View = "checks" | "requests" | "customers";
type Decision = {
  path: string;
  label: string;
  approve?: boolean;
  status?: string;
};
const tabs: Array<{ view: View; label: string }> = [
  { view: "checks", label: "Estimate checks" },
  { view: "requests", label: "Credit requests" },
  { view: "customers", label: "Credit customers" },
];

function currency(value?: number | null) {
  return value == null ? "Not provided" : formatEstimateMoney(value, "NGN");
}

function requestDecisions(request: CreditRequest, coo: boolean): Decision[] {
  const path = `requests/${request.id}/decision`;
  if (
    coo &&
    ((request.kind === "SIGNED_MOU" && request.status === "RAISED") ||
      request.status === "RECOMMENDED" ||
      request.status === "NOT_RECOMMENDED")
  )
    return [
      { path, label: "Approve credit", status: "APPROVED" },
      { path, label: "Decline credit", status: "DECLINED" },
    ];
  if (coo || request.kind !== "ONE_TIME") return [];
  if (request.status === "RAISED")
    return [{ path, label: "Start review", status: "UNDER_REVIEW" }];
  if (request.status === "UNDER_REVIEW")
    return [
      { path, label: "Recommend credit", status: "RECOMMENDED" },
      { path, label: "Do not recommend", status: "NOT_RECOMMENDED" },
    ];
  return [];
}

export function CreditControlPage({
  initialCustomerId,
  initialJobId,
  initialEstimateId,
}: {
  initialCustomerId?: string;
  initialJobId?: string;
  initialEstimateId?: string;
}) {
  const { user, hasPermission } = useAuth();
  const role = user?.role?.toLowerCase();
  const coo = role === "coo";
  const canReview = [
    "creditcontrol",
    "credit manager",
    "accountmanager",
    "generalaccountmanager",
  ].includes(role ?? "");
  const canView = hasPermission("creditcontrol:view");
  const canDecide = canReview && hasPermission("creditcontrol:check:decide");
  const canRecommend = canReview && hasPermission("creditcontrol:request:recommend");
  const canOnboard = canReview && hasPermission("creditcontrol:onboard");
  const canExport = canReview && hasPermission("creditcontrol:export");
  const canRaise = (user?.permissions ?? []).includes(
    "creditcontrol:request:raise",
  );
  const [view, setView] = useState<View>("checks");
  const [page, setPage] = useState(1);
  const [type, setType] = useState<CreditType | "">("");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [requestType, setRequestType] = useState<
    "ONE_TIME" | "SIGNED_MOU" | null
  >(initialCustomerId ? "ONE_TIME" : null);
  const [customerId, setCustomerId] = useState(initialCustomerId ?? "");
  const [customerError, setCustomerError] = useState("");
  const [readingFiles, setReadingFiles] = useState(false);
  const [documentError, setDocumentError] = useState("");
  const [exporting, setExporting] = useState(false);
  const activeView = coo ? "requests" : canView ? view : null;
  const { checks, requests, customers } = useCreditControlLists(
    activeView,
    page,
    type,
  );
  const documentList = useCreditControlLists(
    requestType === "SIGNED_MOU" ? "requests" : null,
    1,
    "",
  );
  const mutation = useCreditControlMutation();
  const query =
    activeView === "checks"
      ? checks
      : activeView === "requests"
        ? requests
        : customers;
  const docs = documentList.requests.data?.requiredCreditDocuments ?? [];
  const requestDialogOpen = Boolean(
    requestType &&
    ((requestType === "SIGNED_MOU" && canOnboard) ||
      (requestType === "ONE_TIME" && canRaise)),
  );

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requestType || readingFiles || mutation.isPending) return;
    if (!customerId) {
      setCustomerError("Select the customer for this request.");
      return;
    }
    const fields = new FormData(event.currentTarget);
    const jobCardId = String(fields.get("jobCardId") ?? "").trim();
    const estimateId =
      customerId === initialCustomerId && jobCardId === initialJobId
        ? initialEstimateId
        : undefined;
    if (requestType === "ONE_TIME" && !jobCardId) {
      setDocumentError("Select the linked job card.");
      return;
    }
    setDocumentError("");
    setReadingFiles(true);
    try {
      const documents = [];
      if (requestType === "SIGNED_MOU") {
        for (const type of docs) {
          const file = fields.get(type);
          if (!(file instanceof File) || !file.size) continue;
          if (
            !file.name.toLowerCase().endsWith(".pdf") ||
            file.size > 1536 * 1024
          ) {
            setDocumentError(
              `${type} must be a PDF file no larger than 1.5 MB.`,
            );
            return;
          }
          const pdf = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = reject;
            reader.onload = () => resolve(String(reader.result).split(",")[1]);
            reader.readAsDataURL(file);
          });
          documents.push({ type, pdf });
        }
      }
      mutation.mutate(
        {
          path: "requests",
          body: {
            kind: requestType,
            customerId,
            amount: Number(fields.get("amount")),
            creditDays: Number(fields.get("creditDays")),
            reason: String(fields.get("reason") ?? "").trim(),
            ...(requestType === "ONE_TIME"
              ? { jobCardId, estimateId }
              : { documents }),
          },
        },
        { onSuccess: () => setRequestType(null) },
      );
    } catch {
      setDocumentError(
        "Could not read the selected PDF. Select the file again.",
      );
    } finally {
      setReadingFiles(false);
    }
  }

  async function downloadDocument(path: string, type: string) {
    try {
      const { data } = await api.get<Blob>(path, { responseType: "blob" });
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${type}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Could not download this document.");
    }
  }

  function submitDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision || mutation.isPending) return;
    const comment = String(
      new FormData(event.currentTarget).get("comment") ?? "",
    ).trim();
    mutation.mutate(
      {
        path: decision.path,
        body: decision.status
          ? { status: decision.status, comment }
          : { approve: decision.approve, comment },
      },
      { onSuccess: () => setDecision(null) },
    );
  }

  async function exportCustomers() {
    setExporting(true);
    try {
      const XLSX = await import("xlsx");
      const rows: Array<Array<string | number>> = [
        [
          "SN",
          "Company name",
          "No of fleet",
          "Credit limit",
          "Payment period (days)",
          "Credit type",
          "Outstanding",
          "Available credit",
        ],
      ];
      for (let next = 1; ; next += 1) {
        const result = await getCreditCustomers(next, type, 100, true);
        for (const row of result.customers) {
          rows.push([
            row.serialNumber,
            row.companyName,
            row.fleetCount,
            row.creditLimit,
            row.creditDays,
            creditTypes[row.creditType],
            row.exposure?.outstanding ?? "Not provided",
            row.exposure?.available ?? "Not provided",
          ]);
        }
        if (!result.hasMore) break;
      }
      const sheet = XLSX.utils.aoa_to_sheet(rows);
      for (let row = 2; row <= rows.length; row += 1) {
        for (const column of ["D", "G", "H"]) {
          const cell = sheet[`${column}${row}`];
          if (cell?.t === "n") cell.z = '"\u20A6"#,##0.00';
        }
      }
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, "Credit customers");
      XLSX.writeFile(workbook, "credit-customers.xlsx");
      toast.success("Credit customers exported.");
    } catch (error) {
      toast.error(creditError(error, "Could not export credit customers."));
    } finally {
      setExporting(false);
    }
  }

  if (!canView && !coo && !canRaise) {
    return (
      <p role="alert" className="p-4">
        You do not have access to Credit Control.
      </p>
    );
  }

  return (
    <div className="grid min-w-0 gap-5 p-4 lg:p-6">
      <PageHeader
        title={coo ? "Credit approvals" : "Credit Control"}
        actions={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
            {canRaise && (
              <Button
                onClick={() => {
                  setCustomerError("");
                  setRequestType("ONE_TIME");
                }}
              >
                <Plus aria-hidden="true" />
                Request one-time credit
              </Button>
            )}
            {canOnboard && (
              <Button
                onClick={() => {
                  setCustomerError("");
                  setRequestType("SIGNED_MOU");
                }}
              >
                <Plus aria-hidden="true" />
                Onboard credit customer
              </Button>
            )}
          </div>
        }
      />
      {canView && (
        <nav aria-label="Credit Control views" className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <Button
              key={tab.view}
              variant={view === tab.view ? "default" : "outline"}
              aria-pressed={view === tab.view}
              onClick={() => {
                setView(tab.view);
                setPage(1);
              }}
            >
              {tab.label}
            </Button>
          ))}
        </nav>
      )}
      {activeView === "customers" && (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Credit type">
            <select
              className={inputCls}
              value={type}
              onChange={(event) => {
                setType(event.target.value as CreditType | "");
                setPage(1);
              }}
            >
              <option value="">All credit types</option>
              {Object.entries(creditTypes).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          {canExport && (
            <Button
              variant="outline"
              disabled={exporting || !customers.data?.customers.length}
              onClick={() => void exportCustomers()}
            >
              <Download aria-hidden="true" />
              {exporting ? "Exporting" : "Export Excel"}
            </Button>
          )}
        </div>
      )}
      {activeView && query.isPending && <LoadingSkeleton variant="list" />}
      {activeView && query.isError && (
        <Card>
          <CardContent className="grid gap-3 p-4">
            <p role="alert">
              {creditError(query.error, "Could not load Credit Control.")}
            </p>
            <Button
              variant="outline"
              className="justify-self-start"
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          </CardContent>
        </Card>
      )}
      {activeView === "checks" &&
        checks.data?.checks.map((check) => (
          <Card key={check.id}>
            <CardContent className="grid gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="min-w-0 break-words font-semibold">
                  {check.customerName}
                </h2>
                <Badge tone="neutral">{statusLabels[check.status]}</Badge>
              </div>
              <Link
                className="w-fit text-sm underline"
                href={`/job-cards/${check.jobCardId}`}
              >
                {check.jobNumber}
              </Link>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Value label="Estimate" value={currency(check.amount)} />
                <Value
                  label="Credit limit"
                  value={currency(check.creditLimit)}
                />
                <Value
                  label="Outstanding"
                  value={currency(check.exposure?.outstanding)}
                />
                <Value
                  label="Available credit"
                  value={currency(check.exposure?.available)}
                />
                <Value
                  label="Payment period"
                  value={
                    check.creditDays == null
                      ? "Not provided"
                      : `${check.creditDays} days`
                  }
                />
                <Value
                  label="Overdue bills"
                  value={
                    check.exposure
                      ? `${check.exposure.overdueBills} (${currency(check.exposure.overdueAmount)})`
                      : "Not provided"
                  }
                />
              </div>
              <p className="text-sm font-medium">
                {check.fits
                  ? "Within available credit"
                  : `Amount over limit: ${currency(check.overLimit)}`}
              </p>
              {canDecide && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={!check.fits}
                    onClick={() =>
                      setDecision({
                        path: `checks/${check.id}/decision`,
                        approve: true,
                        label: "Approve estimate credit",
                      })
                    }
                  >
                    Approve estimate credit
                  </Button>
                  {check.status === "PENDING" && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        setDecision({
                          path: `checks/${check.id}/decision`,
                          approve: false,
                          label: "Decline estimate credit",
                        })
                      }
                    >
                      Decline estimate credit
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      {activeView === "requests" &&
        requests.data?.requests.map((request) => (
          <Card key={request.id}>
            <CardContent className="grid gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="min-w-0 break-words font-semibold">
                  {request.customerName}
                </h2>
                <Badge tone="neutral">{statusLabels[request.status]}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Value
                  label="Credit type"
                  value={
                    request.kind === "ONE_TIME"
                      ? "One-time credit"
                      : "Signed MOU"
                  }
                />
                <Value label="Amount" value={currency(request.amount)} />
                <Value
                  label="Payment period"
                  value={`${request.creditDays} days`}
                />
              </div>
              <p className="break-words text-sm">{request.reason}</p>
              {request.decisionComment && (
                <Value
                  label="Decision comment"
                  value={request.decisionComment}
                />
              )}
              {request.documents.length > 0 && (
                <ul
                  aria-label="Customer documents"
                  className="flex flex-wrap gap-3"
                >
                  {request.documents.map((document) => (
                    <li key={document.type}>
                      {document.url.startsWith("/credit-control/documents/") ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void downloadDocument(document.url, document.type)
                          }
                        >
                          Download {document.type}
                        </Button>
                      ) : (
                        <a
                          href={document.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm underline"
                        >
                          {document.type}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-2">
                {(canRecommend || (coo && hasPermission("creditcontrol:request:approve"))) && requestDecisions(request, coo).map((action) => (
                  <Button
                    key={action.label}
                    variant={
                      action.status === "DECLINED" ? "outline" : "default"
                    }
                    onClick={() => setDecision(action)}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      {activeView === "customers" &&
        customers.data?.customers.map((row) => (
          <Card key={row.id}>
            <CardContent className="grid grid-cols-2 gap-3 p-4 md:grid-cols-4 2xl:grid-cols-8">
              <Value label="SN" value={row.serialNumber} />
              <Value label="Company name" value={row.companyName} />
              <Value label="No of fleet" value={row.fleetCount} />
              <Value label="Credit limit" value={currency(row.creditLimit)} />
              <Value label="Payment period" value={`${row.creditDays} days`} />
              <Value label="Credit type" value={creditTypes[row.creditType]} />
              <Value
                label="Outstanding"
                value={currency(row.exposure?.outstanding)}
              />
              <Value
                label="Available credit"
                value={currency(row.exposure?.available)}
              />
            </CardContent>
          </Card>
        ))}
      {((activeView === "checks" && checks.data?.checks.length === 0) ||
        (activeView === "requests" && requests.data?.requests.length === 0) ||
        (activeView === "customers" &&
          customers.data?.customers.length === 0)) && (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">
            {activeView === "checks"
              ? "No estimate checks waiting for a decision."
              : activeView === "requests"
                ? "No credit requests to display."
                : "No approved credit customers match this filter."}
          </CardContent>
        </Card>
      )}
      {activeView && (page > 1 || query.data?.hasMore) && (
        <nav
          aria-label="Credit Control pages"
          className="flex flex-wrap items-center gap-3"
        >
          <Button
            variant="outline"
            disabled={page === 1 || query.isFetching}
            onClick={() => setPage(page - 1)}
          >
            Previous page
          </Button>
          <span className="text-sm">Page {page}</span>
          <Button
            variant="outline"
            disabled={!query.data?.hasMore || query.isFetching}
            onClick={() => setPage(page + 1)}
          >
            Next page
          </Button>
        </nav>
      )}
      {decision && (
        <ModalFame
          isOpen
          onClose={() => {
            if (!mutation.isPending) setDecision(null);
          }}
          preventAccidentalClose
          fitViewport
          title={decision.label}
        >
          <form onSubmit={submitDecision} className="grid min-w-0 gap-4">
            <Field label="Decision comment" required>
              <textarea
                required
                name="comment"
                rows={3}
                className={inputCls}
                maxLength={2000}
              />
            </Field>
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => setDecision(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending ? "Saving decision" : decision.label}
              </Button>
            </div>
          </form>
        </ModalFame>
      )}
      {requestDialogOpen && (
        <ModalFame
          isOpen
          onClose={() => {
            if (!readingFiles && !mutation.isPending) {
              setRequestType(null);
              setDocumentError("");
            }
          }}
          preventAccidentalClose
          fitViewport
          title={
            requestType === "SIGNED_MOU"
              ? "Onboard credit customer"
              : "Request one-time credit"
          }
        >
          <form
            onSubmit={(event) => void submitRequest(event)}
            className="grid min-w-0 gap-4 px-6 py-2 overflow-y-auto"
          >
            <Field label="Customer" required error={customerError}>
              <CustomerSelectWithCreate
                value={customerId}
                onChange={(id) => {
                  setCustomerId(id);
                  setCustomerError("");
                }}
              />
            </Field>
            <Field label="Credit amount (NGN)" required>
              <NumberInput
                required
                name="amount"
                min="0.01"
                step="0.01"
                className={inputCls}
              />
            </Field>
            {requestType === "ONE_TIME" ? (
              <>
                <Field label="Payment period" required>
                  <select name="creditDays" required className={inputCls}>
                    {[10, 11, 12, 13, 14, 15].map((days) => (
                      <option key={days} value={days}>
                        {days} days
                      </option>
                    ))}
                  </select>
                </Field>
                <LinkedJob
                  key={customerId}
                  customerId={customerId}
                  initialJobId={initialJobId}
                />
              </>
            ) : (
              <>
                <Field label="Payment period (days)" required>
                  <NumberInput
                    name="creditDays"
                    required
                    min={0}
                    max={3650}
                    defaultValue={30}
                    className={inputCls}
                  />
                </Field>
                {documentList.requests.isError && (
                  <p role="alert">
                    {creditError(
                      documentList.requests.error,
                      "Could not load document requirements.",
                    )}
                  </p>
                )}
                <fieldset className="grid min-w-0 gap-3">
                  <legend className="text-sm font-semibold">
                    Customer documents
                  </legend>
                  <p className="text-sm text-muted-foreground">
                    Upload a PDF up to 1.5 MB for each missing document.
                  </p>
                  {docs.map((type) => (
                    <Field key={type} label={type}>
                      <input
                        name={type}
                        type="file"
                        accept="application/pdf,.pdf"
                        className={inputCls}
                      />
                    </Field>
                  ))}
                </fieldset>
              </>
            )}
            <Field label="Reason for credit" required>
              <textarea
                required
                name="reason"
                rows={3}
                className={inputCls}
                maxLength={2000}
              />
            </Field>
            {documentError && (
              <p role="alert" className="text-sm text-destructive">
                {documentError}
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                disabled={readingFiles || mutation.isPending}
                onClick={() => {
                  setRequestType(null);
                  setDocumentError("");
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  readingFiles ||
                  mutation.isPending ||
                  (requestType === "SIGNED_MOU" && docs.length === 0)
                }
              >
                {readingFiles
                  ? "Reading files"
                  : mutation.isPending
                    ? "Sending request"
                    : "Send credit request"}
              </Button>
            </div>
          </form>
        </ModalFame>
      )}
    </div>
  );
}

function Value({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="min-w-0">
      <span className="block text-sm text-muted-foreground">{label}</span>
      <span className="break-words text-sm font-medium tabular-nums">
        {value}
      </span>
    </div>
  );
}

function LinkedJob({
  customerId,
  initialJobId,
}: {
  customerId: string;
  initialJobId?: string;
}) {
  const jobs = useJobCards({ customerId, limit: 50 }, Boolean(customerId));
  const options =
    jobs.data?.jobCards.filter(
      (job) =>
        !["billed", "delivered", "cancelled", "canceled", "closed"].includes(
          job.status.toLowerCase(),
        ),
    ) ?? [];
  return (
    <Field
      label="Linked job card"
      required
      error={
        jobs.isError ? "Could not load job cards for this customer." : undefined
      }
    >
      <select
        key={jobs.isSuccess ? "loaded" : "loading"}
        name="jobCardId"
        required
        disabled={!jobs.isSuccess}
        defaultValue={initialJobId ?? ""}
        className={inputCls}
      >
        <option value="">
          {!customerId
            ? "Select a customer first"
            : jobs.isPending
              ? "Loading job cards"
              : "Select an open job card"}
        </option>
        {options.map((job) => (
          <option key={job.id} value={job.id}>
            {job.jobNumber}
          </option>
        ))}
      </select>
    </Field>
  );
}
