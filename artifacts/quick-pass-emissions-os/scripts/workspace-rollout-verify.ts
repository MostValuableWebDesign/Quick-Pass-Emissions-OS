import "dotenv/config";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { guardStatus } from "../src/lib/tenancy/guard";
import { QUICK_PASS_BUSINESS_ID } from "../src/lib/tenancy/backfill";

// Read-only legacy workspace checks. This cannot authorize a release.
// It only reads: no records, triggers, payments or emails are created or changed.
//
//   pnpm exec tsx scripts/workspace-rollout-verify.ts [--app-url=http://127.0.0.1:PORT]
//
// On the disposable fixture only, with --app-url it also opens the public payment page of one existing sent invoice (a plain
// GET; opening a link never creates a Stripe invoice) and the public health check.
type Check = { check: string; passed: boolean; detail: string };

async function main() {
  const appUrl = process.argv
    .find((a) => a.startsWith("--app-url="))
    ?.slice(10);
  const client = new PrismaClient();
  const checks: Check[] = [];
  const add = (check: string, passed: boolean, detail: string) =>
    checks.push({ check, passed, detail });
  try {
    // Never send a payment token to a caller-supplied service.
    if (
      appUrl &&
      !(
        /^http:\/\/127\.0\.0\.1:\d+$/.test(appUrl) &&
        process.env.DATABASE_URL === process.env.TEST_DATABASE_URL &&
        new URL(process.env.DATABASE_URL ?? "").hostname === "127.0.0.1" &&
        /^\/quick_pass_verify_[a-f0-9]{32}_test$/.test(
          new URL(process.env.DATABASE_URL ?? "").pathname,
        )
      )
    )
      throw Error();
    const [objects] = await client.$queryRawUnsafe<
      {
        creation: number;
        notifications: number;
        collections: number;
        unfinished: number;
      }[]
    >(await readFile("review/replit-profile.sql", "utf8"));
    add(
      "Schedule notifications",
      objects.notifications === 13,
      `${objects.notifications} of 13 verified`,
    );
    add(
      "Collection guard definitions",
      objects.collections === 5,
      `${objects.collections} of 5 verified`,
    );
    add(
      "Migration ledger has no unfinished entries",
      objects.unfinished === 0,
      `${objects.unfinished} unfinished`,
    );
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
      guard.creationGate && objects.creation === 1,
      objects.creation === 1 ? "verified" : "missing or unexpected",
    );
    const [enabled] = await client.$queryRaw<{ disabled: number }[]>`
      SELECT count(*)::int AS disabled FROM pg_trigger
      WHERE tgname IN ('business_scope_guard', 'business_ownership_gate') AND tgenabled = 'D'`;
    add(
      "Guard triggers enabled",
      enabled.disabled === 0,
      `${enabled.disabled} disabled`,
    );

    const business = await client.business.findUnique({
      where: { id: QUICK_PASS_BUSINESS_ID },
    });
    add(
      "Quick Pass workspace exists",
      !!business,
      business ? "present" : "missing",
    );
    add(
      "Record ownership verified",
      !!business?.ownershipVerifiedAt,
      business?.ownershipVerifiedAt ? "verified" : "not verified",
    );
    const stations = await client.station.count({
      where: { businessId: QUICK_PASS_BUSINESS_ID },
    });
    add(
      "Quick Pass station registered",
      stations > 0,
      `${stations} station(s)`,
    );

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
    add(
      "Every record belongs to a business",
      missing === 0,
      `${missing} without a business`,
    );

    const managers = await client.user.findMany({
      where: { role: { in: ["OWNER", "ADMIN"] }, active: true },
      select: { role: true, allStations: true, businessWideAccess: true },
    });
    const kept = managers.filter(
      (m) => m.allStations && m.businessWideAccess,
    ).length;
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
      add(
        "App health check responds",
        health?.status === 200,
        `HTTP ${health?.status ?? "none"}`,
      );
      const sent = await client.dealerInvoice.findFirst({
        where: {
          state: "SENT",
          archivedAt: null,
          stripePaymentToken: { not: null },
        },
        orderBy: { sentDate: "desc" },
        select: { stripePaymentToken: true },
      });
      if (sent?.stripePaymentToken) {
        const res = await fetch(
          new URL(`/api/invoices/pay/${sent.stripePaymentToken}`, appUrl),
          {
            redirect: "manual",
          },
        ).catch(() => null);
        // 200 = payable page shown; 410 = already paid/closed. Either proves the link resolves.
        add(
          "Existing payment link opens",
          res?.status === 200 || res?.status === 410,
          `HTTP ${res?.status ?? "none"}${res?.status === 410 ? " (already settled)" : ""}`,
        );
      } else
        add(
          "Existing payment link opens",
          true,
          "no sent invoice with a link to check",
        );
    }
  } finally {
    await client.$disconnect();
  }
  for (const c of checks)
    console.log(`${c.passed ? "PASS" : "FAIL"} · ${c.check} · ${c.detail}`);
  const failed = checks.filter((c) => !c.passed).length;
  console.log(
    failed
      ? `${failed} check(s) failed. Stop: see REPLIT_SCHEMA_REHEARSAL.md.`
      : `All ${checks.length} checks passed.`,
  );
  if (failed) process.exitCode = 2;
}

main().catch(() => {
  console.error(
    "Rollout verification stopped. Check the isolated configuration and database permissions.",
  );
  process.exitCode = 1;
});
