"use client";
import { CreditSummaryDetails, RequestCreditLink } from "@/features/credit-control/credit-summary";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { CustomerMergeCard } from "@/features/customers/components/CustomerMergeCard";
import { CustomerMergeHistory } from "@/features/customers/components/CustomerMergeHistory";
import { useCustomer } from "@/features/customers";
import { CustomerPortalAccessCard } from "@/features/customers/components/CustomerPortalAccessCard";
import { CustomerCreditCard } from "@/features/customers/components/CustomerCreditCard";
import { CustomerTallyLedgerCard } from "@/features/customers/components/CustomerTallyLedgerCard";
import { useVehicles } from "@/features/vehicles/hooks/use-vehicles";
import { useAppointments } from "@/features/appointments/hooks/use-appointments";
import { useJobCards } from "@/features/job-cards/hooks/use-job-cards";
import { useInvoices } from "@/features/invoices/hooks/use-invoices";
import { useBranchStore } from "@/store/branch.store";
import { NOT_PROVIDED, formatDate } from "@/lib/format";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { JOB_CARD_STATUS_LABELS, JOB_CARD_STATUS_TONES } from "@/features/job-cards/types/job-card-status";
import { jobStepBadge } from "@/features/job-cards/lib/job-stage.logic";
import {
  ArrowLeft,
  Loader2,
  Car,
  CalendarCheck,
  Wrench,
  FileText,
  ExternalLink,
} from "lucide-react";
import { bookingHref } from "@/features/appointments/lib/booking-actions";

export default function CustomerDetailPage() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<"profile" | "account">("profile");
  const { id } = useParams<{ id: string }>();
  const activeBranch = useBranchStore((s) => s.activeBranch);
  const branchId = activeBranch?.id;

  const { data: customer, isLoading: loadingCustomer, error } = useCustomer(id);
  const { data: vehiclesData, isLoading: loadingVehicles } = useVehicles({
    customerId: id,
    limit: 50,
  });
  // Vehicles the customer brought in before and no longer owns (previous ownerships, e.g. from old job cards).
  const { data: previousVehiclesData, isLoading: loadingPreviousVehicles } = useVehicles({
    previousOwnerId: id,
    limit: 50,
  });
  const { data: appointmentsData, isLoading: loadingAppointments } =
    useAppointments({ customerId: id, limit: 50, branchId });
  const { data: jobCardsData, isLoading: loadingJobCards } = useJobCards({
    customerId: id,
    limit: 50,
    branchId,
  });
  const { data: invoicesData, isLoading: loadingInvoices } = useInvoices({
    customerId: id,
    branchId,
  });

  if (loadingCustomer) {
    return <LoadingSkeleton variant="detail" />;
  }

  if (error || !customer) {
    return (
      <div className="px-4 py-10 lg:px-6">
        <Link
          href="/customers"
          className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft className="size-4" /> Back to Customers
        </Link>
        <p className="text-sm text-red-500">Customer not found.</p>
      </div>
    );
  }

  const vehicles = vehiclesData?.vehicles ?? [];
  const previousVehicles = previousVehiclesData?.vehicles ?? [];
  const appointments = appointmentsData?.appointments ?? [];
  const jobCards = jobCardsData?.jobCards ?? [];
  const invoices = invoicesData?.invoices ?? [];


  const vehicleTable = (list: typeof vehicles) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b text-sm font-medium uppercase tracking-wider text-slate-400">
            <th className="py-2 pr-4">VIN</th>
            <th className="py-2 pr-4">Make</th>
            <th className="py-2 pr-4">Model</th>
            <th className="py-2 pr-4">Year</th>
            <th className="py-2 pr-4">Color</th>
            <th className="py-2 pr-4">Sale date</th>
            <th className="py-2 pr-4"></th>
          </tr>
        </thead>
        <tbody>
          {list.map((v) => (
            <tr key={v.id} className="border-b last:border-0">
              <td className="py-2 pr-4 font-mono text-sm text-slate-700">
                {v.vin}
              </td>
              <td className="py-2 pr-4 text-slate-700">
                {v.make ?? NOT_PROVIDED}
              </td>
              <td className="py-2 pr-4 text-slate-700">
                {v.model ?? NOT_PROVIDED}
              </td>
              <td className="py-2 pr-4 text-slate-700">
                {v.year ?? v.manufactureYear ?? NOT_PROVIDED}
              </td>
              <td className="py-2 pr-4 text-slate-700">
                {v.color ?? NOT_PROVIDED}
              </td>
              <td className="py-2 pr-4 text-slate-700">
                {v.saleDate ? formatDate(v.saleDate) : NOT_PROVIDED}
              </td>
              <td className="py-2 pr-4">
                <Link
                  href={`/vehicles/${v.id}`}
                  className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                >
                  View <ExternalLink className="size-3" />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="space-y-6 px-4 py-6 lg:px-6">
      <nav aria-label="Customer tabs" className="flex gap-2 border-b pb-3">
        <button type="button" aria-current={tab === "profile" ? "page" : undefined} className="rounded px-4 py-2 text-sm aria-[current=page]:bg-primary aria-[current=page]:text-white" onClick={() => setTab("profile")}>Profile</button>
        <button type="button" aria-current={tab === "account" ? "page" : undefined} className="rounded px-4 py-2 text-sm aria-[current=page]:bg-primary aria-[current=page]:text-white" onClick={() => setTab("account")}>Account</button>
      </nav>
      {tab === "account" ? <CustomerCreditCard customer={customer} /> : <>
      <CustomerMergeCard customer={customer} />
      <CustomerMergeHistory customerId={customer.id} />
      <Link
        href="/customers"
        className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700"
      >
        <ArrowLeft className="size-4" /> Back to Customers
      </Link>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="mb-6 flex items-center gap-4">
          <span className="inline-grid size-12 place-items-center rounded-full bg-primary text-sm font-bold text-white">
            {customer.firstName?.[0]}
            {customer.lastName?.[0]}
          </span>
          <div>
            <h1 className="text-xl font-semibold text-slate-800">
              {customer.companyName || `${customer.firstName} ${customer.lastName}`}
            </h1>
            <p className="text-sm text-slate-500">{customer.email}</p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <DetailField label="Phone" value={customer.phoneNumber} />
          <DetailField label="TIN" value={customer.tin ?? "Not provided"} />
          <DetailField label="NIN" value={customer.nin ?? "Not provided"} />
          <DetailField label="Date of Birth" value={customer.dateOfBirth} />
          <DetailField label="License" value={customer.driverLicenseNumber} />
          <DetailField label="Address" value={customer.address} />
          <DetailField label="City" value={customer.city} />
          <DetailField label="State" value={customer.state} />
          <DetailField label="Country" value={customer.country} />
          <DetailField
            label="Contact Preference"
            value={customer.preferredContactMethod}
          />
        </div>
      </div>

      {customer.creditControl && <CreditSummaryDetails summary={customer.creditControl} />}
      {!customer.creditControl && hasPermission("creditcontrol:request:raise") && (
        <RequestCreditLink customerId={customer.id} />
      )}
      <CustomerPortalAccessCard customer={customer} />


      <CustomerTallyLedgerCard customer={customer} />

      <Section
        icon={<CalendarCheck className="size-4" />}
        title={`Appointments (${appointments.length})`}
        loading={loadingAppointments}
      >
        {appointments.length === 0 ? (
          <p className="py-4 text-sm text-slate-400">No appointments found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-sm font-medium uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Notes</th>
                  <th className="py-2 pr-4"></th>
                </tr>
              </thead>
              <tbody>
                {appointments.map((a) => (
                  <tr key={a.id} className="border-b last:border-0">
                    <td className="py-2 pr-4 text-slate-700">
                      {formatDate(a.scheduledAt)}
                    </td>
                    <td className="py-2 pr-4">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-sm font-medium ${
                          a.status === "Completed"
                            ? "bg-green-100 text-green-700"
                            : a.status === "Cancelled"
                              ? "bg-red-100 text-red-700"
                              : "bg-blue-100 text-blue-700"
                        }`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td className="max-w-xs truncate py-2 pr-4 text-slate-500">
                      {a.notes ?? NOT_PROVIDED}
                    </td>
                    <td className="py-2 pr-4">
                      <Link
                        href={bookingHref(a.id)}
                        className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                      >
                        View <ExternalLink className="size-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        icon={<Car className="size-4" />}
        title={`Vehicles (${vehicles.length})`}
        loading={loadingVehicles}
      >
        {vehicles.length === 0 ? (
          <p className="py-4 text-sm text-slate-400">No vehicles registered.</p>
        ) : (
          vehicleTable(vehicles)
        )}
      </Section>

      {previousVehicles.length > 0 && (
        <Section
          icon={<Car className="size-4" />}
          title={`Previously owned vehicles (${previousVehicles.length})`}
          loading={loadingPreviousVehicles}
        >
          {vehicleTable(previousVehicles)}
        </Section>
      )}

      <Section
        icon={<Wrench className="size-4" />}
        title={`Job Cards (${jobCards.length})`}
        loading={loadingJobCards}
      >
        {jobCards.length === 0 ? (
          <p className="py-4 text-sm text-slate-400">No job cards created.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-sm font-medium uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-4">Job #</th>
                  <th className="py-2 pr-4">Description</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Step</th>
                </tr>
              </thead>
              <tbody>
                {jobCards.map((j) => (
                  <tr key={j.id} className="border-b last:border-0">
                    <td className="py-2 pr-4 font-mono text-sm text-slate-700">
                      <Link href={`/job-cards/${j.id}`} className="text-primary hover:underline">
                        {j.jobNumber}
                      </Link>
                    </td>
                    <td className="max-w-xs truncate py-2 pr-4 text-slate-700" title={j.description}>
                      {j.description}
                    </td>
                    <td className="py-2 pr-4">
                      <StatusBadge
                        status={JOB_CARD_STATUS_LABELS[j.status] ?? "Status not recorded"}
                        tone={JOB_CARD_STATUS_TONES[j.status] ?? "gray"}
                        className="normal-case"
                      />
                    </td>
                    <td className="py-2 pr-4">
                      {j.stage ? (
                        <StatusBadge
                          status={jobStepBadge(j.stage, j.status).label}
                          tone={jobStepBadge(j.stage, j.status).tone}
                          className="normal-case"
                        />
                      ) : (
                        <span className="text-muted-foreground">{NOT_PROVIDED}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        icon={<FileText className="size-4" />}
        title={`Invoices (${invoices.length})`}
        loading={loadingInvoices}
      >
        {invoices.length === 0 ? (
          <p className="py-4 text-sm text-slate-400">No invoices found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-sm font-medium uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-4">Invoice #</th>
                  <th className="py-2 pr-4">Issued</th>
                  <th className="py-2 pr-4">Due</th>
                  <th className="py-2 pr-4">Total</th>
                  <th className="py-2 pr-4">Paid</th>
                  <th className="py-2 pr-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const paid = Math.max(inv.total - inv.outstandingAmount, 0);
                  return (
                    <tr key={inv.id} className="border-b last:border-0">
                      <td className="py-2 pr-4 font-mono text-sm text-slate-700">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-2 pr-4 text-slate-700">
                        {formatDate(inv.issuedDate)}
                      </td>
                      <td className="py-2 pr-4 text-slate-700">
                        {inv.dueDate
                          ? formatDate(inv.dueDate)
                          : NOT_PROVIDED}
                      </td>
                      <td className="py-2 pr-4 text-slate-700">
                        ${inv.total.toFixed(2)}
                      </td>
                      <td className="py-2 pr-4 text-slate-700">
                        ${paid.toFixed(2)}
                      </td>
                      <td className="py-2 pr-4">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-sm font-medium ${
                            inv.status === "Paid"
                              ? "bg-green-100 text-green-700"
                              : inv.status === "Overdue"
                                ? "bg-red-100 text-red-700"
                                : "bg-yellow-100 text-yellow-700"
                          }`}
                        >
                          {inv.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      </>}
    </div>
  );
}

function DetailField({
  label,
  value,
}: {
  label: string;
  value?: string | null;
}) {
  return (
    <div>
      <p className="text-sm font-medium uppercase tracking-wider text-slate-400">
        {label}
      </p>
      <p className="mt-0.5 text-sm text-slate-700">{value || NOT_PROVIDED}</p>
    </div>
  );
}

function Section({
  icon,
  title,
  loading,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  loading: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-700">
        {icon}
        {title}
      </div>
      {loading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="size-5 animate-spin text-slate-300" />
        </div>
      ) : (
        children
      )}
    </div>
  );
}
