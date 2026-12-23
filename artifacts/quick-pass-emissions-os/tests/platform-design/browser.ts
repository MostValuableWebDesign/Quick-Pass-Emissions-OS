// Browser adapter for an isolated review. No listening socket, cookie injection,
// deployed route or customer navigation. Each page has one verified test principal.
import { chromium, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect } from "vitest";
import type { Login } from "@/modules/identity/account";
import { check } from "../identity-design/principal";
import {
  control,
  read,
  publish,
  review,
  pages,
  close,
  diagnose,
} from "./broker";
import { render } from "./screen";
import { sample, type Group } from "./fixtures";

const origin = "https://platform.invalid";
async function submit(key: Login, path: string, body: string) {
  check(body.length < 3000);
  const params = new URLSearchParams(body);
  const f = Object.fromEntries(params);
  check(params.size === Object.keys(f).length);
  switch (path) {
    case "/control":
      // Phase 8A supported exactly a one-hour exception.
      check(!f.minutes || f.minutes === "60");
      delete f.minutes;
      await control(key, { ...f, revision: Number(f.revision) });
      return { next: 1, notice: "Access updated." };
    case "/review":
      check(["yes", "no"].includes(f.approve));
      await review(key, { ...f, approve: f.approve === "yes" });
      return { next: 2, notice: "Station decision recorded." };
    case "/publish": {
      const numbers = [
        "prior",
        "monthly",
        "annual",
        "extraMonthly",
        "extraAnnual",
        "included",
        "days",
        "promo",
        "grace",
      ];
      await publish(key, {
        ...f,
        ...Object.fromEntries(numbers.map((k) => [k, Number(f[k])])),
        advanced: f.advanced === "on",
        effective: new Date(f.effective + "Z"),
      });
      return { next: 4, notice: "New catalog scheduled." };
    }
    case "/ticket": {
      const { task, ...v } = f;
      if (task === "check") {
        const missing = await diagnose(key, v);
        return {
          next: 7,
          notice: missing.length
            ? "Incomplete areas include " + missing.join(", ") + "."
            : "All four setup checks passed.",
        };
      }
      check(task === "close");
      await close(key, v);
      return { next: 7, notice: "Case closed." };
    }
    default:
      throw Error("Unknown command");
  }
}
async function bind(page: Page, key: Login) {
  const probe = sample();
  page.setDefaultTimeout(5000);
  await page.route("**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin !== origin) return route.abort();
    const path = u.pathname;
    const headers = {
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Referrer-Policy": "same-origin",
    };
    if (path === "/platform.css")
      return route.fulfill({
        contentType: "text/css",
        body: await readFile("src/app/platform/platform.css"),
        headers,
      });
    if (path === "/fonts/barlow-condensed-700-latin.woff2")
      return route.fulfill({
        contentType: "font/woff2",
        body: await readFile("public/fonts/barlow-condensed-700-latin.woff2"),
        headers,
      });
    try {
      let index = Number(path.split("/")[2]);
      let message: string | undefined;
      if (req.method() === "POST") {
        const headers = await req.allHeaders();
        check(
          headers.origin === origin &&
            headers["content-type"] === "application/x-www-form-urlencoded",
        );
        const result = await submit(
          key,
          path.replace("/platform/action", ""),
          req.postData() ?? "",
        );
        index = result.next;
        message = result.notice;
      } else check(req.method() === "GET" && /^\/platform\/[0-8]$/.test(path));
      const v = await read(key, pages[index], probe);
      return route.fulfill({
        headers,
        contentType: "text/html; charset=utf-8",
        body: render(v, message),
      });
    } catch {
      return route.fulfill({
        headers,
        status: 403,
        body: "Request unavailable. Recheck permissions and sign in again.",
      });
    }
  });
}

export async function exercise(f: Group) {
  const browser = await chromium.launch({
    executablePath: process.env.E2E_CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1080 },
      serviceWorkers: "block",
    });
    await bind(page, f.director.key);
    const capture = async (label?: string) => {
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(1, 1);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (label && process.env.SAVE_PLATFORM_MOCKS === "1")
        await page.screenshot({
          path: join(tmpdir(), "platform-" + label + ".png"),
          fullPage: true,
        });
    };
    const go = async (i: number, mobile = false) => {
      if (mobile) await page.locator(".mobile summary").click();
      await page.getByRole("link", { name: pages[i], exact: true }).click();
      await page
        .getByRole("heading", {
          name: i ? pages[i] : "Platform overview",
          level: 1,
          exact: true,
        })
        .waitFor();
    };
    expect((await page.goto(origin + "/platform/0"))?.status()).toBe(200);
    await page.getByText("$225.67", { exact: true }).waitFor();
    await capture("overview");
    await go(1);
    await capture("customers");
    const trial = page
      .locator("section")
      .filter({ hasText: "Cedar Hill Auto" });
    for (const state of ["Suspended", "trial"]) {
      await trial.locator("summary").click();
      await trial.locator("input[name=code]").fill(f.director.code());
      await trial.getByRole("button").click();
      await page.getByRole("status").waitFor();
      await trial.getByText(state, { exact: true }).waitFor();
    }
    for (let i = 2; i < pages.length; i++) {
      await go(i);
      await capture(i === 6 ? "health" : undefined);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    for (let i = 0; i < pages.length; i++) {
      await go(i, true);
      await capture(i === 0 ? "mobile" : undefined);
    }
    const restricted = await browser.newPage();
    await bind(restricted, f.operations.key);
    await restricted.goto(origin + "/platform/6");
    expect(await restricted.locator("nav a").count()).toBe(2);
    expect((await restricted.goto(origin + "/platform/1"))?.status()).toBe(403);
    expect(await restricted.content()).not.toContain("Cedar Hill");
  } finally {
    await browser.close();
  }
}
