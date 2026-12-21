import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup, renderToReadableStream } from "react-dom/server";
import { ReminderField } from "../src/components/reminder-form";
import { validateReminderForm } from "../src/lib/reminder-form-validation";
import { CertificateMonitorSchedule } from "../src/components/certificate-monitor-schedule";
import {
  CertificateEmailPolicy,
  CertificateEmailHistory,
} from "../src/components/certificate-email-policy";

vi.mock("@/app/certificate-monitor-schedule-actions", () => ({
  saveCertificateMonitorScheduleAction: vi.fn(),
}));
vi.mock("@/app/certificate-email-actions", () => ({
  saveCertificateEmailAction: vi.fn(),
  retryCertificateEmailAction: vi.fn(),
}));

function data(values: Record<string, string | string[]>) {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value])
      result.append(key, item);
  }
  return result;
}

describe("server-delivered reminder controls", () => {
  it("renders a native select even when its option children arrive asynchronously", async () => {
    const stream = await renderToReadableStream(
      createElement(
        ReminderField,
        {
          as: "select",
          name: "intervalHours",
          label: "Check frequency",
          defaultValue: "4",
        },
        Promise.resolve(
          createElement("option", { value: "4" }, "Every 4 hours"),
        ),
      ),
    );
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("<select");
    expect(html).toContain('aria-label="Check frequency"');
    expect(html).toContain('value="4" selected=""');
    expect(html).not.toContain("Switched to client rendering");
  });
  it("owns the labelled native input without receiving a server-rendered control to clone", () => {
    const html = renderToStaticMarkup(
      createElement(ReminderField, {
        name: "advanceDays",
        label: "Advance notice days before due",
        type: "number",
        min: 0,
        max: 365,
        defaultValue: 12,
        required: true,
      }),
    );
    expect(html).toContain('type="number"');
    expect(html).toContain('name="advanceDays"');
    expect(html).toContain('aria-label="Advance notice days before due"');
    expect(html).toContain('value="12"');
  });
});
const schedule = {
  id: "certificate-alerts",
  enabled: true,
  intervalHours: 4,
  revision: 3,
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastError: null,
  time: null,
  stationId: null,
  nextDueAt: null,
  leaseToken: null,
  leaseUntil: null,
  updatedBy: "fixture",
  businessId: "quick-pass",
  updatedAt: new Date("2026-12-05T13:00:00Z"),
};
const emailSettings = {
  connected: true,
  policy: { active: true, revision: 2, recipients: ["fixture"] },
  recipients: [
    { id: "fixture", name: "Fixture owner", role: "OWNER" as const },
  ],
  configured: false,
  senderEmail: "qpemissions@gmail.com",
  deliveries: [],
  latestDelivery: null,
  deliveryCount: 0,
  deliveryPage: 1,
  deliveryPages: 1,
};
describe("Reminder Policies presentation and local validation", () => {
  it("shows enabled preferences as setup-required, never as proof of a running schedule", () => {
    const html = renderToStaticMarkup(
      createElement(CertificateMonitorSchedule, {
        settings: {
          schedule,
          threshold: 97,
          portal: {
            connected: true,
            checkedAt: "2026-12-05T13:05:00Z",
            balance: 124,
            error: undefined,
          },
        },
      }),
    );
    expect(html).toContain("Saved On");
    expect(html).toContain("Setup required");
    expect(html).toContain("Last successful stock check");
    expect(html).toContain("no automatic check has been recorded yet");
    expect(html).not.toContain("Background job setup");
    expect(html).toContain('value="4" selected=""');
    expect(html).toContain("Monday–Friday, 8 AM–6 PM");
    expect(html).toContain("Sundays and recorded closed days are skipped");
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).not.toContain("Background checks are running");
    expect(html).not.toContain("<label for=");
  });
  it("distinguishes a past background attempt from verified recurring execution", () => {
    const html = renderToStaticMarkup(
      createElement(CertificateMonitorSchedule, {
        settings: {
          schedule: {
            ...schedule,
            lastAttemptAt: new Date(),
            lastError: "Check failed.",
          },
          threshold: 97,
          portal: {
            connected: true,
            checkedAt: null,
            balance: null,
            error: undefined,
          },
        },
      }),
    );
    expect(html).toContain("Schedule unverified");
    expect(html).toContain("Last background attempt");
    expect(html).toContain("Check failed.");
    expect(html).toContain("No successful check recorded");
  });
  it("shows disabled background checks without hiding saved frequency", () => {
    const html = renderToStaticMarkup(
      createElement(CertificateMonitorSchedule, {
        settings: {
          schedule: { ...schedule, enabled: false },
          threshold: 97,
          portal: {
            connected: true,
            checkedAt: null,
            balance: null,
            error: undefined,
          },
        },
      }),
    );
    expect(html).toContain("Background checks are off");
    expect(html).toContain('value="4" selected=""');
    expect(html).not.toContain("Setup required");
  });
  it("requires only the public app URL rather than Resend setup for certificate emails", () => {
    const html = renderToStaticMarkup(
      createElement(CertificateEmailPolicy, { settings: emailSettings }),
    );
    expect(html).toContain("Setup required");
    expect(html).toContain("public HTTPS app URL");
    expect(html).not.toContain("verified sender");
    expect(html).not.toContain('href="/automation/daily-email"');
    expect(html).toContain("Fixture owner");
    expect(html).not.toMatch(/<details[^>]* open/);
  });
  it("renders retained accepted and failed delivery records without implying inbox delivery", () => {
    const record = {
      id: "fixture-delivery",
      toEmail: "fixture@example.test",
      status: "ACCEPTED",
      attempts: 1,
      createdAt: new Date("2026-12-05T13:00:00Z"),
      acceptedAt: new Date("2026-12-05T13:00:01Z"),
      failure: null,
      incident: {
        kind: "REORDER",
        openedAt: new Date("2026-12-05T13:00:00Z"),
        closedAt: null,
      },
    };
    const html = renderToStaticMarkup(
      createElement(CertificateEmailHistory, {
        stockHistory: null,
        settings: {
          ...emailSettings,
          configured: true,
          latestDelivery: record,
          deliveries: [record],
          deliveryCount: 1,
        },
      }),
    );
    expect(html).toContain("Provider accepted");
    expect(html).toContain("inbox delivery is not confirmed");
    const failed = {
      ...record,
      status: "FAILED",
      acceptedAt: null,
      failure: "Synthetic failure",
    };
    expect(
      renderToStaticMarkup(
        createElement(CertificateEmailHistory, {
          stockHistory: null,
          settings: {
            ...emailSettings,
            latestDelivery: failed,
            deliveries: [failed],
            deliveryCount: 1,
          },
        }),
      ),
    ).toContain("Check Gmail Sent and retry");
  });
  it("shows disabled email explicitly and paginates history without enabling delivery", () => {
    const html = renderToStaticMarkup(
      createElement(CertificateEmailHistory, {
        stockHistory: null,
        settings: {
          ...emailSettings,
          policy: { ...emailSettings.policy, active: false },
          deliveryPage: 2,
          deliveryPages: 3,
          deliveryCount: 42,
        },
      }),
    );
    expect(html).toContain("Certificate checks &amp; email history");
    expect(html).toContain("Page 2 of 3");
    expect(html).toContain("Older records");
    expect(html).toContain("Newer records");
  });
  it("validates recipient groups only when their policies are enabled", () => {
    expect(
      validateReminderForm("email", data({ active: "true" })).recipients,
    ).toContain("Select at least one");
    expect(validateReminderForm("email", data({ active: "false" }))).toEqual(
      {},
    );
    expect(
      validateReminderForm(
        "email",
        data({ active: "true", recipients: ["fixture"] }),
      ),
    ).toEqual({});
    const errors = validateReminderForm(
      "policy",
      data({ active: "true", advanceDays: "2", escalationDays: "3" }),
    );
    expect(Object.keys(errors).sort()).toEqual([
      "escalationRecipients",
      "recipients",
    ]);
  });
  it.each(["", "-1", "366", "1.5", "invalid"])(
    "rejects invalid day value %j beside its field",
    (value) => {
      const errors = validateReminderForm(
        "policy",
        data({ advanceDays: value, escalationDays: "0", active: "false" }),
      );
      expect(errors.advanceDays).toBe("Enter a whole number from 0 to 365.");
      expect(errors.escalationDays).toBeUndefined();
    },
  );
  it.each(["0", "365", "1e2"])(
    "accepts unchanged valid policy day value %s",
    (value) => {
      expect(
        validateReminderForm(
          "policy",
          data({ advanceDays: value, escalationDays: value, active: "false" }),
        ),
      ).toEqual({});
    },
  );
  it("validates staffing email and the three existing stock intervals", () => {
    expect(
      validateReminderForm("staffing", data({ email: "invalid" })).email,
    ).toBeTruthy();
    expect(
      validateReminderForm("staffing", data({ email: "fixture@example.test" })),
    ).toEqual({});
    for (const intervalHours of ["1", "4", "24"]) {
      expect(validateReminderForm("stock", data({ intervalHours }))).toEqual(
        {},
      );
    }
    expect(
      validateReminderForm("stock", data({ intervalHours: "5" })).intervalHours,
    ).toBeTruthy();
  });
});
