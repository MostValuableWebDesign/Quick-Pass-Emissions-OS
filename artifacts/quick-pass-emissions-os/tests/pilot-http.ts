import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { expect } from "vitest";

// Only after signed reconciliation on a synthetic child DB. Never launch
// the deployment wrapper, startup migration script, scheduler or provider.
export async function recoveredDashboard(
  database: string,
  pin: string,
  password: string,
) {
  const url = new URL(database);
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.RUN_PILOT_RECOVERY !== "1" ||
    !process.env.BETTER_AUTH_SECRET ||
    url.hostname !== "127.0.0.1" ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(url.pathname) ||
    !url.port ||
    url.search ||
    url.hash ||
    database === process.env.DATABASE_URL ||
    [".env", ".env.local", ".env.production", ".env.production.local"].some(
      (file) => existsSync(file),
    )
  )
    throw Error("Synthetic local recovery environment required");
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (!address || typeof address === "string") throw Error("No loopback port");
  const origin = "http://127.0.0.1:" + address.port;
  const child = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      String(address.port),
    ],
    {
      stdio: "ignore",
      env: {
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        DATABASE_URL: database,
        EXPECTED_DATABASE_ID: pin,
        BETTER_AUTH_URL: origin,
        BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
        PATH: process.env.PATH,
        HOME: process.env.TMPDIR,
        TMPDIR: process.env.TMPDIR,
      },
    },
  );
  const ended = once(child, "exit");
  const request = (path: string, options: RequestInit = {}) =>
    fetch(origin + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      ...options,
    });
  try {
    for (let i = 0; ; i++) {
      if (i === 100 || child.exitCode !== null)
        throw Error("Recovered server failed to start");
      if ((await request("/healthz").catch(() => null))?.status === 200) break;
      await pause(100);
    }
    const email = "owner@example.test";
    const login = await request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers
      .getSetCookie()
      .map((v) => v.split(";")[0])
      .join("; ");
    const session = await request("/api/auth/get-session", {
      headers: { cookie },
    });
    expect(session.status).toBe(200);
    expect((await session.json())?.user?.email === email).toBe(true);
    const dashboard = await request("/dashboard", { headers: { cookie } });
    expect(dashboard.status).toBe(200);
    const html = await dashboard.text();
    expect(html.includes("Dashboard")).toBe(true);
    expect(/NEXT_REDIRECT|__next_error__|data-dgst=/.test(html)).toBe(false);
  } finally {
    child.kill("SIGTERM");
    const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
    await ended;
    clearTimeout(kill);
  }
}
