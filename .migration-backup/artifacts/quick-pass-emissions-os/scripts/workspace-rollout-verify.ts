import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { guardStatus } from "../src/lib/tenancy/guard";
import { QUICK_PASS_BUSINESS_ID } from "../src/lib/tenancy/backfill";

// Read-only operator check, run right after `db:tenancy-backfill` following Publish.
// It only reads: no records, triggers, payments or emails are created or changed.
//
//   pnpm exec tsx scripts/workspace-rollout-verify.ts [--app-url=https://…]
//
// With --app-url it also opens the public payment page of one existing sent invoice (a plain
// GET; opening a link never creates a Stripe invoice) and the public health check.
type Check = { check: string; passed: boolean; detail: string };

async function main() {
  const appUrl = process.argv.find((a) => a.startsWith("--app-url="))?.slice(10);
  const client = new PrismaClient();
  const checks: Check[] = [];
  const add = (check: string, passed: boolean, detail: string) =>
    checks.push({ check, passed, detail });
  try {
    const guard = await guardStatus(client);
    add(
      "Database guard function installed",
      guard.functionInstalled,
      guard.functionInstalled ? "enforce_business_scope() present" : "missing",
    );
    add(
      "Guard trigger on every business table",
      guard.tables > 0 && guard.guarded === guard.tables,
      `${guard.guarded} of ${guard.tables} tables`,
    );
    add(
      "New-business ownership gate installed",
      guard.creationGate,
      guard.creationGate ? "present" : "missing",
    );
    const [enabled] = await client.$queryRaw<{ disabled: number }[]>`
      SELECT count(*)::int AS disabled FROM pg_trigger
      WHERE tgname IN ('business_scope_guard', 'business_ownership_gate') AND tgenabled = 'D'`;
    add("Guard triggers enabled", enabled.disabled === 0, `${enabled.disabled} disabled`);

    const business = await client.business.findUnique({ where: { id: QUICK_PASS_BUSINESS_ID } });
    add("Quick Pass workspace exists", !!business, business ? business.name : "missing");
    add(
      "Record ownership verified",
      !!business?.ownershipVerifiedAt,
      business?.ownershipVerifiedAt?.toISOString() ?? "not verified",
    );
    const stations = await client.station.count({ where: { businessId: QUICK_PASS_BUSINESS_ID } });
    add("Quick Pass station registered", stations > 0, `${stations} station(s)`);

    const tables = await client.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND column_name = 'businessId'
        AND table_name NOT IN ('Business', 'Station')`;
    let missing = 0;
    for (const { table_name } of tables) {
      const [row] = await client.$queryRawUnsafe<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM "${table_name.replaceAll('"', '""')}" WHERE "businessId" IS NULL`,
      );
      missing += row.count;
    }
    add("Every record belongs to a business", missing === 0, `${missing} without a business`);

    const managers = await client.user.findMany({
      where: { role: { in: ["OWNER", "ADMIN"] }, active: true },
      select: { role: true, allStations: true, businessWideAccess: true },
    });
    const kept = managers.filter((m) => m.allStations && m.businessWideAccess).length;
    add(
      "Existing Owners and Managers kept their access",
      kept === managers.length,
      `${kept} of ${managers.length} active Owner/Manager accounts have all stations and business-wide records`,
    );

    const invoices = await client.dealerInvoice.count();
    const ownedInvoices = await client.dealerInvoice.count({
      where: { businessId: QUICK_PASS_BUSINESS_ID },
    });
    add(
      "Existing invoices belong to Quick Pass",
      invoices === ownedInvoices,
      `${ownedInvoices} of ${invoices}`,
    );

    if (appUrl) {
      const health = await fetch(new URL("/healthz", appUrl)).catch(() => null);
      add("App health check responds", health?.status === 200, `HTTP ${health?.status ?? "none"}`);
      const sent = await client.dealerInvoice.findFirst({
        where: { state: "SENT", archivedAt: null, stripePaymentToken: { not: null } },
        orderBy: { sentDate: "desc" },
        select: { number: true, stripePaymentToken: true },
      });
      if (sent?.stripePaymentToken) {
        const res = await fetch(new URL(`/api/invoices/pay/${sent.stripePaymentToken}`, appUrl), {
          redirect: "manual",
        }).catch(() => null);
        // 200 = payable page shown; 410 = already paid/closed. Either proves the link resolves.
        add(
          `Existing payment link opens (${sent.number})`,
          res?.status === 200 || res?.status === 410,
          `HTTP ${res?.status ?? "none"}${res?.status === 410 ? " (already settled)" : ""}`,
        );
      } else add("Existing payment link opens", true, "no sent invoice with a link to check");
    }
  } finally {
    await client.$disconnect();
  }
  for (const c of checks) console.log(`${c.passed ? "PASS" : "FAIL"} · ${c.check} · ${c.detail}`);
  const failed = checks.filter((c) => !c.passed).length;
  console.log(
    failed
      ? `${failed} check(s) failed. Stop: follow "If workspace setup fails" in ROLLOUT_REHEARSAL.md.`
      : `All ${checks.length} checks passed.`,
  );
  if (failed) process.exitCode = 2;
}

main().catch((error) => {
  console.error(
    "Rollout verification could not run:",
    error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/g, "[url]") : "error",
  );
  process.exitCode = 1;
});
