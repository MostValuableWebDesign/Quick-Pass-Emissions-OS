import { PerformanceView, type PerformanceSearch } from "@/components/performance-view";

export default async function PerformancePage({
  searchParams,
}: {
  searchParams: Promise<PerformanceSearch>;
}) {
  return PerformanceView({ searchParams });
}
