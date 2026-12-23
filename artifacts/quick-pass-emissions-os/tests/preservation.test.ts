import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { isolatedDatabaseEnvironment } from "../scripts/e2e-safety.mjs";
import {
  postgresEnvironment,
  requireDevelopment,
  restoreDatabase,
} from "../src/lib/database-maintenance";
import { checkFile, checkCiphertext } from "../scripts/preservation/evidence";
import { encrypt } from "../src/lib/google-business/crypto";

it("keeps schema pushes out of merge hooks and refuses published maintenance", async () => {
  expect(readFileSync("../../scripts/post-merge.sh", "utf8")).not.toMatch(
    /\b(push|migrate|seed|reset)\b/,
  );
  for (const env of [
    { ...process.env, NODE_ENV: "production" as const },
    { ...process.env, REPLIT_DEPLOYMENT: "1" },
  ]) {
    expect(() => requireDevelopment(env)).toThrow("disabled");
    await expect(restoreDatabase("never.dump", env)).rejects.toThrow(
      "disabled",
    );
  }
  for (const target of [
    "server/live_recovery",
    "127.0.0.1/business",
    "127.0.0.1/demo_test?host=other",
    "127.0.0.1/a%3Db_test",
  ]) {
    await expect(
      restoreDatabase("never.dump", {
        ...process.env,
        DATABASE_URL: "postgresql://source/db",
        RESTORE_DATABASE_URL: "postgresql://" + target,
      }),
    ).rejects.toThrow("separate empty local");
  }
});

it("drops inherited provider, backup and production secrets from subprocesses", () => {
  const env = {
    ...process.env,
    GA_DASHBOARD_PASSWORD: "secret",
    STRIPE_SECRET_KEY: "secret",
    PRESERVATION_KEY: "secret",
    BETTER_AUTH_SECRET: "secret",
    PRIVATE_OBJECT_DIR: "secret",
    DATABASE_URL: "postgres://source/business",
    E2E_PORTAL_LIVE: "1",
  };
  const url = "postgresql://127.0.0.1/drill_test";
  for (const child of [
    isolatedDatabaseEnvironment(env, url),
    postgresEnvironment(url, env),
  ]) {
    expect(Object.values(child)).not.toContain("secret");
    expect(Object.values(child)).not.toContain(env.DATABASE_URL);
    expect(child.E2E_PORTAL_LIVE).not.toBe("1");
  }
});

it("blocks missing, misowned, mis-sized and linked private objects", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mirror-"));
  const mirror = { directory, prefix: "/bucket/private" };
  const hash = createHmac("sha256", "synthetic");
  try {
    await mkdir(path.join(directory, "marketing/quick-pass"), {
      recursive: true,
    });
    await writeFile(path.join(directory, "image"), "test");
    await symlink(
      path.join(directory, "image"),
      path.join(directory, "marketing/quick-pass/link"),
    );
    await writeFile(path.join(directory, "marketing/quick-pass/real"), "abc");
    for (const key of [
      "other/file",
      "quick-pass/../../image",
      "quick-pass/absent",
      "quick-pass/real",
      "quick-pass/link",
    ]) {
      await expect(
        checkFile(
          mirror,
          mirror.prefix + "/marketing/" + key,
          "marketing/quick-pass",
          4,
          hash,
        ),
      ).rejects.toThrow();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("checks Google credentials offline and refuses the wrong key", () => {
  vi.stubEnv("GOOGLE_BUSINESS_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
  try {
    const row = {
      credentials: encrypt({ token: "synthetic" }, "tokens:business"),
    };
    expect(checkCiphertext("GoogleBusinessConnection", row)).toBe(1);
    vi.stubEnv(
      "GOOGLE_BUSINESS_ENCRYPTION_KEY",
      randomBytes(32).toString("hex"),
    );
    expect(() => checkCiphertext("GoogleBusinessConnection", row)).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});
