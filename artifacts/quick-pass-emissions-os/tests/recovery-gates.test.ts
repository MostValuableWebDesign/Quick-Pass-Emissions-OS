import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { checkArchiveVersions } from "@/lib/archive-compatibility";
import { proxy } from "@/proxy";

afterEach(() => vi.unstubAllEnvs());

it("rejects mismatched or missing recovery tool versions before restore", () => {
  const header =
    ";     Dumped from database version: 16.16\n;     Dumped by pg_dump version: 16.15 (Homebrew)\n";
  const current = "pg_restore (PostgreSQL) 16.15 (Homebrew)";
  const newer = "pg_restore (PostgreSQL) 18.6";
  expect(() => checkArchiveVersions(header, current, 16)).not.toThrow();
  expect(() => checkArchiveVersions(header, current, 15)).toThrow(/major/);
  expect(() => checkArchiveVersions(header, newer, 16)).toThrow(/major/);
  expect(() =>
    checkArchiveVersions(header.replace("16.15", "18.6"), newer),
  ).toThrow(/major/);
  expect(() => checkArchiveVersions("", current)).toThrow(/major/);
  expect(() => checkArchiveVersions(header, "")).toThrow(/major/);
});

it.each([undefined, "isolated"])(
  "quarantines every HTTP surface before auth or replay in mode %s",
  (mode) => {
    vi.stubEnv("QP_RECOVERY_QUARANTINE", "1");
    vi.stubEnv("QP_IDENTITY_MODE", mode);
    for (const route of [
      "/dashboard",
      "/api/auth/get-session",
      "/api/workspace",
      "/platform",
      "/api/subscription/webhook",
      "/login",
    ]) {
      for (const method of ["GET", "POST"]) {
        const response = proxy(
          new NextRequest("https://fixture.invalid" + route, {
            method,
            headers: {
              cookie: "session=fixture",
              "stripe-signature": "fixture",
            },
          }),
        );
        expect(response.status).toBe(503);
        expect(response.headers.get("cache-control")).toContain("no-store");
        expect(response.body).toBeNull();
      }
    }
  },
);
