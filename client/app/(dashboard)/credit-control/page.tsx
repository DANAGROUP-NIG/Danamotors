import { CreditControlPage } from "@/features/credit-control/credit-control-page";

export const metadata = { title: "Credit Control - Dana Motors Limited" };

export default async function Page({ searchParams }: {
  searchParams: Promise<{ customerId?: string; jobCardId?: string; estimateId?: string }>;
}) {
  const params = await searchParams;
  return <CreditControlPage initialCustomerId={params.customerId} initialJobId={params.jobCardId} initialEstimateId={params.estimateId} />;
}
