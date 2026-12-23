import { chromium } from "@playwright/test";
import { expect } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { withWorkspaceServer } from "./identity-design/browser";
import { email, password } from "./identity-design/fixture";

export async function exerciseBilling(proof: () => Promise<string>) {
  await withWorkspaceServer(async (origin) => {
    const browser = await chromium.launch({
      executablePath: process.env.E2E_CHROMIUM_PATH,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1000 },
      });
      page.setDefaultTimeout(12000);
      let interrupt = false;
      await page.route("**/*", (route) => {
        const r = route.request();
        if (new URL(r.url()).origin !== origin) return route.abort();
        if (
          interrupt &&
          r.url().endsWith("/api/workspace") &&
          r.postDataJSON()?.operation === "finish"
        ) {
          interrupt = false;
          return route.abort();
        }
        return route.continue();
      });
      const click = (name: string | RegExp) =>
        page
          .getByRole("button", { name, exact: typeof name === "string" })
          .click();
      const heading = (name: string) =>
        page.getByRole("heading", { name, exact: true }).waitFor();
      const factor = async () =>
        page
          .getByLabel("Authenticator or recovery code")
          .first()
          .fill(await proof());
      const capture = async (name: string) => {
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(1, 1);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        if (process.env.SAVE_BILLING_MOCKS === "1")
          await page.getByTestId("billing").screenshot({
            path: join(tmpdir(), "billing-" + name + ".png"),
            animations: "disabled",
            style: "nextjs-portal{display:none!important}",
          });
      };
      await page.goto(origin + "/workspace");
      await page
        .getByLabel("Email", { exact: true })
        .first()
        .fill(email("charlie"));
      await page.getByLabel("Password", { exact: true }).fill(password);
      await click("Sign in");
      await factor();
      await click("Continue");
      await click(/New location/i);
      await page.waitForURL(origin + "/dashboard");
      await heading("Dashboard");
      await page.goto(origin + "/settings");
      await heading("Business settings");
      await page
        .getByRole("link", { name: /Subscription & Billing/ })
        .last()
        .click();
      await heading("Choose your plan");
      await click("Annual");
      await click(/Multi-location/);
      await page.getByLabel("Branch", { exact: true }).check();
      await capture("desktop");
      await click("Review checkout");
      await heading("Review checkout");
      await page.getByText("$1,990", { exact: true }).first().waitFor();
      await factor();
      interrupt = true;
      await click("Confirm checkout");
      await page.getByText(/interrupted payment/).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await click("Resume checkout");
      await heading("Change plan");
      await capture("mobile");
      await click("Billing portal");
      await heading("Customer billing portal");
      await page
        .getByRole("combobox", { name: "Test payment method" })
        .selectOption("decline");
      await factor();
      await click("Save payment method");
      await page
        .getByText(/Test payment method updated|Check your code/)
        .waitFor();
      expect(await page.getByText("Test payment method updated.").count()).toBe(
        1,
      );
      await click("Cancel subscription");
      await heading("Review cancellation");
      await factor();
      await click("Confirm cancellation");
      await click("Keep subscription");
      await heading("Continue subscription");
      await factor();
      await click("Confirm renewal");
      await heading("Change plan");
      await factor();
      const dl = page.waitForEvent("download");
      await click("Download history");
      expect((await dl).suggestedFilename()).toBe("emissions-history.json");
    } finally {
      await browser.close();
    }
  });
}
