import { afterEach, expect, it, vi } from "vitest";
import { businessDate } from "@/lib/time";
import type { Tx } from "@/modules/identity/account";
import { hash, render, type Notice } from "@/modules/integrations/messages";
const from = "sender@one.test",
  to = "owner@one.test",
  business = "one";
const invoice = {
  id: "item",
  number: "INV-1",
  version: 2,
  state: "SENT",
  totalCents: 12000,
  dueDate: "2025-01-31",
  collectionPause: null,
  payments: [{ businessId: "one", amountCents: 7000 }],
};
function route(purpose: Notice["purpose"], dealer = false) {
  const station = dealer ? null : "east";
  const source = "item";
  vi.stubEnv(
    "QP_MAIL_ROUTES",
    JSON.stringify([
      {
        business,
        purpose,
        station,
        from,
        to,
        expires: new Date(Date.now() + 60000).toISOString(),
        ...(dealer
          ? {
              invoice: source,
              approval: hash(
                JSON.stringify([
                  business,
                  purpose,
                  source,
                  2,
                  "INV-1",
                  invoice.dueDate,
                  5000,
                  from,
                  to,
                ]),
              ),
            }
          : {}),
      },
    ]),
  );
  return { business, purpose, station, source };
}
function database() {
  const grants = [
    { kind: "sender", binding: from, enabled: true },
    { kind: "recipient", binding: to, enabled: true },
  ];
  const policy = {
    id: "policy",
    stationId: null,
    target: "",
    effectiveDate: "2025-01-01",
  };
  const digest = {
    ...policy,
    section: "digest",
    settings: {
      enabled: true,
      sender: from,
      recipient: to,
      at: "16:00",
      days: [1],
    },
  };
  const stock = {
    ...policy,
    section: "stock",
    settings: {
      minimumOrder: 300,
      reorderPoint: 50,
      leadDays: 1,
      windowDays: 10,
    },
  };
  const rows = vi.fn(
    async (query: TemplateStringsArray, ...args: unknown[]) => {
      expect(args).toContain(business);
      const sql = query.join("?");
      if (sql.includes("ConfigurationGrant")) return grants;
      if (sql.includes("ConfigurationRevision")) return [digest, stock];
      return [{ ok: true }];
    },
  );
  return {
    $queryRaw: rows,
    businessSetting: {
      findFirst: async () => ({
        features: { dailyOwnerEmail: true, dealershipBilling: true },
      }),
    },
    gcafVisit: { count: async () => 14 },
    configurationRun: {
      findFirstOrThrow: async () => ({
        day: businessDate(),
        policy: {
          memberRevision: 1,
          member: { revision: 1, state: "ACTIVE", role: "OWNER" },
        },
      }),
    },
    dealerInvoice: { findFirstOrThrow: async () => structuredClone(invoice) },
    dealerCollectionMail: { findFirst: async () => ({ id: "consent" }) },
    gcafReport: {
      findFirstOrThrow: async () => ({
        jobId: "item",
        capturedAt: new Date(),
        summary: { balance: 41 },
      }),
    },
  };
}
afterEach(() => vi.unstubAllEnvs());
it("binds the owner report and threshold incident to an authorized station", async () => {
  const tx = database() as unknown as Tx;
  const report = route("DIGEST");
  expect((await render(tx, report)).text).toContain("14 imported visits");
  await expect(render(tx, { ...report, station: "west" })).rejects.toThrow();
  const alert = route("CERTIFICATE");
  expect((await render(tx, alert)).text).toContain("41 unused");
  await expect(render(tx, { ...alert, source: "older" })).rejects.toThrow();
});
it.each(["INVOICE", "COLLECTION"] as const)(
  "requires the authorized %s snapshot including all payments",
  async (purpose) => {
    const mock = database(),
      tx = mock as unknown as Tx;
    const request = route(purpose, true);
    expect((await render(tx, request)).text).toContain("$50.00");
    await expect(
      render(tx, { ...request, business: "quick-pass" }),
    ).rejects.toThrow();
    await expect(
      render(tx, { ...request, source: "another" }),
    ).rejects.toThrow();
    mock.dealerInvoice.findFirstOrThrow = async () => ({
      ...invoice,
      version: 3,
    });
    await expect(render(tx, request)).rejects.toThrow();
  },
);
