import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, systemDb } from "@/lib/db";
import { memberScope, runInBusiness } from "@/lib/tenancy/scope";
import { runInScope } from "@/lib/tenancy/context";
import { businessDate, addDays } from "@/lib/time";
import {
  addCollectionEvent,
  collectionsDashboard,
  saveCollectionAccount,
  saveCollectionPolicy,
  setInvoiceCollectionPause,
} from "@/modules/collections/accounts";
import { defaultPolicy } from "@/modules/collections/rules";
import {
  approveAutomaticCollectionMail,
  cancelAutomaticCollectionMail,
  collectionApprovalQueue,
  previewCollectionMail,
  processCollectionMail,
  reserveCollectionMail,
} from "@/modules/collections/mail";
import { runDealerCollections } from "@/modules/collections/runner";
import {
  createInvoice,
  recordManualDealerPayment,
  reverseDealerPayment,
} from "@/modules/finance/service";
import { invoiceMoney } from "@/modules/finance/invoice-email";
import { EmailSendError } from "@/lib/email/owner-summary";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";

const mock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email/owner-summary", async (original) => ({
  ...(await original<typeof import("@/lib/email/owner-summary")>()),
  sendTransactionalEmail: mock,
}));

const url = process.env.TEST_DATABASE_URL;
const activated = new Date("2026-11-20T13:00:00Z");
const slot = new Date("2026-12-08T15:00:00Z");

describe.skipIf(!url)("dealer collections in isolated PostgreSQL", () => {
  let business: string,
    foreign: string,
    owner: string,
    manager: string,
    restricted: string,
    outsider: string;
  let dealer: string;
  const scope = <T>(work: () => Promise<T>) => runInBusiness(business, work);
  beforeAll(async () => {
    if (!new URL(url!).pathname.endsWith("_test") || process.env.DATABASE_URL !== url)
      throw new Error("Use a disposable test database.");
    [business, foreign] = await systemDb.$transaction(async (tx) => {
      const pending = await tx.business.findMany({
        where: { ownershipVerifiedAt: null },
        select: { id: true },
      });
      const ids = pending.map(({ id }) => id);
      await tx.business.updateMany({
        where: { id: { in: ids } },
        data: { ownershipVerifiedAt: activated },
      });
      const created = [randomUUID(), randomUUID()];
      for (const id of created)
        await tx.business.create({
          data: { id, slug: id, name: "Test Emissions", ownershipVerifiedAt: activated },
        });
      await tx.business.updateMany({
        where: { id: { in: ids } },
        data: { ownershipVerifiedAt: null },
      });
      return created;
    });
    const actor = (businessId: string, role: "OWNER" | "ADMIN", grant = true) =>
      systemDb.user
        .create({
          data: {
            businessId,
            name: role,
            role,
            email: `${randomUUID()}@example.test`,
            businessWideAccess: grant,
            allStations: grant,
          },
        })
        .then(({ id }) => id);
    [owner, manager, restricted, outsider] = await Promise.all([
      actor(business, "OWNER"),
      actor(business, "ADMIN"),
      actor(business, "ADMIN", false),
      actor(foreign, "OWNER"),
    ]);
  });
  beforeEach(async () => {
    vi.stubEnv("COLLECTIONS_RESEND_API_KEY", "test-only-key");
    vi.stubEnv("COLLECTIONS_FROM_EMAIL", "collections@example.test");
    mock.mockReset().mockResolvedValue("mock-provider-id");
    await scope(async () => {
      await db.dealership.updateMany({ data: { active: false } });
      await db.notification.deleteMany({ where: { key: { startsWith: "collections:" } } });
      await db.dealerCollectionMail.deleteMany();
      await db.dealerCollectionPolicy.deleteMany();
      await db.workspaceJobSchedule.deleteMany();
      dealer = (
        await db.dealership.create({
          data: {
            code: randomUUID(),
            name: "Synthetic Auto",
            email: "billing@example.test",
            billingAddress: "100 Test Dr",
            termsDays: 30,
            defaultRateCents: 1500,
            taxBps: 0,
            termsReference: "Test agreement",
            termsAuthorizedBy: owner,
            termsAuthorizedAt: activated,
          },
        })
      ).id;
    });
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    const businessId = { in: [business, foreign].filter(Boolean) };
    await systemDb.$transaction(async (tx) => {
      await tx.notification.deleteMany({ where: { businessId } });
      await tx.dealerCollectionMail.deleteMany({ where: { businessId } });
      await tx.dealerCollectionEvent.deleteMany({ where: { businessId } });
      await tx.dealerCollectionInvoicePause.deleteMany({ where: { businessId } });
      await tx.dealerCollectionAccount.deleteMany({ where: { businessId } });
      await tx.dealerCollectionPolicy.deleteMany({ where: { businessId } });
      await tx.workspaceJobRun.deleteMany({ where: { businessId } });
      await tx.workspaceJobSchedule.deleteMany({ where: { businessId } });
      await tx.auditLog.deleteMany({ where: { businessId } });
      await tx.dealerPayment.deleteMany({ where: { businessId } });
      await tx.dealerInvoiceLine.deleteMany({ where: { businessId } });
      await tx.dealerService.updateMany({ where: { businessId }, data: { invoiceId: null } });
      await tx.dealerInvoice.deleteMany({ where: { businessId } });
      await tx.dealerService.deleteMany({ where: { businessId } });
      await tx.dealership.deleteMany({ where: { businessId } });
      await tx.user.deleteMany({ where: { businessId } });
      await tx.business.deleteMany({ where: { id: businessId } });
    });
  });

  function invoice(dueDate: string, totalCents = 126000, state: "SENT" | "VOIDED" = "SENT") {
    return db.dealerInvoice.create({
      data: {
        number: `TEST-${randomUUID()}`,
        dealershipId: dealer,
        totalCents,
        subtotalCents: totalCents,
        taxCents: 0,
        taxBps: 0,
        state,
        createdBy: owner,
        approvedBy: manager,
        approvedAt: activated,
        issueDate: addDays(dueDate, -30),
        dueDate,
        sentDate: addDays(dueDate, -30),
        deliveryReference: "Fixture delivery",
        notes: "",
        voidDate: state === "VOIDED" ? dueDate : null,
        voidReason: state === "VOIDED" ? "Fixture void" : null,
        snapshot: {
          name: "Synthetic Auto",
          billingAddress: "100 Test Dr",
          termsDays: 30,
          termsReference: "Test",
        },
      },
    });
  }
  const enable = (settings = defaultPolicy) =>
    saveCollectionPolicy(manager, { settings, enabled: true, version: 0 }, activated);
  const receipt = (invoiceId: string, amountCents: number, date = "2026-12-01") =>
    db.dealerPayment.create({
      data: {
        invoiceId,
        amountCents,
        date,
        reference: randomUUID(),
        evidence: "Test receipt",
        createdBy: owner,
      },
    });

  it(
    "uses the active dealership contact for collection approvals regardless of responsibility label",
    async () => {
      await scope(async () => {
        vi.stubEnv("COLLECTIONS_APP_URL", "https://quick-pass.example.test/");
        await db.dealership.update({ where: { id: dealer }, data: { email: "" } });
        await db.dealerContact.create({
          data: {
            dealershipId: dealer,
            name: "Primary contact",
            email: "primary@example.test",
            phone: "",
            purpose: "Dealership contact",
            source: "Fixture",
          },
        });
        await invoice("2026-12-01");
        await enable();
        await runDealerCollections(slot);

        const [approval] = (await collectionApprovalQueue(owner, slot)).items;
        expect(approval).toMatchObject({
          recipient: "primary@example.test",
          valid: true,
        });
      });
    },
  );

  it("queues automatic emails for approval and safely retries the approved message", async () => {
    await scope(async () => {
      vi.stubEnv("COLLECTIONS_APP_URL", "https://quick-pass.example.test/");
      const first = await invoice("2026-12-01");
      await invoice("2026-12-07", 5000);
      await receipt(first.id, 123000);
      await invoice("2026-12-04", 10000, "VOIDED");
      const paid = await invoice("2026-12-04", 10000);
      await receipt(paid.id, 10000, "2026-12-04");
      const { rows } = await collectionsDashboard(owner, slot);
      expect(rows.find((row) => row.dealer.id === dealer)).toMatchObject({
        outstanding: 8000,
        overdueCount: 2,
        oldestDays: 7,
      });
      await enable();
      await runDealerCollections(new Date("2026-12-08T13:00:00Z"));
      expect(mock).not.toHaveBeenCalled();
      await runDealerCollections(slot);
      const attempt = await db.dealerCollectionMail.findFirstOrThrow({
        where: { dealershipId: dealer },
      });
      expect(attempt).toMatchObject({ state: "AWAITING_APPROVAL", attempts: 0 });
      expect(mock).toHaveBeenCalledTimes(2);
      expect(mock.mock.calls[0][1].text).toContain("No email has been sent to the dealership.");
      expect(mock.mock.calls[1][1].text).toContain("No email has been sent to the dealership.");
      expect(attempt.stages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ invoiceId: first.id, name: "SECOND" }),
          expect.objectContaining({ name: "FIRST" }),
        ]),
      );
      const [approval] = (await collectionApprovalQueue(owner, slot)).items;
      expect(approval).toMatchObject({
        id: attempt.id,
        dealershipName: "Synthetic Auto",
        recipient: "billing@example.test",
        valid: true,
      });
      await expect(
        approveAutomaticCollectionMail(
          restricted,
          {
            mailId: attempt.id,
            fingerprint: approval.fingerprint,
          },
          slot,
        ),
      ).rejects.toThrow(/Business-wide billing access/);
      expect(await processCollectionMail(attempt.id, slot, owner)).toBe("AWAITING_APPROVAL");
      expect(mock).toHaveBeenCalledTimes(2);
      await receipt(first.id, 100, "2026-12-08");
      await expect(
        approveAutomaticCollectionMail(
          owner,
          { mailId: attempt.id, fingerprint: approval.fingerprint },
          slot,
        ),
      ).rejects.toThrow(/balance, recipient, or reminder changed/);
      const [updatedApproval] = (await collectionApprovalQueue(owner, slot)).items;
      expect(updatedApproval.fingerprint).not.toBe(approval.fingerprint);
      expect(updatedApproval.text).toContain("Remaining $29.00");

      mock.mockRejectedValueOnce(new EmailSendError(true));
      const approved = await approveAutomaticCollectionMail(
        owner,
        { mailId: attempt.id, fingerprint: updatedApproval.fingerprint },
        slot,
      );
      expect(approved.status).toBe("RETRY");
      expect(await db.dealerCollectionMail.findUnique({ where: { id: attempt.id } })).toMatchObject(
        { state: "RETRY", attempts: 1, approvedById: owner },
      );
      await Promise.all([
        runDealerCollections(new Date("2026-12-08T16:00:00Z")),
        runDealerCollections(new Date("2026-12-08T16:00:00Z")),
      ]);
      expect(mock).toHaveBeenCalledTimes(4);
      const [, delivery] = mock.mock.calls[3];
      expect(delivery.text).toContain(
        "Original $1,260.00 · Payments received $1,231.00 · Remaining $29.00",
      );
      expect(delivery.attachments).toHaveLength(3);
      expect(delivery.idempotencyKey).toBe(mock.mock.calls[2][1].idempotencyKey);
      expect(await db.dealerCollectionMail.findUnique({ where: { id: attempt.id } })).toMatchObject(
        { state: "ACCEPTED", providerId: "mock-provider-id" },
      );
    });
  });

  it("sends only an exact message approved by the verified Quick Pass mailbox", async () => {
    await scope(async () => {
      vi.stubEnv("COLLECTIONS_APP_URL", "https://quick-pass.example.test/");
      await invoice("2026-12-01");
      await enable();
      await runDealerCollections(slot);
      const attempt = await db.dealerCollectionMail.findFirstOrThrow({
        where: { dealershipId: dealer, kind: "AUTO", state: "AWAITING_APPROVAL" },
      });
      const [approval] = (await collectionApprovalQueue(owner, slot)).items;
      await db.dealerCollectionMail.update({
        where: { id: attempt.id },
        data: {
          state: "APPROVED",
          approvedById: null,
          approvedByEmail: GMAIL_INBOX_ADDRESS,
          approvedAt: slot,
          approvalFingerprint: approval.fingerprint,
          approvalReplyDecision: "YES",
          approvalReplyMessageId: "gmail-test-reply-1",
          approvalReplyAt: slot,
        },
      });

      expect(await processCollectionMail(attempt.id, slot)).toBe("ACCEPTED");
      expect(await db.dealerCollectionMail.findUnique({ where: { id: attempt.id } })).toMatchObject(
        {
          state: "ACCEPTED",
          approvedByEmail: GMAIL_INBOX_ADDRESS,
          approvalReplyDecision: "YES",
        },
      );
      expect(mock).toHaveBeenCalledTimes(3);
      expect(mock.mock.calls[2][1].toEmail).toBe("billing@example.test");
    });
  });

  it("does not send a Quick Pass message if its balance changes after email approval", async () => {
    await scope(async () => {
      vi.stubEnv("COLLECTIONS_APP_URL", "https://quick-pass.example.test/");
      const dueInvoice = await invoice("2026-12-01");
      await enable();
      await runDealerCollections(slot);
      const attempt = await db.dealerCollectionMail.findFirstOrThrow({
        where: { dealershipId: dealer, kind: "AUTO", state: "AWAITING_APPROVAL" },
      });
      const [approval] = (await collectionApprovalQueue(owner, slot)).items;
      await db.dealerCollectionMail.update({
        where: { id: attempt.id },
        data: {
          state: "APPROVED",
          approvedById: null,
          approvedByEmail: GMAIL_INBOX_ADDRESS,
          approvedAt: slot,
          approvalFingerprint: approval.fingerprint,
          approvalReplyDecision: "YES",
          approvalReplyMessageId: "gmail-test-reply-stale",
          approvalReplyAt: slot,
        },
      });
      await receipt(dueInvoice.id, 100, "2026-12-08");

      expect(await processCollectionMail(attempt.id, slot)).toBe("CANCELED");
      expect(mock).toHaveBeenCalledTimes(2);
      expect(await db.dealerCollectionMail.findUnique({ where: { id: attempt.id } })).toMatchObject(
        {
          state: "CANCELED",
          failure:
            "The balance, recipient, or reminder changed after approval. No dealership email was sent.",
        },
      );
    });
  });

  it("revalidates a preview after payment and honors invoice and promise pauses", async () => {
    await scope(async () => {
      const item = await invoice("2026-12-07");
      const preview = await previewCollectionMail(owner, dealer, "FIRST", item.id);
      expect(preview.count).toBe(1);
      await enable();
      await setInvoiceCollectionPause(manager, item.id, true);
      await runDealerCollections(slot);
      expect(mock).not.toHaveBeenCalled();
      await setInvoiceCollectionPause(manager, item.id, false);
      await addCollectionEvent(
        manager,
        {
          dealershipId: dealer,
          kind: "PROMISE",
          detail: "Will pay Friday.",
          promisedDate: "2026-12-11",
          pause: true,
        },
        slot,
      );
      await runDealerCollections(slot);
      expect(mock).not.toHaveBeenCalled();
      const mail = await reserveCollectionMail(owner, {
        dealershipId: dealer,
        invoiceId: item.id,
        stage: "FIRST",
        request: randomUUID(),
        fingerprint: preview.fingerprint,
      });
      const hold = Promise.withResolvers<void>();
      const locked = Promise.withResolvers<void>();
      const posted = db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183504)`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183505)`;
        await tx.dealerPayment.create({
          data: {
            invoiceId: item.id,
            amountCents: item.totalCents,
            date: businessDate(),
            reference: randomUUID(),
            evidence: "Concurrent receipt",
            createdBy: owner,
          },
        });
        locked.resolve();
        await hold.promise;
      });
      await locked.promise;
      const delivery = processCollectionMail(mail.id, new Date(), owner);
      hold.resolve();
      await posted;
      expect(await delivery).toBe("CANCELED");
      expect(mock).not.toHaveBeenCalled();
    });
  });

  it("lets an authorized manager cancel a queued automatic email before sending", async () => {
    await scope(async () => {
      await invoice("2026-12-07");
      await enable();
      await runDealerCollections(slot);
      const mail = await db.dealerCollectionMail.findFirstOrThrow({
        where: { dealershipId: dealer, kind: "AUTO" },
      });
      expect(mail.state).toBe("AWAITING_APPROVAL");
      expect(await cancelAutomaticCollectionMail(manager, mail.id)).toMatch(/will not be sent/);
      await runDealerCollections(new Date(slot.getTime() + 3_600_000));
      expect(await db.dealerCollectionMail.findUnique({ where: { id: mail.id } })).toMatchObject({
        state: "CANCELED",
      });
      expect(await db.dealerCollectionMail.count({ where: { dealershipId: dealer } })).toBe(1);
      expect(mock).not.toHaveBeenCalled();
    });
  });

  it("prevents concurrent credit reservations, records an override, and honors a manual hold", async () => {
    await scope(async () => {
      const today = businessDate();
      await saveCollectionPolicy(owner, {
        settings: { ...defaultPolicy, enforceLimit: true },
        enabled: false,
        version: 0,
      });
      const account = await saveCollectionAccount(manager, {
        dealershipId: dealer,
        version: 0,
        reason: "",
        manualHold: false,
        paused: false,
        creditLimitCents: 1600,
      });
      const service = () =>
        db.dealerService.create({
          data: {
            dealershipId: dealer,
            date: today,
            description: "Synthetic emissions",
            quantity: 1,
            unitCents: 1500,
            reference: randomUUID(),
            evidence: "Test service",
            createdBy: owner,
          },
        });
      const [a, b] = await Promise.all([service(), service()]);
      const input = (id: string) => ({
        dealershipId: dealer,
        issueDate: today,
        serviceIds: [id],
        notes: "",
      });
      const outcomes = await Promise.allSettled([
        createInvoice(owner, input(a.id)),
        createInvoice(manager, input(b.id)),
      ]);
      expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.find((result) => result.status === "rejected")).toMatchObject({
        reason: { message: expect.stringContaining("credit limit") },
      });
      const other = outcomes[0].status === "rejected" ? a : b;
      const override = await createInvoice(manager, {
        ...input(other.id),
        creditOverrideReason: "Approved test exception",
      });
      expect(override.state).toBe("DRAFT");
      expect(
        await db.auditLog.count({
          where: { action: "DEALER_COLLECTION_CREDIT_OVERRIDE", entityId: dealer },
        }),
      ).toBe(1);
      await saveCollectionAccount(owner, {
        dealershipId: dealer,
        version: account.version,
        reason: "Credit hold review",
        manualHold: true,
        paused: false,
        creditLimitCents: null,
      });
      const last = await service();
      await expect(createInvoice(owner, input(last.id))).rejects.toThrow(/credit hold/i);
    });
  });

  it("stops automated email with the workspace switch and denies restricted or foreign users", async () => {
    const privateScope = await memberScope(restricted, null);
    await expect(
      runInScope(privateScope, () => collectionsDashboard(restricted, slot)),
    ).rejects.toThrow(/business-wide/i);
    await expect(
      runInBusiness(foreign, () => previewCollectionMail(outsider, dealer, "FIRST")),
    ).rejects.toThrow("Dealership not found");
    await scope(async () => {
      await invoice("2026-12-07");
      await enable();
      await db.workspaceJobSchedule.create({
        data: {
          businessId: business,
          kind: "HOURLY_AUTOMATION",
          enabled: false,
          time: "00:00",
          weekdays: [1, 2, 3, 4, 5, 6, 7],
          intervalMinutes: 60,
          businessDay: 1,
        },
      });
      await runDealerCollections(slot);
      expect(mock).not.toHaveBeenCalled();
      expect(await db.dealerCollectionMail.count()).toBe(0);
    });
  });

  it("creates one weekly internal summary and respects notification recipient grants", async () => {
    await scope(async () => {
      await invoice("2026-12-04", 18000);
      const policy = { ...defaultPolicy, weekly: true, notices: ["OVERDUE"], recipients: [owner] };
      await saveCollectionPolicy(
        owner,
        { settings: policy, enabled: false, version: 0 },
        activated,
      );
      await Promise.all([runDealerCollections(slot), runDealerCollections(slot)]);
      const result = await db.notification.findMany({
        where: { key: { startsWith: "collections:" } },
      });
      expect(result.filter((item) => item.key.includes(":weekly:"))).toHaveLength(1);
      const ledger = await collectionsDashboard(owner, slot);
      expect(
        result.some((item) => item.title.includes(`${invoiceMoney(ledger.overdue)} overdue`)),
      ).toBe(true);
      expect(result.some((item) => item.key.includes(":overdue:"))).toBe(true);
      expect(result.every((item) => item.userId === owner)).toBe(true);
      expect(mock).not.toHaveBeenCalled();
    });
  });

  it("includes reversals and complete payments without changing historical receipt rows", async () => {
    await scope(async () => {
      const today = businessDate();
      const item = await invoice(addDays(today, -1), 126000);
      const payment = await recordManualDealerPayment(owner, {
        invoiceId: item.id,
        method: "CHECK",
        amount: "1260.00",
        date: today,
        requestId: randomUUID(),
        payerReference: "TEST",
        note: "Fixture receipt",
      });
      expect(
        (await collectionsDashboard(owner)).rows.find((row) => row.dealer.id === dealer)
          ?.outstanding,
      ).toBe(0);
      await reverseDealerPayment(owner, {
        id: payment.payment.id,
        date: today,
        reference: randomUUID(),
        evidence: "Fixture reversal",
      });
      expect(
        (await collectionsDashboard(owner)).rows.find((row) => row.dealer.id === dealer)
          ?.outstanding,
      ).toBe(126000);
    });
  });
});
