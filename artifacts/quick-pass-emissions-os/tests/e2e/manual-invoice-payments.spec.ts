import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";

assertOwnedDatabase(process.env);
const stateFile = path.join(process.env.E2E_PRIVATE_DIR!, "manual-payment-provider.json");
const load = async () => JSON.parse(await readFile(stateFile, "utf8"));

test("staff records a $1,230 check, previews and collects the $30 remainder through synthetic Stripe", async ({
  page,
}) => {
  const { fixture } = await load();
  const path = `/invoices/${fixture.invoiceId}`;
  await page.goto(path + "#payments");
  const panel = page.getByRole("region", { name: "Payments", exact: true });
  await expect(panel.getByText("$1260.00 USD").first()).toBeVisible();
  await panel.getByText("Record a payment", { exact: true }).click();
  await expect(panel.getByText(fixture.name, { exact: true })).toBeVisible();
  await expect(panel.getByText(fixture.number, { exact: true })).toBeVisible();
  await panel.getByLabel("Payment method").selectOption("CHECK");
  await panel.getByLabel("Amount received (USD)").fill("1230.00");
  await panel.getByLabel("Check number or reference (optional)").fill("00051");
  await panel.getByLabel("Note (optional)").fill("Preview receipt");
  await panel.getByRole("button", { name: "Record payment", exact: true }).click();
  const balance = page.getByRole("region", { name: "Invoice balance" });
  await expect(balance.getByText("Partially paid")).toBeVisible();
  await expect(balance.getByText("$30.00")).toBeVisible();
  await expect(panel.getByText("Check · 00051")).toBeVisible();
  await expect(panel.getByText("Entered by Regression Owner")).toBeVisible();
  await expect
    .poll(async () => (await load()).stripe[fixture.oldId].status)
    .toBe("void");
  await expect(
    panel.getByRole("button", { name: "Create replacement link" }),
  ).toHaveCount(0);
  expect((await page.request.get(`/api/invoices/pay/${fixture.token}`)).status()).toBe(410);

  // An accepted partial receipt prepares the replacement automatically.
  const replacement = panel.getByRole("link", { name: /Open secure payment page/ });
  await expect(replacement).toContainText("$30.00");
  const href = await replacement.getAttribute("href");
  expect(href).not.toContain(fixture.token);
  await page.getByText("Preview email", { exact: true }).click();
  const preview = page.getByLabel("Invoice email preview");
  await expect(preview).toHaveValue(
    /Original total: \$1,260\.00[\s\S]*Payments received: \$1,230\.00[\s\S]*Outstanding balance: \$30\.00/,
  );
  await expect(preview).toHaveValue(new RegExp(`https://payments.example.test${href}`));
  await expect(page.getByRole("button", { name: "Send balance-due email" })).toBeEnabled();

  const checkout = await page.request.post(href!, { maxRedirects: 0 });
  expect(checkout.status()).toBe(303);
  const simulated = await load();
  const providerInvoice = simulated.stripe.in_browserreplacement;
  expect(providerInvoice.amount_due).toBe(3000);
  Object.assign(providerInvoice, {
    status: "paid",
    amount_paid: 3000,
    amount_remaining: 0,
    status_transitions: { paid_at: Math.floor(Date.now() / 1000) },
  });
  await writeFile(stateFile, JSON.stringify(simulated), { mode: 0o600 });
  const webhook = await page.request.post("/api/invoices/stripe-webhook", {
    data: { id: "evt_browserpaid", data: { object: { id: providerInvoice.id } } },
  });
  await expect(webhook.json()).resolves.toMatchObject({ result: "recorded" });

  await page.reload();
  await expect(balance.getByText("Paid", { exact: true })).toBeVisible();
  await expect(balance.getByText("$0.00")).toBeVisible();
  await expect(page.getByText("Preview emissions inspections", { exact: true })).toBeVisible();
  await expect(balance.getByText(`Due ${fixture.dueDate}`)).toBeVisible();
  await expect(panel.getByText("Confirmed by Stripe.", { exact: false }).last()).toBeVisible();
  await expect(panel.getByRole("button", { name: /Create .*link/ })).toHaveCount(0);
  await page.goto("/invoices?view=payments&q=00051");
  await expect(page.getByRole("row", { name: /00051/ })).toContainText("$1260.00 USD");
  await expect(page.getByRole("row", { name: /00051/ })).toContainText("$0.00");
});
