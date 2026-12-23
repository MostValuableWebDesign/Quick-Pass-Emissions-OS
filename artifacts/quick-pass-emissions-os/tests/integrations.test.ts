import { expect, vi, describe, it, afterEach, beforeEach } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { transport } from "@/modules/integrations/delivery";
import {
  verify,
  hosted,
  processor,
  match,
  lines,
} from "@/modules/integrations/stripe";
import { audit, type Selection } from "@/modules/subscription/policy";
import {
  stripeFixture,
  eventBody,
  signature,
  prices,
} from "./integration-fixtures";
describe("isolated subscription provider contracts", () => {
  beforeEach(() => {
    const url =
      "postgresql://test@127.0.0.1:5432/drill_" + "1".repeat(32) + "_test";
    for (const [k, v] of Object.entries({
      DATABASE_URL: url,
      TEST_DATABASE_URL: url,
      QP_OPERATIONS: "1",
      QP_IDENTITY_MODE: "isolated",
      QP_ONBOARDING: "isolated",
      GCAF_SYNTHETIC_ONLY: "1",
      QP_TEST_MAILBOX: "fixture",
      QP_ENROLL_PIN: randomUUID(),
      BETTER_AUTH_URL: "http://127.0.0.1:3000",
    }))
      vi.stubEnv(k, v);
    for (const key of [
      "QP_SUBSCRIPTION_KEY",
      "QP_IDENTITY_KEY",
      "BETTER_AUTH_SECRET",
      "GCAF_FIXTURE_KEY",
    ])
      vi.stubEnv(key, randomBytes(32).toString("hex"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it("requires exact signed bytes, current time, a test event and the pinned merchant", () => {
    const body = eventBody(),
      secret = "whsec_" + "s".repeat(32);
    const parse = (b: Buffer, h = signature(b)) =>
      verify(b, h, secret, "acct_test");
    expect(parse(body)).toEqual({
      event: "test/evt_one",
      customer: "cus_saas",
    });
    expect(() => parse(eventBody("cus_other"), signature(body))).toThrow();
    expect(() =>
      parse(body, signature(body, Math.floor(Date.now() / 1000) - 301)),
    ).toThrow();
    for (const patch of [
      { livemode: true },
      { account: "acct_wrong" },
      { type: "charge.refunded" },
    ])
      expect(() =>
        parse(
          Buffer.from(
            JSON.stringify({ ...JSON.parse(body.toString()), ...patch }),
          ),
        ),
      ).toThrow();
  });
  it("rejects live keys and portal redirects outside the hosted origin", async () => {
    const { send } = stripeFixture();
    vi.stubEnv("QP_STRIPE_TEST_SECRET", "sk_live_" + "a".repeat(32));
    await expect(processor()).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(() =>
      hosted("https://billing.stripe.com.other.test", true),
    ).toThrow();
  });
  it("binds each mailbox to its verified domain, stable delivery key and receipt", async () => {
    const domain = randomUUID(),
      receipt = randomUUID();
    vi.stubEnv(
      "QP_MAIL_CONNECTIONS",
      JSON.stringify([
        {
          business: "one",
          domain,
          key: "re_fixture_" + "1".repeat(32),
          port: 6001,
        },
      ]),
    );
    expect(() => transport("two")).toThrow();
    expect(() => transport("quick-pass")).toThrow();
    const m = transport("one")!;
    const message = {
      from: "owner@one.test",
      to: "customer@example.test",
      subject: "Test",
      text: "Test",
    };
    const requests = vi.fn(async (url: string, opts: RequestInit) => {
      expect(url.startsWith("http://127.0.0.1:6001/")).toBe(true);
      expect(opts.redirect).toBe("error");
      if (url.includes("domains/"))
        return Response.json({
          id: domain,
          name: "one.test",
          status: "verified",
        });
      if (opts.method === "POST") {
        expect(new Headers(opts.headers).get("Idempotency-Key")).toBe(
          "mail/one",
        );
        expect(JSON.parse(String(opts.body)).to).toEqual([message.to]);
        return Response.json({ id: receipt });
      }
      return Response.json({ id: receipt, last_event: "bounced" });
    });
    vi.stubGlobal("fetch", requests);
    await expect(
      m.submit("one", { ...message, from: "owner@two.test" }),
    ).rejects.toThrow();
    await expect(
      m.submit("one", { ...message, to: "outside@example.com" }),
    ).rejects.toThrow();
    const ref = await m.submit("one", message);
    expect(await m.track(ref)).toBe("BOUNCED");
    expect(
      requests.mock.calls.filter(([, v]) => v.method === "POST"),
    ).toHaveLength(1);
  });
  it("prices annual add-ons, checks renewal items, previews upgrades and defers downgrades", async () => {
    const { calls, state } = stripeFixture();
    const api = await processor(),
      order = randomUUID();
    state.order = order;
    const annual: Selection = {
      tier: "Professional",
      interval: "annual",
      sites: ["one", "two", "three"],
    };
    const items = await api.prices(audit, annual);
    expect(items).toEqual([
      { price: "price_year", quantity: 1 },
      { price: "price_location", quantity: 2 },
    ]);
    const current = await api.read("sub_saas");
    expect(() => match(current, items)).toThrow();
    expect(
      match(
        current,
        lines(
          audit,
          { ...annual, sites: ["one"], interval: "monthly" },
          prices,
        ),
      ).id,
    ).toBe("si_a");
    await expect(
      api.update(current, order, "upgrade", items, Date.now(), 999),
    ).rejects.toThrow();
    expect(calls.has("subscriptions/sub_saas")).toBe(false);
    await api.update(current, order, "upgrade", items, Date.now(), 3500);
    expect(calls.get("subscriptions/sub_saas")?.get("payment_behavior")).toBe(
      "error_if_incomplete",
    );
    for (const change of ["cancel", "resume"] as const) {
      await api.update(current, randomUUID(), change, [], Date.now(), 0);
      expect(
        calls.get("subscriptions/sub_saas")?.get("cancel_at_period_end"),
      ).toBe(String(change === "cancel"));
    }
    await api.defer(current, "space", order, items);
    expect(
      calls
        .get("subscription_schedules/sub_sched_demo")
        ?.get("phases[1][items][1][quantity]"),
    ).toBe("2");
  });
});
