import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { readFile, writeFile, rm } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { expect } from "vitest";
import { password, email } from "./fixture";
import { requireTrial } from "./principal";

export async function exerciseWorkspace(
  inbox: () => Promise<string>,
  otp: (secret: string) => Promise<string>,
  invitation: () => Promise<string>,
) {
  requireTrial();
  const host = "127.0.0.1";
  const listener = createServer();
  listener.listen(0, host);
  await once(listener, "listening");
  const port = listener.address();
  listener.close();
  if (!port || typeof port === "string") throw Error("Missing local port");
  const origin = "http://" + host + ":" + port.port;
  const dist = ".next-e2e-" + randomUUID();
  const generated = ["next-env.d.ts", "tsconfig.json"];
  const originals = await Promise.all(generated.map((f) => readFile(f)));
  const env = Object.fromEntries(
    [
      "PATH",
      "HOME",
      "TMPDIR",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "BETTER_AUTH_SECRET",
      "GCAF_SYNTHETIC_ONLY",
      "GCAF_FIXTURE_KEY",
      "QP_IDENTITY_KEY",
      "QP_IDENTITY_MODE",
      "QP_TEST_MAILBOX",
      "QP_TEST_FILES",
    ].map((k) => [k, process.env[k]]),
  );
  const server = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "dev",
      "--hostname",
      host,
      "--port",
      String(port.port),
    ],
    {
      env: {
        ...env,
        NEXT_TELEMETRY_DISABLED: "1",
        NODE_ENV: "development",
        BETTER_AUTH_URL: origin,
        E2E_NEXT_DIST_DIR: dist,
      },
      stdio: "ignore",
      detached: true,
    },
  );
  const exited = once(server, "exit");
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      if (server.exitCode !== null)
        throw Error("Local workspace server stopped");
      await pause(300);
      ready = await fetch(origin + "/workspace").then(
        (r) => r.ok,
        () => false,
      );
    }
    expect(ready).toBe(true);
    const browser = await chromium.launch({
      executablePath: process.env.E2E_CHROMIUM_PATH,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 850 },
      });
      page.setDefaultTimeout(12000);
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin
          ? route.continue()
          : route.abort(),
      );

      await page.goto(origin + "/workspace");
      const click = (name: string | RegExp) =>
        page
          .getByRole("button", { name, exact: typeof name === "string" })
          .click();
      await page
        .getByLabel("Email", { exact: true })
        .first()
        .fill(email("westOwner"));
      await page.getByLabel("Password", { exact: true }).fill(password);
      await click("Sign in");
      await click("Send verification token");
      await page.getByText(/Check the private/).waitFor();
      await page.getByLabel("Inbox token").fill(await inbox());
      await click("Verify email");
      await page.getByLabel("Password").fill(password);
      await click("Get setup key");
      const secret = await page.getByTestId("setup").innerText();
      await page.getByLabel("Six-digit code").fill(await otp(secret));
      await click("Confirm authenticator");
      const recovery = (await page.locator("main pre").innerText()).split(
        "\n",
      )[0];
      await click("I saved my codes");
      await click(/west \/ w1/i);
      await click(/^emissions$/i);
      await page.getByText("record-w1").waitFor();
      await page.getByText("Accept an invitation").click();
      await page.getByLabel("Inbox token").fill(await invitation());
      await page
        .getByLabel("Authenticator or recovery code")
        .first()
        .fill(recovery);
      await click("Join business");
      await click(/east \/ e1/i);
      await page.getByRole("heading", { name: "e1", exact: true }).waitFor();
      expect(await page.getByText("record-w1").count()).toBe(0);
      expect(await page.getByRole("button", { name: "Members" }).count()).toBe(
        0,
      );
      await click(/^emissions$/i);
      await page.getByText("record-e1").waitFor();
      expect(
        await page.evaluate(
          () => document.body.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      expect(
        (await page.request.get(origin + "/api/auth/get-session")).status(),
      ).toBe(403);
      expect(
        (
          await page.request.post(origin + "/workspace", {
            headers: { "next-action": "blocked" },
          })
        ).status(),
      ).toBe(403);
      await click("Sign out");
      await page.getByRole("button", { name: "Sign in" }).waitFor();
    } finally {
      await browser.close();
    }
  } finally {
    if (server.pid && server.exitCode === null)
      process.kill(-server.pid, "SIGTERM");
    await Promise.race([exited, pause(5000)]);
    if (server.pid && server.exitCode === null && server.signalCode === null)
      process.kill(-server.pid, "SIGKILL");
    await exited;
    for (const [i, f] of generated.entries()) await writeFile(f, originals[i]);
    await rm(dist, { recursive: true, force: true });
  }
}
