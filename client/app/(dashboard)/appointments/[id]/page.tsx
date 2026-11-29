import { redirect } from "next/navigation";
import { bookingHref } from "@/features/appointments/lib/booking-actions";

/** Bookings open in the appointments list. Kept so saved links and older notifications still work. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(bookingHref(id));
}
