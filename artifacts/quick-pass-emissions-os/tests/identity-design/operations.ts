import { randomUUID, randomBytes } from "node:crypto";
import { expect } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { digest, type Login } from "@/modules/identity/account";
import { operate } from "@/modules/operations/service";
import { stepUp, type Command } from "@/modules/operations/permissions";
import {
  accountView,
  changeMembership,
  roster,
  selectWorkspace,
} from "@/modules/identity/membership";
import { readFile, report } from "@/modules/identity/resources";

// Test-only emergency proofs. Enrollment, rate limiting and recovery are
// independently exercised through Better Auth in the enclosing isolated suite.
async function proof(userId: string) {
  const code = randomBytes(16).toString("hex");
  await db.rateLimit.deleteMany({
    where: { key: "workspace:" + digest("factor:" + userId) },
  });
  await db.accessCode.create({ data: { userId, digest: digest(code) } });
  return code;
}
export async function workspace(key: Login, stationId: string) {
  const v = await accountView(key);
  if (v.stage !== "ready") throw Error("Expected enrollment");
  const memberId = v.choices.find((c) => c.stationId === stationId)!.memberId;
  const nonce = await selectWorkspace(key, {
    nonce: v.nonce,
    memberId,
    stationId,
  });
  const run = async (command: Command, data: object = {}) =>
    operate(key, {
      nonce,
      command,
      data,
      code: stepUp(command) ? await proof(key.subject) : undefined,
    });
  return { run, key, nonce, memberId };
}
export const date = "2025-01-03";
export const entry = {
  date,
  category: "OTHER",
  amountCents: 425,
  reference: "east-reference",
  description: "Office supplies",
  evidence: "Paper invoice for supplies",
  separateRecord: true,
  direction: "EXPENSE",
  basis: "MANUAL",
};
export async function stationTest(restricted: Login, owner: Login) {
  const q = await workspace(restricted, "q2");
  expect(await q.run("inspections")).toMatchObject({
    records: [{ id: "record-q2" }],
  });
  for (const command of [
    "settings",
    "employees",
    "finance",
    "personal",
    "payroll",
    "certificates",
    "dealerships",
    "campaigns",
    "reviewInspection",
  ] as const)
    await expect(q.run(command)).rejects.toThrow();
  await expect(q.run("dashboard", { businessId: "west" })).rejects.toThrow();
  const east = await workspace(owner, "e1");
  await expect(
    operate(owner, { command: "entry", data: entry, nonce: east.nonce }),
  ).rejects.toThrow();
  await workspace(owner, "e2");
  await expect(east.run("performance")).rejects.toThrow();
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE qp_operations");
    expect(await tx.financeEntry.count()).toBe(0);
    expect(await tx.stationRecord.count()).toBe(0);
  });
}
export async function grantTest(owner: Login, legacy: Login) {
  const independent = await workspace(owner, "e1");
  const member = await workspace(legacy, "e2");
  const target = async () =>
    (await roster(owner, independent.nonce)).find(
      (r) => r.id === member.memberId,
    )!;
  const assign = async (actions: string[]) =>
    changeMembership(owner, {
      nonce: independent.nonce,
      memberId: member.memberId,
      operation: "ASSIGN",
      revision: (await target()).revision,
      role: "MANAGER",
      rights: ["finance", "billing", "payroll", "export"],
      actions,
      code: await proof(owner.subject),
    });
  await assign([]);
  await expect(member.run("personal")).rejects.toThrow();
  const limited = await workspace(legacy, "e2");
  await limited.run("finance");
  await expect(limited.run("entry", entry)).rejects.toThrow();
  await assign(["finance.write", "billing.approve", "payroll.approve"]);
  await expect(limited.run("finance")).rejects.toThrow();
  const writer = await workspace(legacy, "e2");
  await writer.run("entry", entry);
  const invoice = await db.dealerInvoice.findFirstOrThrow({
    where: { businessId: "east" },
  });
  const approval = {
    id: invoice.id,
    version: invoice.version,
    decision: "APPROVE",
    date: invoice.issueDate,
    reference: "fixture",
    reason: "Checked service and totals",
  };
  await expect(independent.run("reviewInvoice", approval)).rejects.toThrow();
  await writer.run("reviewInvoice", approval);
  const payment = {
    invoiceId: invoice.id,
    requestId: randomUUID(),
    amount: "20.00",
    method: "CASH",
    date: invoice.issueDate,
  };
  await expect(writer.run("payment", payment)).rejects.toThrow();
  await independent.run("payment", payment);
  await independent.run("payment", payment);
  const receipts = await db.dealerPayment.findMany({
    where: { invoiceId: invoice.id },
  });
  expect(receipts).toHaveLength(1);
  expect(await writer.run("receipt", { id: receipts[0].id })).toMatchObject({
    payments: [{ amountCents: 2000 }],
  });
  const employeeId = "employee-eastOwner",
    businessId = "east";
  const period = await db.payrollPeriod.findFirstOrThrow({
    where: { businessId },
  });
  await db.employee.update({
    where: { id: employeeId },
    data: { jobRole: "Inspector" },
  });
  await db.payArrangement.create({
    data: {
      employeeId,
      businessId,
      effectiveDate: date,
      kind: "DAILY",
      amountCents: 12000,
      createdBy: owner.subject,
      reason: "Fixture attendance pay",
    },
  });
  await db.dailyEmission.create({
    data: {
      employeeId,
      businessId,
      date,
      count: 3,
      sourceRef: "count-1",
      reason: "Approved test count",
      createdBy: (
        await db.accessAuthority.findUniqueOrThrow({
          where: { memberId: member.memberId },
        })
      ).actorId!,
      approvedBy: owner.subject,
      approvedAt: new Date(),
    },
  });
  await independent.run("time", {
    periodId: period.id,
    employeeId,
    version: 0,
    reason: "Validated source count",
    emissionsComplete: true,
  });
  const payroll = await db.payrollInput.findFirstOrThrow({
    where: { businessId },
  });
  await expect(
    independent.run("approveTime", {
      id: payroll.id,
      version: payroll.version,
    }),
  ).rejects.toThrow();
  await writer.run("approveTime", { id: payroll.id, version: payroll.version });
  await independent.run("draft", { periodId: period.id });
  const draft = await db.payrollDraft.findFirstOrThrow({
    where: { businessId },
  });
  expect(draft.totalCents).toBe(12000);
  await writer.run("reviewDraft", {
    id: draft.id,
    decision: "APPROVED",
    reason: "Checked daily activity",
  });
  const row = await db.financeEntry.findFirstOrThrow({
    where: { businessId: "east", reference: entry.reference },
  });
  expect(row.createdBy).not.toBe(legacy.subject);
  const review = {
    id: row.id,
    version: row.version,
    decision: "VERIFY",
    reason: "Checked against invoice",
  };
  await expect(writer.run("reviewEntry", review)).rejects.toThrow();
  await independent.run("reviewEntry", review);
  const expense = (await writer.run("expense", {
    title: "Receipt",
    date,
    amountCents: 100,
  })) as { id: string };
  await expect(
    writer.run("attach", {
      expenseId: expense.id,
      filename: "bad.pdf",
      content: Buffer.from("private evidence").toString("base64"),
    }),
  ).rejects.toThrow();
  const attachment = (await writer.run("attach", {
    expenseId: expense.id,
    filename: "copy.txt",
    content: Buffer.from("private evidence").toString("base64"),
  })) as { id: string };
  const get = async (k: Login, nonce: string) =>
    readFile(k, {
      nonce,
      kind: "expense",
      id: attachment.id,
      code: await proof(k.subject),
    });
  expect(await get(legacy, writer.nonce)).toBe(
    Buffer.from("private evidence").toString("base64"),
  );
  await expect(get(owner, independent.nonce)).rejects.toThrow();
  const exportRows = async () =>
    report(
      legacy,
      {
        nonce: writer.nonce,
        domain: "finance",
        code: await proof(legacy.subject),
      },
      true,
    );
  await exportRows();
  await changeMembership(owner, {
    nonce: independent.nonce,
    memberId: member.memberId,
    revision: (await target()).revision,
    operation: "SUSPEND",
    code: await proof(owner.subject),
  });
  await expect(writer.run("finance")).rejects.toThrow();
  await expect(get(legacy, writer.nonce)).rejects.toThrow();
  await expect(exportRows()).rejects.toThrow();
  const change = async (operation: "RESTORE" | "ASSIGN") =>
    changeMembership(owner, {
      nonce: independent.nonce,
      memberId: member.memberId,
      revision: (await target()).revision,
      operation,
      code: await proof(owner.subject),
      ...(operation === "ASSIGN"
        ? {
            role: "MANAGER",
            rights: ["finance"],
            expiresAt: new Date(Date.now() + 1000).toISOString(),
          }
        : {}),
    });
  await change("RESTORE");
  await change("ASSIGN");
  const restored = await workspace(legacy, "e2");
  await restored.run("finance");
  await new Promise((r) => setTimeout(r, 1100));
  await expect(restored.run("finance")).rejects.toThrow();
  await expect(get(legacy, restored.nonce)).rejects.toThrow();
  const after = await accountView(legacy);
  expect(after.stage === "ready" && after.selected === null).toBe(true);
}
