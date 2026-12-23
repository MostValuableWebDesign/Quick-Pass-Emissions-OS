import { it, expect, vi, afterEach } from "vitest";
import { randomBytes, createHash } from "node:crypto";
import { serviceUrl, isolatedRoles } from "@/lib/service-db";
import {
  fixtureCustody,
  rewrapFixture,
  verifyFixtureEnvelope,
} from "@/modules/gcaf/independent/custody";
function local() {
  const url =
    "postgresql://qp_login:" +
    randomBytes(16).toString("hex") +
    "@127.0.0.1:55001/drill_" +
    randomBytes(16).toString("hex") +
    "_test";
  vi.stubEnv("DATABASE_URL", url);
  vi.stubEnv("TEST_DATABASE_URL", url);
  vi.stubEnv("GCAF_SYNTHETIC_ONLY", "1");
  vi.stubEnv("QP_SERVICE_MODE", "restricted");
  vi.stubEnv("GCAF_FIXTURE_KEY", randomBytes(32).toString("hex"));
  vi.stubEnv("QP_GCAF_VERSION", "fixture-1");
  return url;
}
afterEach(() => vi.unstubAllEnvs());
it("does not cross a database, account or environment boundary when a service URL is missing or misconfigured", () => {
  const url = local();
  vi.stubEnv("QP_QUEUE_URL", undefined);
  expect(() => serviceUrl("queue")).toThrow();
  const correct = url.replace("qp_login", "qp_queue");
  for (const invalid of [
    url,
    correct.replace("55001", "55002"),
    correct.replace("127.0.0.1", "example.test"),
    correct.replace("drill_", "other_"),
    correct + "?connection_limit=1000",
  ]) {
    vi.stubEnv("QP_QUEUE_URL", invalid);
    expect(() => serviceUrl("queue")).toThrow();
  }
  vi.stubEnv("QP_QUEUE_URL", correct);
  expect(
    new URL(serviceUrl("queue")).searchParams.get("connection_limit"),
  ).toBe("2");
  vi.stubEnv("REPLIT_DEPLOYMENT", "1");
  expect(isolatedRoles).toThrow();
});
it("recovers the same encrypted synthetic credential offline without enabling old versions in a running worker", async () => {
  local();
  const b = { businessId: "example", permitId: "fixture", generation: 8 };
  const original = fixtureCustody.issue(b);
  const fingerprint = async (s: { username: string; password: string }) =>
    createHash("sha256").update(JSON.stringify(s)).digest("hex");
  const before = await fixtureCustody.use(b, original, fingerprint);
  const old = process.env.GCAF_FIXTURE_KEY;
  vi.stubEnv("QP_GCAF_VERSION", "fixture-2");
  vi.stubEnv("GCAF_FIXTURE_KEY", randomBytes(32).toString("hex"));
  vi.stubEnv("QP_RECOVERY_QUARANTINE", "1");
  expect(() => rewrapFixture(b, original)).toThrow();
  vi.stubEnv("QP_GCAF_PREVIOUS_VERSION", "fixture-1");
  vi.stubEnv("QP_GCAF_PREVIOUS_KEY", old);
  for (const m of [
    { businessId: "other" },
    { businessId: "quick-pass" },
    { generation: 9 },
    { permitId: "different" },
  ])
    expect(() => rewrapFixture({ ...b, ...m }, original)).toThrow();
  const fresh = rewrapFixture(b, original);
  verifyFixtureEnvelope({ ...b, ...fresh });
  expect(rewrapFixture(b, fresh)).toEqual(fresh);
  await expect(fixtureCustody.use(b, fresh, fingerprint)).rejects.toThrow();
  vi.stubEnv("QP_RECOVERY_QUARANTINE", undefined);
  await expect(fixtureCustody.use(b, original, fingerprint)).rejects.toThrow();
  vi.stubEnv("QP_GCAF_PREVIOUS_KEY", undefined);
  expect(() => verifyFixtureEnvelope({ ...b, ...original })).toThrow();
  expect(await fixtureCustody.use(b, fresh, fingerprint)).toEqual(before);
});
