import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import {
  operations,
  permitted,
  stepUp,
  type Command,
} from "@/modules/operations/permissions";
import { screens, visible } from "@/modules/operations/screens";
import { operationsEnabled } from "@/modules/identity/boundary";

const origin = "http://127.0.0.1:9001";
const secret = () => randomBytes(32).toString("hex");
const src = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
  (p) => /\.tsx?$/.test(p),
);
const files = src.map((p) => [p, readFileSync("src/" + p, "utf8")] as const);
const pages = src.filter((p) => p.endsWith("/page.tsx"));
const routes = src.filter((p) => p.endsWith("/route.ts"));
const jobs = readdirSync("scripts").filter((p) =>
  /^(jobs(-worker)?|.*-job)\.ts$/.test(p),
);
const path = (p: string) =>
  p
    .replace(/^app/, "")
    .replace(/\/(page.tsx|route.ts)$/, "")
    .replace(/\/\([^)]+\)/g, "")
    .replace(/\[[^\]]+\]/g, "fixture") || "/";
const testRoute = (p: string, method = "GET", action = false) =>
  proxy(
    new NextRequest(origin + p, {
      method,
      headers: action ? { "next-action": "fixture" } : {},
    }),
  );

describe("operational application surface", () => {
  beforeEach(() => {
    const url =
      "postgresql://127.0.0.1:1/drill_" + secret().slice(0, 32) + "_test";
    for (const [k, v] of Object.entries({
      DATABASE_URL: url,
      TEST_DATABASE_URL: url,
      EXPECTED_DATABASE_ID: "",
      REPLIT_DEPLOYMENT: "",
      TENANT_DATABASE_URL: "",
      QP_IDENTITY_MODE: "isolated",
      QP_OPERATIONS: "1",
      GCAF_SYNTHETIC_ONLY: "1",
      GCAF_FIXTURE_KEY: secret(),
      QP_IDENTITY_KEY: secret(),
      BETTER_AUTH_SECRET: secret(),
      BETTER_AUTH_URL: origin,
    }))
      vi.stubEnv(k, v);
    expect(operationsEnabled()).toBe(true);
  });
  afterEach(() => vi.unstubAllEnvs());
  it("maps every GET and refuses legacy server actions and exports", () => {
    for (const p of [...pages, ...routes].map(path)) {
      expect(testRoute(p, "POST", true).status, p).toBe(403);
      const result = testRoute(p);
      if (screens.some((s) => s.path === p))
        expect(
          new URL(result.headers.get("x-middleware-rewrite")!).pathname,
          p,
        ).toBe("/workspace");
      else if (["/workspace", "/api/workspace"].includes(p))
        expect(result.status, p).toBe(200);
      else if (["/", "/login"].includes(p)) expect(result.status, p).toBe(307);
      else expect(result.status, p).toBe(403);
      if (p !== "/api/workspace")
        expect(testRoute(p, "POST").status, p).toBe(403);
    }
    const count = (re: RegExp) => files.filter(([, s]) => re.test(s)).length;
    console.info({
      pages: pages.length,
      handlers: routes.length,
      serverModules: count(/["']use server["']/),
      queries: count(
        /\b(?:tx|db|systemDb)\.\w+\.(?:find|create|count|update|delete|aggregate|upsert|groupBy)/,
      ),
      raw: count(/\$(?:query|execute)Raw/),
      managedJobs: jobs.length,
    });
  });
  it("separates legacy jobs from the membership worker", async () => {
    for (const file of jobs)
      expect(readFileSync("scripts/" + file, "utf8")).toContain(
        'import "./managed-job-guard"',
      );
    await expect(import("../scripts/managed-job-guard")).rejects.toThrow(
      "Managed jobs",
    );
  });
  it("has exactly one reachable screen per operational command and no implicit manager writes", () => {
    const all = Object.keys(operations) as Command[];
    expect(
      screens
        .flatMap((s) => (s.read ? [s.read, ...(s.actions ?? [])] : []))
        .sort(),
    ).toEqual([...all].sort());
    const manager = {
      role: "MANAGER",
      rights: ["export", "billing", "finance", "payroll", "staff"],
      certificate: true,
    };
    const station = { ...manager, role: "STATION" };
    for (const c of all) {
      const [domain, access] = operations[c];
      expect(permitted({ ...manager, role: "PLATFORM" }, c)).toBe(false);
      expect(permitted(station, c)).toBe(
        ["emissions", "certificates"].includes(domain) && access !== "owner",
      );
      if (["owner", "approve", "write"].includes(access))
        expect(permitted(manager, c)).toBe(false);
      if (["write", "approve"].includes(access)) expect(stepUp(c)).toBe(true);
    }
    expect(
      visible(
        {
          ...manager,
          managed: false,
          actions: ["payroll.write"],
          features: { payrollTracking: false },
        },
        screens.find((s) => s.read === "payroll")!,
      ),
    ).toBe(false);
    expect(
      permitted({ ...manager, certificate: false }, "useCertificates"),
    ).toBe(false);
  });
  it("fails closed outside a complete drill and leaves the managed application unchanged", () => {
    vi.stubEnv("GCAF_SYNTHETIC_ONLY", "");
    expect(testRoute("/dashboard").status).toBe(403);
    vi.stubEnv("QP_IDENTITY_MODE", "");
    expect(operationsEnabled()).toBe(false);
    expect(testRoute("/dashboard").headers.get("x-middleware-next")).toBe("1");
  });
});
