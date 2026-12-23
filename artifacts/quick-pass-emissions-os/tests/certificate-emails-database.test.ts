import { registerManagedStation } from "./managed-station-fixture";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { CertificateGmailError } from "../src/lib/email/certificate-gmail";
import {
  certificateBusinessOpen,
  certificateMonitorWindowOpen,
} from "../src/modules/automation/certificate-email-rules";
import { certificateActionableAlert } from "../src/modules/certificates/actionable-alert";
import { renderOwnerEmail } from "../src/modules/automation/owner-email-render";

const sink = vi.hoisted(() => ({
  send: vi.fn(),
  find: vi.fn(),
  source: vi.fn(),
  accepted: new Map<string, string>(),
  ambiguous: false,
}));
vi.mock("@/lib/email/owner-summary", () => ({
  ownerEmailPublicAppUrl: () => "https://quickpass.example.test",
}));
vi.mock("@/lib/email/certificate-gmail", () => ({
  CertificateGmailError: class CertificateGmailError extends Error {
    constructor(
      public disposition: "RETRY" | "FAILED" | "REVIEW",
      message: string,
    ) {
      super(message);
    }
  },
  findCertificateAlertInSent: sink.find,
  verifyCertificateGmailSender: vi.fn().mockResolvedValue(undefined),
  sendCertificateAlertEmail: sink.send,
}));
vi.mock("@/modules/certificates/portal-source", () => ({ fetchCertificateBalance: sink.source }));
vi.mock("@/modules/certificates/order-history-source", () => ({
  fetchCertificateOrderHistory: vi.fn().mockResolvedValue([]),
}));
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Disposable test database required.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
(enabled ? describe : describe.skip)(
  "Certificate emails use persistent incidents and a test sink",
  () => {
    let db: PrismaClient;
    let email: typeof import("../src/modules/automation/certificate-emails");
    let settings: typeof import("../src/modules/automation/certificate-email-settings");
    let portal: typeof import("../src/modules/certificates/portal");
    let dashboard: typeof import("../src/modules/dashboard/service");
    let owner: string, manager: string, retired: string;
    const now = new Date("2026-10-12T13:00:00Z"); // Monday, 09:00 Eastern.
    beforeAll(async () => {
      db = (await import("../src/lib/db")).db;
      email = await import("../src/modules/automation/certificate-emails");
      settings = await import("../src/modules/automation/certificate-email-settings");
      portal = await import("../src/modules/certificates/portal");
      dashboard = await import("../src/modules/dashboard/service");
    });
    beforeEach(async () => {
      await registerManagedStation("CERTIFICATE_FIXTURE");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now);
      await db.$executeRawUnsafe(
        'TRUNCATE "CertificateAlertSchedule","CertificateEmailIncident","ReminderPolicy","AuditLog","User","CertificateSetting","CertificateStock","BusinessSetting","Closure" CASCADE',
      );
      owner = (
        await db.user.create({
          data: { name: "Synthetic owner", email: `${randomUUID()}@example.test`, role: "OWNER" },
        })
      ).id;
      manager = (
        await db.user.create({
          data: { name: "Synthetic manager", email: `${randomUUID()}@example.test`, role: "ADMIN" },
        })
      ).id;
      retired = (
        await db.user.create({
          data: { name: "Retired role", email: `${randomUUID()}@example.test`, role: "EMPLOYEE" },
        })
      ).id;
      await db.businessSetting.create({
        data: {
          configured: true,
          operatingDays: [1, 2, 3, 4, 5, 6],
          operatingHours: Object.fromEntries(
            [1, 2, 3, 4, 5, 6].map((day) => [String(day), { open: "08:00", close: "18:00" }]),
          ),
        },
      });
      sink.accepted.clear();
      sink.ambiguous = false;
      sink.find.mockReset().mockImplementation(async (delivery) => {
        return sink.accepted.get(delivery.id) ?? null;
      });
      sink.source.mockReset().mockResolvedValue(124);
      sink.send.mockReset().mockImplementation(async (delivery) => {
        const id = sink.accepted.get(delivery.id) ?? `sink-${sink.accepted.size + 1}`;
        sink.accepted.set(delivery.id, id);
        if (sink.ambiguous) {
          sink.ambiguous = false;
          throw new CertificateGmailError(
            "REVIEW",
            "Gmail did not confirm this send. Check Gmail Sent before retrying.",
          );
        }
        return id;
      });
      await balance(124);
    });
    afterEach(() => vi.useRealTimers());
    async function policy(active = true, recipients?: string[]) {
      const old = await db.reminderPolicy.findFirst({
        where: { kind: "CERTIFICATE_EMAIL" },
        orderBy: { revision: "desc" },
      });
      return settings.saveCertificateEmailPolicy(owner, {
        active,
        recipients: recipients ?? [owner],
        revision: old?.revision ?? 0,
      });
    }
    it("pauses certificate incident emails from Schedules without changing recipients", async () => {
      const current = await db.reminderPolicy.create({
        data: {
          kind: "CERTIFICATE_EMAIL",
          revision: 1,
          active: true,
          recipients: [owner, manager],
          escalationRecipients: [],
          advanceDays: 0,
          escalationDays: 0,
          freshnessMinutes: null,
          createdBy: owner,
        },
      });
      const paused = await settings.setCertificateEmailEnabled(owner, {
        revision: current.revision,
        active: false,
      });
      expect(paused).toMatchObject({
        active: false,
        revision: current.revision + 1,
        recipients: [owner, manager],
      });
    });
    async function balance(value: number | null, at = new Date()) {
      await db.auditLog.deleteMany({
        where: {
          action: portal.CERTIFICATE_BALANCE_ACTION,
          entityId: portal.CERTIFICATE_PORTAL_SCOPE,
        },
      });
      if (value !== null)
        await db.auditLog.create({
          data: {
            actorId: owner,
            action: portal.CERTIFICATE_BALANCE_ACTION,
            entityId: portal.CERTIFICATE_PORTAL_SCOPE,
            details: {
              balance: value,
              checkedAt: at.toISOString(),
              station: "GA102539 - QUICK PASS EMISSIONS INC",
              analyzer: "HT111411",
            },
            createdAt: at,
          },
        });
      await db.auditLog.create({
        data: {
          actorId: owner,
          action: portal.CERTIFICATE_THRESHOLD_ACTION,
          entityId: portal.CERTIFICATE_PORTAL_SCOPE,
          details: { threshold: 86 },
        },
      });
    }
    async function deliver(at = new Date()) {
      const pending = await db.certificateAlertEmail.findMany({
        where: { status: { in: ["PENDING", "RUNNING"] } },
      });
      for (const row of pending) await email.deliverCertificateEmail(row.id, at);
    }
    it("keeps 124 / threshold 86 / two-day forecast in the daily summary only, even past 15 other alerts", async () => {
      await policy();
      await db.auditLog.create({
        data: {
          actorId: owner,
          action: "CERTIFICATE_ORDER_HISTORY_CACHED",
          entityId: portal.CERTIFICATE_PORTAL_SCOPE,
          details: {
            checkedAt: now.toISOString(),
            orders: ["2026-10-10", "2026-10-12"].map((saleDate, i) => ({
              transactionId: String(i + 1),
              analyzer: "HT111411",
              quantity: 124,
              saleDate,
              saleTime: "08:00 AM",
              analyzerFlag: "Yes",
            })),
          },
        },
      });
      const snapshot = await dashboard.businessDashboard(owner, now);
      const warning = snapshot.attention.find((item) => item.title === "May run out soon")!;
      expect(warning.detail).toContain("Verified balance: 124");
      snapshot.attention = [
        ...Array.from({ length: 20 }, (_, i) => ({
          ...warning,
          id: `task:${i}`,
          title: `Other issue ${i}`,
        })),
        warning,
      ];
      const body = renderOwnerEmail(
        snapshot,
        now,
        "https://quickpass.example.test/automation/daily-email/reports/synthetic",
      );
      expect(body.text).toContain("124 certificates");
      expect(body.text).toContain("2 days");
      expect(body.text).toContain("historical GCAF orders");
      expect(body.html).toContain('href="https://quickpass.example.test/certificates#portal"');
      await email.evaluateCertificateEmails(now);
      await deliver();
      expect(sink.send).not.toHaveBeenCalled();
    });
    it.each([86, 0])(
      "sends verified %s once per incident and authorized recipient through repeated/concurrent checks",
      async (value) => {
        await policy(true, [owner, manager]);
        await balance(value);
        await Promise.all([
          email.evaluateCertificateEmails(now),
          email.evaluateCertificateEmails(now),
        ]);
        await deliver();
        await email.evaluateCertificateEmails(now);
        await deliver();
        expect(sink.accepted.size).toBe(2);
        expect(sink.send).toHaveBeenCalledTimes(2);
        expect(await db.certificateEmailIncident.count()).toBe(1);
        expect(await db.certificateAlertEmail.count({ where: { status: "ACCEPTED" } })).toBe(2);
        const body = (await db.certificateAlertEmail.findFirstOrThrow()).text;
        for (const text of [
          "GA102539",
          "HT111411",
          `Verified balance: ${value}`,
          "threshold: 86",
          "Last verified:",
          "/certificates#portal",
        ])
          expect(body).toContain(text);
      },
    );
    it("does not email stale stock for a refresh failure while the balance is within the freshness window", async () => {
      await policy();
      await db.auditLog.create({
        data: {
          actorId: owner,
          action: "CERTIFICATE_PORTAL_LOOKUP_FAILED",
          entityId: portal.CERTIFICATE_PORTAL_SCOPE,
          createdAt: new Date(now.getTime() + 60_000),
          details: { message: "Synthetic provider failure" },
        },
      });
      const status = await portal.readCertificatePortalStatus(new Date(now.getTime() + 120_000));
      expect(status.error).toBeDefined();
      expect(
        certificateActionableAlert(
          status,
          {
            averageDailyRate: null,
            daysRemaining: null,
            sampleQuantity: 0,
            sampleDays: 0,
            sampleStart: null,
            sampleEnd: null,
          },
          "2026-10-12",
          new Date(now.getTime() + 120_000),
        ),
      ).toBeNull();
      await email.evaluateCertificateEmails(new Date(now.getTime() + 120_000));
      expect(await db.certificateEmailIncident.count({ where: { kind: "STALE" } })).toBe(0);
      expect(sink.send).not.toHaveBeenCalled();
    });
    it("waits after hours until the next open check, then closes stale on a successful refresh", async () => {
      await policy();
      const checked = new Date("2026-10-12T21:59:00Z");
      await balance(124, checked);
      await email.evaluateCertificateEmails(new Date("2026-10-12T22:11:00Z"));
      await deliver(new Date("2026-10-12T22:11:00Z"));
      await email.evaluateCertificateEmails(new Date("2026-10-13T11:59:00Z"));
      expect(sink.send).not.toHaveBeenCalled();
      const opening = new Date("2026-10-13T12:00:00Z");
      await email.evaluateCertificateEmails(opening);
      await deliver(opening);
      await email.evaluateCertificateEmails(opening);
      await deliver(opening);
      expect(sink.accepted.size).toBe(1);
      expect((await db.certificateAlertEmail.findFirstOrThrow()).text).toContain(
        "Last known balance: 124",
      );
      vi.setSystemTime(new Date("2026-10-13T12:01:00Z"));
      await portal.refreshCertificateBalance(owner, true);
      expect(
        await db.certificateEmailIncident.count({ where: { kind: "STALE", closedAt: null } }),
      ).toBe(0);
    });
    it("closes a reorder on refresh above threshold even between worker runs, and later recurrence emails again", async () => {
      await policy();
      await balance(86);
      await email.evaluateCertificateEmails(now);
      await deliver();
      vi.setSystemTime(new Date(now.getTime() + 20_000));
      await portal.refreshCertificateBalance(owner, true); // 124, source success.
      expect(
        await db.certificateEmailIncident.count({ where: { kind: "REORDER", closedAt: null } }),
      ).toBe(0);
      // PostgreSQL defaults use its real clock, independent of the fake JS Date.
      await db.auditLog.updateMany({
        where: {
          entityId: portal.CERTIFICATE_PORTAL_SCOPE,
          action: { in: [portal.CERTIFICATE_BALANCE_ACTION, "CERTIFICATE_PORTAL_LOOKUP_STARTED"] },
        },
        data: { createdAt: new Date() },
      });
      vi.setSystemTime(new Date(now.getTime() + 40_000));
      sink.source.mockResolvedValue(86);
      await portal.refreshCertificateBalance(owner, true);
      await email.evaluateCertificateEmails(new Date());
      await deliver();
      expect(sink.accepted.size).toBe(2);
      expect(await db.certificateEmailIncident.count({ where: { kind: "REORDER" } })).toBe(2);
    });
    it("pauses an unclear Gmail send, then checks Sent before recording it", async () => {
      await policy();
      await balance(86);
      await email.evaluateCertificateEmails(now);
      sink.ambiguous = true;
      await deliver();
      expect(sink.accepted.size).toBe(1);
      const first = await db.certificateAlertEmail.findFirstOrThrow();
      expect(first.status).toBe("REVIEW");
      await settings.retryCertificateEmail(owner, first.id, first.nextAttemptAt);
      vi.setSystemTime(first.nextAttemptAt);
      await deliver(first.nextAttemptAt);
      await deliver(first.nextAttemptAt);
      expect(sink.accepted.size).toBe(1);
      expect(sink.find).toHaveBeenCalledTimes(1);
      expect(sink.send).toHaveBeenCalledTimes(1);
      expect((await db.certificateAlertEmail.findFirstOrThrow()).text).toBe(first.text);
      expect((await db.certificateAlertEmail.findFirstOrThrow()).status).toBe("ACCEPTED");
    });
    it("requires an owner Sent check before retrying an unclear send that was not sent", async () => {
      await policy();
      await balance(86);
      await email.evaluateCertificateEmails(now);
      sink.send.mockRejectedValueOnce(
        new CertificateGmailError("REVIEW", "Gmail did not confirm this send."),
      );
      await deliver();
      const row = await db.certificateAlertEmail.findFirstOrThrow();
      expect(row.status).toBe("REVIEW");
      vi.setSystemTime(row.nextAttemptAt);
      sink.find.mockResolvedValueOnce(null);
      await settings.retryCertificateEmail(owner, row.id, row.nextAttemptAt);
      expect(
        (await db.certificateAlertEmail.findUniqueOrThrow({ where: { id: row.id } })).status,
      ).toBe("PENDING");
      await balance(86, row.nextAttemptAt);
      await deliver(row.nextAttemptAt);
      expect(sink.send).toHaveBeenCalledTimes(2);
      expect(
        (await db.certificateAlertEmail.findUniqueOrThrow({ where: { id: row.id } })).status,
      ).toBe("ACCEPTED");
    });
    it("holds an abandoned worker send for review instead of automatically sending again", async () => {
      await policy();
      await balance(86);
      await email.evaluateCertificateEmails(now);
      const row = await db.certificateAlertEmail.findFirstOrThrow();
      await db.certificateAlertEmail.update({
        where: { id: row.id },
        data: {
          status: "RUNNING",
          firstAttemptAt: new Date(now.getTime() - 120_000),
          leaseUntil: new Date(now.getTime() - 1),
          leaseToken: "abandoned-worker",
        },
      });
      await deliver();
      expect(
        (await db.certificateAlertEmail.findUniqueOrThrow({ where: { id: row.id } })).status,
      ).toBe("REVIEW");
      expect(sink.send).not.toHaveBeenCalled();
    });
    it("never retries a previously attempted old-provider message through Gmail", async () => {
      await policy();
      await balance(86);
      await email.evaluateCertificateEmails(now);
      const row = await db.certificateAlertEmail.findFirstOrThrow();
      await db.certificateAlertEmail.update({
        where: { id: row.id },
        data: {
          fromEmail: "legacy@example.test",
          firstAttemptAt: new Date(now.getTime() - 60_000),
        },
      });
      await deliver();
      expect(
        (await db.certificateAlertEmail.findUniqueOrThrow({ where: { id: row.id } })).status,
      ).toBe("REVIEW");
      await expect(
        settings.retryCertificateEmail(owner, row.id, new Date(now.getTime() + 6 * 60_000)),
      ).rejects.toThrow("previous email provider");
      expect(sink.send).not.toHaveBeenCalled();
    });
    it("requires explicit opt-in and rechecks opt-out, roles and addresses before sending", async () => {
      expect((await settings.certificateEmailSettings(owner)).policy).toBeNull();
      await balance(86);
      await email.evaluateCertificateEmails(now);
      await deliver();
      expect(sink.send).not.toHaveBeenCalled();
      await expect(
        settings.saveCertificateEmailPolicy(manager, {
          active: true,
          recipients: [manager],
          revision: 0,
        }),
      ).rejects.toThrow("permission");
      await expect(policy(true, [retired])).rejects.toThrow("authorized");
      await policy();
      await email.evaluateCertificateEmails(now);
      await policy(false);
      await deliver();
      expect(sink.send).not.toHaveBeenCalled();
      expect(await db.certificateAlertEmail.count({ where: { status: "CANCELLED" } })).toBe(1);
    });
    it("uses the post-refresh clock so a new source timestamp is not mistaken for stale/future stock", async () => {
      await policy();
      const scheduleSettings =
        await import("../src/modules/automation/certificate-monitor-schedule");
      await scheduleSettings.saveCertificateMonitorSchedule(owner, {
        revision: 0,
        enabled: true,
        intervalHours: 1,
      });
      await balance(124, new Date(now.getTime() - 6 * 60_000));
      sink.source.mockImplementationOnce(async () => {
        vi.setSystemTime(new Date(now.getTime() + 20_000));
        return 86;
      });
      const result = await email.runScheduledCertificateChecks(now);
      expect(result.emails.accepted).toBe(1);
      expect((await db.certificateAlertEmail.findFirstOrThrow()).subject).toContain("Reorder now");
      expect(await db.certificateEmailIncident.count({ where: { kind: "STALE" } })).toBe(0);
    });
    it.each([{ active: false }, { role: "EMPLOYEE" as const }, { email: "changed@example.test" }])(
      "rechecks queued recipient authorization before a send: %j",
      async (change) => {
        await policy();
        await balance(86);
        await email.evaluateCertificateEmails(now);
        await db.user.update({ where: { id: owner }, data: change });
        await deliver();
        expect(sink.send).not.toHaveBeenCalled();
        expect((await db.certificateAlertEmail.findFirstOrThrow()).status).toBe("CANCELLED");
      },
    );
    it("does not send an overnight stale incident that recovered before opening", async () => {
      await policy();
      await balance(124, new Date("2026-10-12T21:59:00Z"));
      await email.evaluateCertificateEmails(new Date("2026-10-12T22:11:00Z"));
      vi.setSystemTime(new Date("2026-10-13T11:59:00Z"));
      await portal.refreshCertificateBalance(owner, true);
      await email.evaluateCertificateEmails(new Date("2026-10-13T12:00:00Z"));
      await deliver(new Date("2026-10-13T12:00:00Z"));
      expect(sink.send).not.toHaveBeenCalled();
      expect(
        await db.certificateEmailIncident.count({ where: { kind: "STALE", closedAt: null } }),
      ).toBe(0);
    });
    it("never automatically resends after the 23-hour Gmail review window", async () => {
      await policy();
      await balance(86);
      await email.evaluateCertificateEmails(now);
      const row = await db.certificateAlertEmail.findFirstOrThrow();
      await db.certificateAlertEmail.update({
        where: { id: row.id },
        data: { firstAttemptAt: new Date(now.getTime() - 24 * 60 * 60_000) },
      });
      await deliver();
      expect((await db.certificateAlertEmail.findFirstOrThrow()).status).toBe("REVIEW");
      expect(sink.send).not.toHaveBeenCalled();
    });
    it("respects closures and observes a full freshness window for never-verified stock", async () => {
      await policy();
      await balance(null);
      await email.evaluateCertificateEmails(now);
      expect(await db.certificateAlertEmail.count()).toBe(0);
      const later = new Date(now.getTime() + 10 * 60_000);
      await db.closure.create({ data: { date: "2026-10-12", reason: "Synthetic closure" } });
      await email.evaluateCertificateEmails(later);
      expect(await db.certificateAlertEmail.count()).toBe(0);
      await db.closure.deleteMany({ where: { date: "2026-10-12" } });
      await email.evaluateCertificateEmails(later);
      await deliver(later);
      expect(sink.accepted.size).toBe(1);
      expect((await db.certificateAlertEmail.findFirstOrThrow()).text).toContain(
        "Stock unavailable",
      );
    });
    it("loads paginated delivery history and stock metadata without changing settings or sending email", async () => {
      await db.certificateEmailIncident.create({
        data: {
          scope: portal.CERTIFICATE_PORTAL_SCOPE,
          kind: "REORDER",
          openedAt: now,
          emails: {
            create: Array.from({ length: 21 }, (_, index) => ({
              userId: `synthetic-recipient-${index}`,
              toEmail: `recipient-${index}@example.test`,
              fromEmail: "sink@example.test",
              subject: "Synthetic history record",
              html: "<p>Fixture</p>",
              text: "Fixture",
              nextAttemptAt: now,
              status: "ACCEPTED",
              acceptedAt: now,
              createdAt: new Date(now.getTime() + index * 1000),
            })),
          },
        },
      });
      const before = await db.auditLog.count();
      const first = await settings.certificateEmailSettings(owner);
      const second = await settings.certificateEmailSettings(owner, 2);
      expect(first.deliveries).toHaveLength(20);
      expect(second.deliveries).toHaveLength(1);
      expect(second.deliveryCount).toBe(21);
      expect(second.deliveryPage).toBe(2);
      expect(second.latestDelivery?.id).toBe(first.latestDelivery?.id);
      expect(second.deliveries[0].id).not.toBe(first.latestDelivery?.id);
      expect((await settings.certificateEmailSettings(owner, 500)).deliveryPage).toBe(2);
      expect((await settings.certificateEmailSettings(owner, -1)).deliveryPage).toBe(1);
      await expect(settings.certificateEmailSettings(manager)).rejects.toThrow("permission");
      const scheduleSettings =
        await import("../src/modules/automation/certificate-monitor-schedule");
      const result = await scheduleSettings.certificateMonitorScheduleSettings(owner);
      expect(result.portal.checkedAt).toBe(now.toISOString());
      expect(result.threshold).toBe(86);
      expect(result.schedule).toBeNull();
      expect(await db.auditLog.count()).toBe(before);
      expect(await db.reminderPolicy.count()).toBe(0);
      expect(sink.send).not.toHaveBeenCalled();
      expect(sink.source).not.toHaveBeenCalled();
    });
    it("saves owner-selected daily, four-hour and hourly schedules and only checks when due", async () => {
      const scheduleSettings =
        await import("../src/modules/automation/certificate-monitor-schedule");
      await expect(
        scheduleSettings.saveCertificateMonitorSchedule(manager, {
          revision: 0,
          enabled: true,
          intervalHours: 1,
        }),
      ).rejects.toThrow("permission");
      const saved = await scheduleSettings.saveCertificateMonitorSchedule(owner, {
        revision: 0,
        enabled: true,
        intervalHours: 4,
      });
      expect(saved.intervalHours).toBe(4);
      expect((await scheduleSettings.certificateMonitorScheduleSettings(owner)).threshold).toBe(86);
      await balance(124, new Date(now.getTime() - 6 * 60_000));
      sink.source.mockResolvedValue(124);
      const first = await email.runScheduledCertificateChecks(now);
      expect(first.refresh).toBe("checked");
      expect(sink.source).toHaveBeenCalledTimes(1);
      await db.auditLog.updateMany({
        where: {
          entityId: portal.CERTIFICATE_PORTAL_SCOPE,
          action: { in: [portal.CERTIFICATE_BALANCE_ACTION, "CERTIFICATE_PORTAL_LOOKUP_STARTED"] },
        },
        data: { createdAt: now },
      });
      vi.setSystemTime(new Date(now.getTime() + 60 * 60_000));
      await email.runScheduledCertificateChecks(new Date(now.getTime() + 60 * 60_000));
      expect(sink.source).toHaveBeenCalledTimes(1);
      const daily = await scheduleSettings.saveCertificateMonitorSchedule(owner, {
        revision: saved.revision,
        enabled: true,
        intervalHours: 24,
      });
      expect(daily.revision).toBe(saved.revision + 1);
      vi.setSystemTime(new Date(now.getTime() + 4 * 60 * 60_000));
      await email.runScheduledCertificateChecks(new Date(now.getTime() + 4 * 60 * 60_000));
      expect(sink.source).toHaveBeenCalledTimes(1);
      const hourly = await scheduleSettings.saveCertificateMonitorSchedule(owner, {
        revision: daily.revision,
        enabled: true,
        intervalHours: 1,
      });
      expect(hourly.intervalHours).toBe(1);
      vi.setSystemTime(new Date(now.getTime() + 4 * 60 * 60_000));
      await email.runScheduledCertificateChecks(new Date(now.getTime() + 4 * 60 * 60_000));
      expect(sink.source).toHaveBeenCalledTimes(2);
    });
    it("retries failed background refreshes on later scheduler invocations and can be paused", async () => {
      const scheduleSettings =
        await import("../src/modules/automation/certificate-monitor-schedule");
      await scheduleSettings.saveCertificateMonitorSchedule(owner, {
        revision: 0,
        enabled: true,
        intervalHours: 24,
      });
      await balance(124, new Date(now.getTime() - 6 * 60_000));
      sink.source
        .mockImplementationOnce(async () => {
          throw new Error("synthetic failure");
        })
        .mockImplementationOnce(async () => 86);
      const failure = await email.runScheduledCertificateChecks(now);
      expect(failure.refresh).toBe("failed");
      const persisted = await db.certificateAlertSchedule.findUniqueOrThrow({
        where: { id: "certificate-alerts" },
      });
      expect(persisted.lastError).toContain("GCAF did not confirm");
      await db.auditLog.updateMany({
        where: {
          entityId: portal.CERTIFICATE_PORTAL_SCOPE,
          action: {
            in: [
              portal.CERTIFICATE_BALANCE_ACTION,
              "CERTIFICATE_PORTAL_LOOKUP_STARTED",
              "CERTIFICATE_PORTAL_LOOKUP_FAILED",
            ],
          },
        },
        data: { createdAt: now },
      });
      vi.setSystemTime(new Date(now.getTime() + 1 * 60 * 60_000));
      const recovered = await email.runScheduledCertificateChecks(
        new Date(now.getTime() + 1 * 60 * 60_000),
      );
      expect(recovered.refresh).toBe("checked");
      expect(
        await db.certificateAlertSchedule.findUniqueOrThrow({
          where: { id: "certificate-alerts" },
        }),
      ).toMatchObject({ lastError: null });
      await scheduleSettings.saveCertificateMonitorSchedule(owner, {
        revision: 1,
        enabled: false,
        intervalHours: 24,
      });
      vi.setSystemTime(new Date(now.getTime() + 2 * 60 * 60_000));
      const paused = await email.runScheduledCertificateChecks(
        new Date(now.getTime() + 2 * 60 * 60_000),
      );
      expect(paused.refresh).toBe("not-due");
      expect(sink.source).toHaveBeenCalledTimes(2);
    });
    it("skips refresh and alert processing outside hours, Sunday and recorded closures", async () => {
      const scheduleSettings =
        await import("../src/modules/automation/certificate-monitor-schedule");
      await scheduleSettings.saveCertificateMonitorSchedule(owner, {
        revision: 0,
        enabled: true,
        intervalHours: 1,
      });
      await balance(86);

      const afterHours = await email.runScheduledCertificateChecks(
        new Date("2026-10-12T23:00:00Z"), // Monday, 7 PM Eastern.
      );
      expect(afterHours.refresh).toBe("outside-business-hours");
      expect(afterHours.emails).toMatchObject({ skipped: "outside-business-hours" });
      expect(sink.source).not.toHaveBeenCalled();
      expect(sink.send).not.toHaveBeenCalled();

      const sunday = await email.runScheduledCertificateChecks(
        new Date("2026-10-18T14:00:00Z"), // Sunday, 10 AM Eastern.
      );
      expect(sunday.refresh).toBe("outside-business-hours");
      expect(sink.source).not.toHaveBeenCalled();

      // Sunday's skip advances the due date to the following Monday.
      // Going back to the previous Monday only tests the not-due branch.
      await db.closure.create({ data: { date: "2026-10-19", reason: "Synthetic closure" } });
      const closure = await email.runScheduledCertificateChecks(
        new Date("2026-10-19T14:00:00Z"), // Monday, 10 AM Eastern, recorded closed.
      );
      expect(closure.refresh).toBe("outside-business-hours");
      expect(sink.source).not.toHaveBeenCalled();
      expect(
        await db.certificateAlertSchedule.findUniqueOrThrow({
          where: { id: "certificate-alerts" },
        }),
      ).toMatchObject({ lastAttemptAt: null, lastSuccessAt: null });
    });
  },
);

describe("Station email hours use the existing Eastern schedule", () => {
  const business = {
    configured: true,
    operatingDays: [1],
    operatingHours: { "1": { open: "08:00", close: "18:00" } },
  };
  it("honors DST, opening, closing, configured days and unknown schedules", () => {
    expect(certificateBusinessOpen(business, false, new Date("2026-03-09T12:00:00Z"))).toBe(true);
    expect(certificateBusinessOpen(business, false, new Date("2026-11-02T12:59:00Z"))).toBe(false);
    expect(certificateBusinessOpen(business, false, new Date("2026-11-02T13:00:00Z"))).toBe(true);
    expect(certificateBusinessOpen(business, false, new Date("2026-11-02T23:00:00Z"))).toBe(false);
    expect(certificateBusinessOpen(business, true, new Date("2026-11-02T13:00:00Z"))).toBe(false);
    expect(certificateBusinessOpen(null, false, new Date("2026-11-02T13:00:00Z"))).toBe(false);
  });
});

describe("Certificate background check hours", () => {
  it("honors the owner-provided weekday, Saturday, Sunday, closure and boundary hours", () => {
    expect(certificateMonitorWindowOpen(new Date("2026-12-07T13:00:00Z"), false)).toBe(true);
    expect(certificateMonitorWindowOpen(new Date("2026-12-07T22:59:00Z"), false)).toBe(true);
    expect(certificateMonitorWindowOpen(new Date("2026-12-07T23:00:00Z"), false)).toBe(false);
    expect(certificateMonitorWindowOpen(new Date("2026-12-05T13:00:00Z"), false)).toBe(true);
    expect(certificateMonitorWindowOpen(new Date("2026-12-05T21:59:00Z"), false)).toBe(true);
    expect(certificateMonitorWindowOpen(new Date("2026-12-05T22:00:00Z"), false)).toBe(false);
    expect(certificateMonitorWindowOpen(new Date("2026-12-06T15:00:00Z"), false)).toBe(false);
    expect(certificateMonitorWindowOpen(new Date("2026-12-07T13:00:00Z"), true)).toBe(false);
  });
});
