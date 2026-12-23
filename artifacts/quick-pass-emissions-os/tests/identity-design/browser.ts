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
  manager: () => Promise<void>,
) {
  return withWorkspaceServer(async (origin) => {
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
      const [recovery, settingProof] = (
        await page.locator("main pre").innerText()
      ).split("\n");
      await click("I saved my codes");
      const operational = process.env.QP_OPERATIONS === "1";
      await click(/west \/ w1/i);
      if (operational) {
        await page.waitForURL(origin + "/dashboard");
        await page
          .getByRole("heading", { name: "Dashboard", exact: true })
          .waitFor();
        await page.setViewportSize({ width: 1366, height: 900 });
        await page
          .getByRole("link", { name: "Business settings", exact: true })
          .click();
        await click("Inspection pricing");
        const price = page.getByLabel("Price per paid test (cents)", {
          exact: true,
        });
        await price.fill("2180");
        await page.getByLabel("Reason for change").fill("Test price");
        await click("Preview changes");
        await page
          .getByLabel("Authenticator or recovery code")
          .fill(settingProof);
        await click("Approve revision");
        await page.getByText("Approved revision saved.").waitFor();
        await page.setViewportSize({ width: 390, height: 850 });
        await page.reload();
        await page.getByRole("button", { name: /Station · w1/i }).click();
        await page.getByText(/Inherited from business/).waitFor();
        expect(await price.inputValue()).toBe("2180");
        expect(
          await page.evaluate(
            () => document.body.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        await page.setViewportSize({ width: 1366, height: 900 });
        await page
          .getByRole("link", { name: "Notes, tasks & expenses" })
          .click();
        await page.locator("summary").filter({ hasText: "New note" }).click();
        await page
          .locator("details[open] input[name=title]")
          .fill("West private note");
        await click("New note");
        await page.getByText("West private note", { exact: true }).waitFor();
        await page.getByRole("link", { name: "Reports & files" }).click();
      }
      await click(/^emissions$/i);
      await page.getByText("record-w1").waitFor();
      if (operational)
        await page.getByRole("link", { name: "Open account settings" }).click();
      await page.getByText("Accept an invitation").click();
      await page.getByLabel("Inbox token").fill(await invitation());
      await page
        .getByLabel("Authenticator or recovery code")
        .first()
        .fill(recovery);
      await click("Join business");
      await click(/east \/ e1/i);
      if (operational) {
        await page.waitForURL(origin + "/dashboard");
        expect(await page.getByRole("link", { name: "Payroll" }).count()).toBe(
          0,
        );
        await page.setViewportSize({ width: 390, height: 850 });
        await page.goto(origin + "/notes");
        await page
          .getByRole("heading", { name: "Access unavailable" })
          .waitFor();
        expect(await page.getByText("West private note").count()).toBe(0);
        await page.goto(origin + "/reports");
      }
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
      if (operational) {
        await manager();
        await page.reload();
        await page
          .getByRole("heading", { name: "Choose a workspace" })
          .waitFor();
        await click(/east \/ e1/i);
        await page.waitForURL(origin + "/dashboard");
        await page.goto(origin + "/finance");
        await page.getByText("east-reference", { exact: true }).waitFor();
        expect(await page.getByText("Record financial entry").count()).toBe(0);
        await page.goto(origin + "/notes");
        await page.locator("summary").filter({ hasText: "New task" }).click();
        await page
          .locator("details[open] input[name=title]")
          .fill("Manager task");
        await click("New task");
        await page.getByText("Manager task", { exact: true }).waitFor();
        await page.getByLabel("Business and station").selectOption("w1");
        await page.waitForURL(origin + "/dashboard");
        await page.goto(origin + "/notes");
        await page.getByText("West private note", { exact: true }).waitFor();
        expect(
          await page.getByText("Manager task", { exact: true }).count(),
        ).toBe(0);
        expect(
          await page.evaluate(
            () => document.body.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
      }
      await click("Sign out");
      await page.getByRole("button", { name: "Sign in" }).waitFor();
    } finally {
      await browser.close();
    }
  });
}

export async function withWorkspaceServer(
  test: (origin: string) => Promise<void>,
  operator = false,
) {
  requireTrial();
  const host = "127.0.0.1";
  const listener = createServer();
  listener.listen(0, host);
  await once(listener, "listening");
  const port = listener.address();
  listener.close();
  if (!port || typeof port === "string") throw Error("Missing local port");
  const origin = "http://" + (operator ? "localhost" : host) + ":" + port.port;
  const dist = ".next-e2e-" + randomUUID();
  const generated = ["next-env.d.ts", "tsconfig.json"];
  const originals = await Promise.all(generated.map((f) => readFile(f)));
  const env = operator
    ? {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        QP_OPERATOR_KEY: process.env.QP_OPERATOR_KEY,
        QP_OPERATOR_PIN: process.env.QP_OPERATOR_PIN,
        DATABASE_URL: process.env.QP_OPERATOR_URL,
        QP_OPERATOR_URL: process.env.QP_OPERATOR_URL,
        QP_OPERATOR_ORIGIN: origin,
        QP_OPERATOR_MAILBOX: process.env.QP_OPERATOR_MAILBOX,
        QP_PLATFORM: "isolated",
      }
    : Object.fromEntries(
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
          "QP_OPERATIONS",
          "QP_TEST_MAILBOX",
          "QP_TEST_FILES",
          "QP_ENROLL_PIN",
          "QP_ONBOARDING",
          "QP_TRIAL_DAYS",
          "QP_DEMO_DAYS",
          "QP_SUBSCRIPTION_KEY",
          "QP_SUBSCRIPTIONS",
          "QP_SUBSCRIPTION_CATALOG",
          "QP_PROMO_DAYS",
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
        ...(!operator ? { BETTER_AUTH_URL: origin } : {}),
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
      ready = await fetch(
        origin + (operator ? "/platform" : "/workspace"),
      ).then(
        (r) => r.ok,
        () => false,
      );
    }
    expect(ready).toBe(true);
    await test(origin);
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
