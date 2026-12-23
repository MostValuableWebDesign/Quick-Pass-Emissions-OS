import { audit, type Catalog } from "@/modules/subscription/policy";
import { requireAccess as check } from "@/modules/identity/boundary";
export const pages = [
  "Overview",
  "Customers",
  "Onboarding & Station Verification",
  "Subscriptions",
  "Plans & Pricing",
  "Platform Activity",
  "Integration Health",
  "Support",
  "Security & Audit",
] as const;
export const [
  overview,
  customers,
  claims,
  subscriptions,
  pricing,
  activity,
  health,
  support,
  security,
] = pages;
export type Page = (typeof pages)[number];
export const rights = {
  Director: pages,
  Trust: [customers, claims],
  Revenue: [overview, subscriptions, pricing],
  Operations: [activity, health],
  Support: [support],
  Audit: [activity, security],
} satisfies Record<string, readonly Page[]>;
export type Duty = keyof typeof rights;
export type Release = {
  version: number;
  effective: Date;
  terms: Catalog;
  days: number;
  promo: number;
};
export const initial: Release = {
  version: 1,
  effective: new Date(0),
  terms: audit,
  days: 14,
  promo: 0,
};
export function effective(releases: Release[], at: Date) {
  const r = releases
    .filter((x) => x.effective <= at)
    .sort((a, b) => b.version - a.version)[0];
  check(r);
  return r;
}
