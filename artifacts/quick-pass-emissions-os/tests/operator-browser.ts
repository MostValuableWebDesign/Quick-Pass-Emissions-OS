import { chromium, type Page } from "@playwright/test";
import { expect } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pages } from "@/modules/platform/policy";
import { withWorkspaceServer } from "./identity-design/browser";

export async function operatorBrowser(
  email: string,
  password: string,
  code: () => string,
  operations: string,
  second: () => string,
) {
  await withWorkspaceServer(async (origin) => {
    const browser = await chromium.launch({
      executablePath: process.env.E2E_CHROMIUM_PATH,
    });
    try {
      async function enter(page: Page, address: string, factor: string) {
        await page.route("**/*", (r) =>
          new URL(r.request().url()).origin === origin
            ? r.continue()
            : r.abort(),
        );
        page.setDefaultTimeout(10000);
        await page.goto(origin + "/platform");
        await page.getByLabel("Operator email").first().fill(address);
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByLabel("Authenticator or recovery code").fill(factor);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.locator("nav").waitFor();
      }
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1080 },
      });
      await enter(page, email, code());
      expect((await page.request.get(origin + "/workspace")).status()).toBe(
        404,
      );
      expect(
        (
          await page.request.post(origin + "/platform/action/control", {
            headers: { origin: "https://denied.invalid" },
            form: { action: "SUSPEND" },
          })
        ).status(),
      ).toBe(403);
      await page.getByText("$225.67", { exact: true }).waitFor();
      const capture = async (label?: string) => {
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(1, 1);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        if (label && process.env.SAVE_OPERATOR_MOCKS === "1")
          await page.screenshot({
            path: join(tmpdir(), "operator-" + label + ".png"),
            fullPage: true,
            style: "nextjs-portal {display:none !important}",
          });
      };
      for (const mobile of [false, true]) {
        if (mobile) await page.setViewportSize({ width: 390, height: 844 });
        for (const [index, section] of pages.entries()) {
          if (mobile) await page.locator(".mobile summary").click();
          await page.getByRole("link", { name: section, exact: true }).click();
          await page
            .locator("h1")
            .getByText(index ? section : "Platform overview", { exact: true })
            .or(
              page.getByRole("heading", {
                level: 1,
                name: index ? section : "Platform overview",
                exact: true,
              }),
            )
            .first()
            .waitFor();
          await capture(
            mobile
              ? index === 0
                ? "mobile"
                : undefined
              : [
                  "overview",
                  "customers",
                  undefined,
                  undefined,
                  "plans",
                  undefined,
                  "health",
                ][index],
          );
          if (index === 1 && !mobile) {
            const t = page
              .locator("section")
              .filter({ hasText: "Cedar Hill Auto" });
            for (const label of ["Suspended", "trial"]) {
              await t.locator("summary").click();
              await t.locator("input[name=code]").fill(code());
              await t.getByRole("button").click();
              await t.getByText(label, { exact: true }).waitFor();
            }
          }
        }
      }
      await page.getByRole("button", { name: "Sign out" }).click();
      await page.getByRole("heading", { name: "Operator sign-in" }).waitFor();
      const restricted = await browser.newPage();
      await enter(restricted, operations, second());
      expect(await restricted.locator("nav a").count()).toBe(2);
      await restricted.goto(origin + "/platform/1");
      expect(await restricted.content()).not.toContain("Cedar Hill");
      await restricted.getByText(/This section is unavailable/).waitFor();
    } finally {
      await browser.close();
    }
  }, true);
}
