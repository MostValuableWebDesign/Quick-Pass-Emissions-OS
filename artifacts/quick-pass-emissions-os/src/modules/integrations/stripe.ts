import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { requireAccess as check } from "../identity/boundary";
import { billingEnabled } from "../subscription/boundary";
import { total, type Catalog, type Selection } from "../subscription/policy";

const id = (prefix: string) =>
  z
    .string()
    .regex(new RegExp("^" + prefix + "_[a-zA-Z0-9]+$"))
    .max(128);
const test = { livemode: z.literal(false) };
const account = id("acct");
const customer = id("cus");
const subscription = id("sub");
const price = id("price");
const schedule = id("sub_sched");
const seconds = z.int().positive();
export const metadata = z.object({ workspace: z.string(), order: z.uuid() });
export const session = z.object({
  ...test,
  id: z.string().regex(/^cs_test_[a-zA-Z0-9]+$/),
  customer,
  mode: z.literal("subscription"),
  client_reference_id: z.uuid(),
  status: z.enum(["open", "complete", "expired"]),
  subscription: subscription.nullable(),
  url: z.string().nullable(),
  metadata,
});
const item = z.object({
  id: id("si"),
  quantity: z.int().positive(),
  current_period_start: seconds,
  current_period_end: seconds,
  price: z.object({ id: price }),
});
export const canonical = z.object({
  ...test,
  id: subscription,
  customer,
  metadata,
  cancel_at_period_end: z.boolean(),
  schedule: schedule.nullable(),
  status: z.enum(["active", "trialing", "past_due", "unpaid", "canceled"]),
  items: z.object({
    has_more: z.literal(false),
    data: z.array(item).min(1).max(2),
  }),
  latest_invoice: z.object({
    ...test,
    id: id("in"),
    customer,
    currency: z.literal("usd"),
    status: z.string(),
    amount_paid: z.int().nonnegative(),
    parent: z.object({ subscription_details: z.object({ subscription }) }),
  }),
});
export type Snapshot = z.infer<typeof canonical>;
export const stripeMode = () => process.env.QP_SUBSCRIPTIONS === "stripe-test";
export function config() {
  check(stripeMode() && billingEnabled());
  const env = process.env;
  const secret = z
    .string()
    .regex(/^sk_test_[A-Za-z0-9]{16,}$/)
    .parse(env.QP_STRIPE_TEST_SECRET);
  const signing = z
    .string()
    .regex(/^whsec_[A-Za-z0-9]{16,}$/)
    .parse(env.QP_STRIPE_TEST_WEBHOOK);
  check(
    secret !== env.STRIPE_SECRET_KEY && signing !== env.STRIPE_WEBHOOK_SECRET,
  );
  return {
    account: account.parse(env.QP_STRIPE_TEST_ACCOUNT),
    secret,
    signing,
    portal: id("bpc").parse(env.QP_STRIPE_TEST_PORTAL),
    prices: z
      .record(z.string(), z.object({ base: price, extra: price }))
      .parse(JSON.parse(env.QP_STRIPE_TEST_PRICES ?? "{}")),
    home: env.BETTER_AUTH_URL + "/settings/subscription",
  };
}

export function verify(
  raw: Buffer,
  header: string,
  secret: string,
  expected: string,
) {
  const fields = header.split(",").map((s) => s.trim());
  const times = fields.filter((s) => /^t=\d{10}$/.test(s));
  check(raw.length <= 65536 && header.length <= 1024 && times.length === 1);
  const t = times[0].slice(2);
  check(Math.abs(Date.now() / 1000 - Number(t)) <= 300);
  const mac = createHmac("sha256", secret)
    .update(t + ".")
    .update(raw)
    .digest();
  check(
    fields.some(
      (s) =>
        /^v1=[a-f0-9]{64}$/.test(s) &&
        timingSafeEqual(Buffer.from(s.slice(3), "hex"), mac),
    ),
  );
  const e = z
    .object({
      ...test,
      id: id("evt"),
      object: z.literal("event"),
      account: account.optional(),
      type: z.enum([
        "checkout.session.completed",
        "checkout.session.expired",
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
        "invoice.paid",
        "invoice.payment_failed",
      ]),
      data: z.object({ object: z.object({ ...test, customer }) }),
    })
    .parse(JSON.parse(raw.toString("utf8")));
  check(!e.account || e.account === expected);
  return { event: "test/" + e.id, customer: e.data.object.customer };
}

export function hosted(url: string | null, portal = false) {
  check(url);
  const u = new URL(url);
  check(
    !u.username &&
      !u.password &&
      u.origin ===
        (portal ? "https://billing.stripe.com" : "https://checkout.stripe.com"),
  );
  return u.href;
}
export type Line = { price: string; quantity: number };
export function lines(
  book: Catalog,
  s: Selection,
  prices: ReturnType<typeof config>["prices"],
) {
  const ids = prices[[book.version, s.tier, s.interval].join(":")];
  check(ids && ids.base !== ids.extra);
  const { extras } = total(book, s);
  return [
    { price: ids.base, quantity: 1 },
    ...(extras ? [{ price: ids.extra, quantity: extras }] : []),
  ];
}
export function match(remote: Snapshot, expected: Line[]) {
  const items = remote.items.data;
  check(
    items.length === expected.length &&
      expected.every(({ price, quantity }) =>
        items.some((i) => i.price.id === price && i.quantity === quantity),
      ),
  );
  check(
    items.every(
      (i) =>
        i.current_period_start === items[0].current_period_start &&
        i.current_period_end === items[0].current_period_end,
    ),
  );
  return items[0];
}
function encode(body: URLSearchParams, key: string, value: unknown) {
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value))
      encode(body, key ? key + "[" + k + "]" : k, v);
  } else if (value !== undefined) body.append(key, String(value));
}
// Deliberately private transport. No request URL, price or merchant supplied by a browser.
export async function processor() {
  const c = config();
  async function call<T>(
    schema: z.ZodType<T>,
    path: string,
    data?: object,
    key?: string,
  ) {
    const body = new URLSearchParams();
    if (data) encode(body, "", data);
    const response = await fetch("https://api.stripe.com/v1/" + path, {
      method: data ? "POST" : "GET",
      body: data ? body : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(4000),
      headers: {
        Authorization: "Bearer " + c.secret,
        "Stripe-Version": "2025-06-30.basil",
        ...(key ? { "Idempotency-Key": "qp-saas-" + key } : {}),
      },
    });
    if (!response.ok) throw Error("Subscription provider unavailable");
    return schema.parse(await response.json());
  }
  check((await call(z.object({ id: account }), "account")).id === c.account);
  return {
    account: c.account,
    async customer(workspace: string) {
      const result = await call(
        z.object({
          ...test,
          id: customer,
          metadata: z.object({ workspace: z.literal(workspace) }),
        }),
        "customers",
        { metadata: { workspace } },
        workspace,
      );
      return result.id;
    },
    async portal(cus: string, workspace: string) {
      await call(
        z.object({
          ...test,
          id: z.literal(cus),
          metadata: z.object({ workspace: z.literal(workspace) }),
        }),
        "customers/" + customer.parse(cus),
      );
      const disabled = z.object({ enabled: z.literal(false) });
      const settings = await call(
        z.object({
          ...test,
          id: z.literal(c.portal),
          active: z.literal(true),
          features: z.object({
            subscription_update: disabled,
            subscription_cancel: disabled,
            payment_method_update: z.object({ enabled: z.literal(true) }),
          }),
        }),
        "billing_portal/configurations/" + c.portal,
      );
      const p = await call(
        z.object({
          ...test,
          customer: z.literal(cus),
          configuration: z.literal(settings.id),
          url: z.string(),
        }),
        "billing_portal/sessions",
        {
          customer: customer.parse(cus),
          configuration: c.portal,
          return_url: c.home,
        },
      );
      return hosted(p.url, true);
    },
    async checkout(
      cus: string,
      workspace: string,
      order: string,
      items: Line[],
      promo: number,
    ) {
      const metadata = { workspace, order };
      return call(
        session,
        "checkout/sessions",
        {
          mode: "subscription",
          payment_method_types: ["card"],
          customer: customer.parse(cus),
          metadata,
          client_reference_id: order,
          subscription_data: {
            metadata,
            trial_period_days: promo || undefined,
          },
          line_items: items,
          success_url: c.home,
          cancel_url: c.home,
        },
        order,
      );
    },
    async session(sid: string) {
      check(/^cs_test_[a-zA-Z0-9]+$/.test(sid));
      return call(session, "checkout/sessions/" + sid);
    },
    async read(sub: string) {
      return call(
        canonical,
        "subscriptions/" + subscription.parse(sub) + "?expand[]=latest_invoice",
      );
    },
    async prices(book: Catalog, s: Selection) {
      const items = lines(book, s, c.prices);
      const amounts = total(book, s);
      await Promise.all(
        items.map(({ price }, index) =>
          call(
            z.object({
              ...test,
              id: z.literal(price),
              currency: z.literal("usd"),
              unit_amount: z.literal(index ? amounts.rate : amounts.base),
              active: z.literal(true),
              billing_scheme: z.literal("per_unit"),
              transform_quantity: z.null(),
              recurring: z.object({
                interval: z.literal(s.interval === "annual" ? "year" : "month"),
                interval_count: z.literal(1),
                usage_type: z.literal("licensed"),
              }),
            }),
            "prices/" + price,
          ),
        ),
      );
      return items;
    },
    async update(
      sub: Snapshot,
      order: string,
      change: "upgrade" | "cancel" | "resume",
      items: Line[],
      starts: number,
      approved: number,
    ) {
      const path = "subscriptions/" + sub.id;
      const meta = { order };
      const receipt = z.object({
        ...test,
        id: z.literal(sub.id),
        customer: z.literal(sub.customer),
      });
      if (sub.schedule)
        await call(
          z.object({ ...test, id: z.literal(sub.schedule) }),
          "subscription_schedules/" + sub.schedule + "/release",
          {},
          order + "-release",
        );
      if (change !== "upgrade") {
        return call(
          receipt,
          path,
          { cancel_at_period_end: change === "cancel", metadata: meta },
          order,
        );
      }
      const details = {
        items: [
          ...sub.items.data.map((i) => ({ id: i.id, deleted: true })),
          ...items,
        ],
        proration_date: Math.floor(starts / 1000),
        proration_behavior: "always_invoice",
      };
      await call(
        z.object({
          ...test,
          currency: z.literal("usd"),
          amount_due: z.literal(approved),
          customer: z.literal(sub.customer),
        }),
        "invoices/create_preview",
        {
          customer: sub.customer,
          subscription: sub.id,
          subscription_details: details,
        },
      );
      return call(
        receipt,
        path,
        { ...details, payment_behavior: "error_if_incomplete", metadata: meta },
        order,
      );
    },
    async defer(
      sub: Snapshot,
      workspace: string,
      order: string,
      items: Line[],
    ) {
      const bound = z.object({
        ...test,
        id: schedule,
        subscription: z.literal(sub.id),
        customer: z.literal(sub.customer),
      });
      const plan = sub.schedule
        ? await call(bound, "subscription_schedules/" + sub.schedule)
        : await call(
            bound,
            "subscription_schedules",
            { from_subscription: sub.id },
            order + "-create",
          );
      const first = sub.items.data[0];
      const phases = [
        {
          start_date: first.current_period_start,
          end_date: first.current_period_end,
          items: sub.items.data.map((i) => ({
            price: i.price.id,
            quantity: i.quantity,
          })),
        },
        {
          start_date: first.current_period_end,
          iterations: 1,
          items,
          metadata: { workspace, order },
          proration_behavior: "none",
        },
      ];
      const saved = await call(
        bound.extend({
          id: z.literal(plan.id),
          metadata: z.object({ order: z.literal(order) }),
        }),
        "subscription_schedules/" + plan.id,
        {
          metadata: { order },
          end_behavior: "release",
          phases,
          proration_behavior: "none",
        },
        order,
      );
      return saved.id;
    },
  };
}
