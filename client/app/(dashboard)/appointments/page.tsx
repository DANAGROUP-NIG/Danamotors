import { Suspense } from "react";
import { AppointmentsPage } from "@/features/appointments";

export const metadata = { title: "Service & Enquiry Appointments - Dana Motors Limited" };

export default function Page() {
  // The list reads ?booking=<id> to open one booking.
  return (
    <Suspense>
      <AppointmentsPage />
    </Suspense>
  );
}
