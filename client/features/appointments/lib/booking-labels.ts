import type { Appointment } from "../types/appointment.types";

export type BookingStatus = NonNullable<Appointment["bookingStatus"]>;

/** The one mapping from a booking's stored status to what staff read. */
export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  BOOKED: "Booked",
  CONVERTED: "Job card opened",
  CANCELLED: "Booking cancelled",
  NO_SHOW: "Did not come",
};

export function bookingStatusLabel(status: string | null | undefined): string | null {
  return status && status in BOOKING_STATUS_LABELS ? BOOKING_STATUS_LABELS[status as BookingStatus] : null;
}
