import type { Appointment } from "../types/appointment.types";

/** Bookings open in the appointments list; this is the one address for a booking. */
export function bookingHref(id: string): string {
  return `/appointments?booking=${encodeURIComponent(id)}`;
}

/** A booked vehicle can be checked in once: checking in opens its job card. */
export function canCheckInBooking(
  appointment: Pick<Appointment, "bookingStatus" | "status" | "jobCards">,
  hasPermission: (permission: string) => boolean,
): boolean {
  return (
    (appointment.bookingStatus ?? "BOOKED") === "BOOKED" &&
    !appointment.jobCards?.length &&
    hasPermission("jobcard:create") &&
    hasPermission("appointment:update") &&
    appointment.status !== "Completed" &&
    appointment.status !== "Cancelled"
  );
}
