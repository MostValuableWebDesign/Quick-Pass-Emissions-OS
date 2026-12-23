import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "@playwright/test";
import { expect } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { password, email } from "../identity-design/fixture";
import { message, otp, type setup } from "./fixtures";
import { serve } from "./server";

export async function exercise(actors: Awaited<ReturnType<typeof setup>>) {
  const origin = process.env.BETTER_AUTH_URL!;
  const close = await serve();
  try {
    const token = await actors.ticket("demo", "REGISTER", "DEMO");
    const browser = await chromium.launch({
      executablePath: process.env.E2E_CHROMIUM_PATH,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1366, height: 900 },
      });
      page.setDefaultTimeout(4500);
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin
          ? route.continue()
          : route.abort(),
      );
      const heading = (name: string) =>
        page.getByRole("heading", { name, exact: true }).waitFor();
      const click = (name: string) =>
        page.getByRole("button", { name, exact: true }).click();
      const fill = (name: string, value: string) =>
        page.getByLabel(name, { exact: true }).fill(value);
      const fits = () =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      await page.goto(origin);
      await click("Use invitation");
      await fill("Your name", "Demo owner");
      await fill("Email", email("demo"));
      await fill("Password", password);
      await fill("Private inbox code", token);
      await click("Create account");
      await click("Send code");
      await page
        .getByText("Check your private inbox.", { exact: true })
        .waitFor();
      await fill("Private inbox code", await message("demo", "VERIFY"));
      await click("Verify email");
      await fill("Password", password);
      await click("Get setup key");
      const secret = await page.locator("pre").innerText();
      await fill("Authenticator or recovery code", await otp(secret));
      await click("Confirm authenticator");
      await heading("Save recovery codes");
      const codes = (await page.locator("pre").innerText()).split("\n");
      await click("I saved my codes");
      await fill("Business name", "Demo emissions");
      await fill("Business address", "1 Example Lane");
      await fill("Contact email", email("demo"));
      await fill("Phone", "202-555-0101");
      await page.getByLabel("Brand palette").selectOption("forest");
      await click("Save and continue");
      await heading("Station ownership");
      expect(await fits()).toBe(true);
      // Only these synthetic, credential-free screens may be captured.
      if (process.env.SAVE_ONBOARDING_MOCKS === "1")
        await page.screenshot({
          path: join(tmpdir(), "station-step.png"),
          fullPage: true,
        });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await heading("Station ownership");
      await fill("Station name", "Demo station");
      await fill("Georgia station number", "GA990003");
      await click("Save and continue");
      await heading("Hours and holidays");
      expect(await fits()).toBe(true);
      await click("Skip for now");
      await fill("Price in cents", "2180");
      await click("Save and continue");
      for (const title of [
        "Employees and invitations",
        "Pay and commission",
        "Dealer billing",
        "Certificate inventory",
        "Historical reports",
        "GCAF eligibility",
      ]) {
        await heading(title);
        expect(await fits()).toBe(true);
        await click("Skip for now");
      }
      await heading("Review workspace");
      if (process.env.SAVE_ONBOARDING_MOCKS === "1")
        await page.screenshot({
          path: join(tmpdir(), "review-step.png"),
          fullPage: true,
        });
      expect(
        await page
          .getByRole("button", { name: "Approve and create workspace" })
          .count(),
      ).toBe(0);
      const [pending] = await db.$queryRaw<
        { id: string }[]
      >`SELECT c.id FROM enrollment.claim c
    JOIN enrollment.draft d ON d.id=c.draft JOIN "User" u ON u.id=d.subject
    WHERE u.email=${email("demo")} AND d.mode='DEMO' AND c.state='PENDING'`;
      await actors.decide(pending.id, "GA990003");
      await click("Refresh verification");
      await fill("Authenticator or recovery code", codes[0]);
      await click("Approve and create workspace");
      await heading("Workspace ready");
      await page
        .locator("summary")
        .filter({ hasText: "Hours and holidays" })
        .click();
      await click("Complete Hours and holidays");
      await fill("Monday opens", "08:00");
      await fill("Monday closes", "17:00");
      await fill("Authenticator or recovery code", codes[1]);
      await click("Approve item");
      await heading("Workspace ready");
      expect(await fits()).toBe(true);
      await page.reload();
      await page.getByText("Demo emissions / Demo station").waitFor();
      const owner = await db.user.findUniqueOrThrow({
        where: { email: email("demo") },
      });
      const businessId = owner.businessId!;
      expect(
        await db.configurationRevision.findFirst({
          where: { businessId, section: "pricing" },
        }),
      ).toMatchObject({ settings: { priceCents: 2180 } });
      expect(
        await db.configurationRevision.count({
          where: { businessId, section: "hours" },
        }),
      ).toBe(1);
      const bad = await page.request.post(origin + "/api/workspace", {
        data: { action: "mine" },
        headers: { origin: "https://outside.example.test" },
      });
      expect(bad.status()).toBe(403);
      await click("Sign out");
      await heading("Sign in");
    } finally {
      await browser.close();
    }
  } finally {
    close();
  }
}
