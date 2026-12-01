"use client";

import { useState } from "react";
import Link from "next/link";
import { LogIn } from "lucide-react";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { StatusBadge } from "@/components/ui/table-components/StatusBadge";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { jobStageBadge } from "@/features/job-cards/lib/job-stage.logic";
import { useAppointment } from "../hooks/use-appointment";
import { canCheckInBooking } from "../lib/booking-actions";
import type { LinkedJobCard } from "../types/appointment.types";
import { AppointmentEditForm } from "./AppointmentEditForm";
import { BookingSummary } from "./BookingSummary";
import { CheckInVehicleDialog } from "./CheckInVehicleDialog";

export type BookingDialogMode = "details" | "check-in";

/**
 * A booking, opened from the appointments list or a link: who it is for, the booking itself
 * (reschedule, requests, cancel, did not come), its job card once checked in, and the check-in.
 * The check-in replaces this window rather than stacking on it.
 */
export function BookingDialog({ appointmentId, mode: initialMode, onClose }: { appointmentId: string; mode: BookingDialogMode; onClose: () => void }) {
  const [mode, setMode] = useState(initialMode);
  const { hasPermission } = useAuth();
  const query = useAppointment(appointmentId);
  const appointment = query.data?.appointment;

  if (appointment && mode === "check-in" && canCheckInBooking(appointment, hasPermission))
    return <CheckInVehicleDialog appointment={appointment} onClose={onClose} />;

  return (
    <ModalFame isOpen preventAccidentalClose onClose={onClose} title="Booking details" description="Change the booking before the vehicle arrives, or check the vehicle in to open its job card.">
      {query.isPending ? (
        <div role="status" aria-label="Loading booking">
          <LoadingSkeleton variant="detail" />
        </div>
      ) : query.isError || !appointment ? (
        <div role="alert" className="grid gap-3 text-sm">
          <p>The booking could not be loaded. It may have been deleted, or you may not have access to it.</p>
          <div>
            <Button type="button" variant="outline" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-5">
          <BookingSummary appointment={appointment} showProfileLink />
          {!!appointment.jobCards?.length && <LinkedJobs jobs={appointment.jobCards} />}
          {canCheckInBooking(appointment, hasPermission) && (
            <div>
              <Button type="button" onClick={() => setMode("check-in")} className="gap-1.5">
                <LogIn className="size-4" aria-hidden="true" />
                Check in vehicle
              </Button>
            </div>
          )}
          <AppointmentEditForm appointment={appointment} />
        </div>
      )}
    </ModalFame>
  );
}

function LinkedJobs({ jobs }: { jobs: LinkedJobCard[] }) {
  return (
    <section aria-label="Job card" className="grid gap-2">
      {jobs.map((job) => {
        const badge = job.stage ? jobStageBadge(job.stage, job.status ?? "") : null;
        return (
          <Link
            key={job.id}
            href={`/job-cards/${job.id}`}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3 text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>
              Job card <span className="font-medium tabular-nums">{job.jobNumber ?? "number pending"}</span>
            </span>
            {badge && <StatusBadge status={badge.label} tone={badge.tone} className="normal-case" />}
          </Link>
        );
      })}
    </section>
  );
}
