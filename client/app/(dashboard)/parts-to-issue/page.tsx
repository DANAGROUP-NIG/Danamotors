"use client";
import { Suspense } from "react";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { PartsToIssuePage } from "@/features/job-cards/components/parts-issue/PartsToIssuePage";

export default function Page() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <PartsToIssuePage />
    </Suspense>
  );
}
