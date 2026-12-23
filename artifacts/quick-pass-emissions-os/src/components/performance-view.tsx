import { StationReports } from "@/components/station-reports";
import { independentReports, reportView } from "@/modules/gcaf/retrieval/view";
import { requireRole } from "@/lib/require-role";
import { db } from "@/lib/db";
import { readDashboard, resolveDashboardQuery } from "@/modules/station/dashboard-service";
import { PerformanceDashboard } from "@/components/performance-dashboard";
import { normalizeDashboardLayout } from "@/components/performance-dashboard-layout";
import { ZodError } from "zod";
import { BusinessError } from "@/modules/phase2";
import { businessFeaturePolicy } from "@/modules/business-features/policy";
import { readCertificatePortalStatusForRender } from "@/modules/certificates/portal";

export type PerformanceSearch = Record<string, string | string[] | undefined>;

/** One reporting implementation for the original URL and the Emissions home. */
export async function PerformanceView({
  searchParams,
}: {
  searchParams: Promise<PerformanceSearch>;
}) {
  const user = await requireRole(["OWNER"]);
  if (independentReports(user)) {
    const q = await searchParams;
    const data = await reportView(user.id, {
      stationId: typeof q.stationId === "string" ? q.stationId : undefined,
      start: typeof q.start === "string" ? q.start : undefined,
      end: typeof q.end === "string" ? q.end : undefined,
    });
    return <StationReports mode="performance" data={data} />;
  }
  const featurePolicy = await businessFeaturePolicy(db);
  const features = featurePolicy.features;
  let query;
  try {
    query = resolveDashboardQuery(await searchParams);
  } catch (error) {
    if (!(error instanceof BusinessError || error instanceof ZodError))
      throw error;
    return (
      <section className="panel">
        <h1>Performance</h1>
        <p className="notice" role="alert">
          Enter both custom dates in order, ending today or earlier, and select
          a valid report period and employee.
        </p>
        <a href="/performance">Return to today’s report</a>
      </section>
    );
  }
  let initial;
  let savedLayout;
  let sourceConnected: boolean;
  try {
    [initial, savedLayout, sourceConnected] = await Promise.all([
      readDashboard(user.id, query),
      db.performancePanelLayout.findUnique({
        where: { userId: user.id },
        select: { layout: true },
      }),
      readCertificatePortalStatusForRender().then((status) => status.connected),
    ]);
  } catch (error) {
    if (!(error instanceof BusinessError)) throw error;
    const params = new URLSearchParams({
      period: "7",
      ...(query.employee ? { employee: query.employee } : {}),
    });
    return (
      <section className="panel">
        <h1>Performance</h1>
        <p role="alert">{error.message}</p>
        <a href={`/performance?${params}`}>Return to a shorter trend</a>
      </section>
    );
  }
  if (!features.payrollTracking) {
    initial.employees = [];
    initial.payPlan = { ...initial.payPlan, profiles: [], adjustments: [] };
    initial.summary = {
      ...initial.summary,
      baseCents: null,
      commissionCents: null,
      payCents: null,
    };
  }
  if (!features.commissions) {
    initial.commissionProgress = { ...initial.commissionProgress, days: [] };
    initial.series = initial.series.map((day) => ({ ...day, commissionCents: null }));
    initial.employees = initial.employees.map((employee) => ({
      ...employee,
      commissionCents: null,
      commissionDays: undefined,
    }));
    initial.summary = { ...initial.summary, commissionCents: null };
  }
  return (
    <PerformanceDashboard
      key={`${user.id}:${query.start}:${query.end}:${query.trendDays}:${query.employee ?? ""}`}
      initial={initial}
      initialLayout={normalizeDashboardLayout(savedLayout?.layout)}
      layoutAccountId={user.id}
      features={features}
      sourceConnected={sourceConnected}
      canConfigure={user.role === "OWNER"}
    />
  );
}
