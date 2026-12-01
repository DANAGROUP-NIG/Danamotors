import Link from "next/link";
import { User } from "lucide-react";
import { NOT_PROVIDED, formatDateTime } from "@/lib/format";
import type { Appointment } from "../types/appointment.types";

type BookedVehicle = { vin?: string; make?: string; model?: string; registrationNumber?: string };

/** Who and what the booking is for: customer, vehicle, booked time and branch. */
export function BookingSummary({ appointment, showProfileLink = false }: { appointment: Appointment; showProfileLink?: boolean }) {
  const vehicle = appointment.vehicle as BookedVehicle | undefined;
  const customer = appointment.customer;
  const vehicleLine = [vehicle?.registrationNumber, [vehicle?.make, vehicle?.model].filter(Boolean).join(" "), vehicle?.vin].filter(Boolean).join(", ");
  return (
    <div className="flex items-start gap-4 rounded-xl border border-border bg-muted/40 p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <User className="size-5" aria-hidden="true" />
      </span>
      <dl className="min-w-0 text-sm">
        <dt className="sr-only">Customer</dt>
        <dd className="font-semibold">
          {customer ? `${customer.firstName} ${customer.lastName}` : "Customer not provided"}
          {customer?.phoneNumber && <span className="font-normal text-muted-foreground">, {customer.phoneNumber}</span>}
        </dd>
        <dt className="sr-only">Vehicle</dt>
        <dd>{vehicleLine || NOT_PROVIDED}</dd>
        <dt className="sr-only">Booked for</dt>
        <dd className="text-muted-foreground">
          Booked for {formatDateTime(appointment.scheduledAt)}
          {appointment.branch?.name && `, ${appointment.branch.name}`}
        </dd>
        {showProfileLink && customer && (
          <dd className="mt-1">
            <Link href={`/customers/${appointment.customerId}`} className="text-primary underline-offset-4 hover:underline">
              View customer profile
            </Link>
          </dd>
        )}
      </dl>
    </div>
  );
}
