import { Suspense } from "react";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { HelpPage } from "@/features/help/components/HelpPage";

export const metadata = { title: "Help - Dana Motors Limited" };

/** The chosen guide is kept in the address bar, read on the client inside this boundary. */
export default function Page() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <HelpPage />
    </Suspense>
  );
}
