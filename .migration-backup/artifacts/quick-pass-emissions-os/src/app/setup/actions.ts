"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { currentUser } from "@/lib/access";
import { db } from "@/lib/db";
import { systemDb } from "@/lib/system-db";
import { TenantScopeError } from "@/lib/tenancy/context";
import { dateString } from "@/lib/validation";
import { contactPhoneInput } from "@/lib/contact-address";
import { BusinessError } from "@/modules/phase2";
import * as finance from "@/modules/finance/service";
import { saveReminderPolicy } from "@/modules/automation/service";
import {
  BRAND_THEMES,
  COLOR_MODES,
  COUNTER_PAYMENT_METHODS,
  INTEGRATIONS,
  OPTIONAL_AREAS,
  OPTIONAL_FEATURES,
  requiredComplete,
  requiredStepsFor,
  setupSteps,
} from "@/modules/setup/catalog";
import {
  completeStep,
  inStation,
  openSetup,
  placeholderStationHash,
  requireStep,
  stationNumberHash,
  type OpenSetup,
} from "@/modules/setup/service";
import { designatedStationGcafReady } from "@/modules/gcaf/connection-service";
import { parseAnalyzerSetupForm } from "@/modules/setup/analyzers";
import { createManagerAccount, saveEmployee, saveSettings, type ActionState } from "../actions";

/** Owner-only, open setup; errors are shown on the step instead of a crash page. */
async function setupAction(
  step: string,
  work: (open: OpenSetup) => Promise<string | ActionState>,
): Promise<ActionState> {
  const user = await currentUser();
  let target: string;
  try {
    const open = await openSetup(user.id, user.role);
    requireStep(step, open.setup, open.stepOptions);
    const result = await work(open);
    if (typeof result !== "string") return result;
    target = result;
  } catch (error) {
    if (error instanceof z.ZodError)
      return { ok: false, message: error.issues[0]?.message || "Check your entries." };
    if (error instanceof BusinessError || error instanceof TenantScopeError)
      return { ok: false, message: error.message };
    console.error("Business setup step failed", step, error instanceof Error ? error.name : "");
    return { ok: false, message: "This step could not be saved. Check your entries and retry." };
  }
  revalidatePath("/", "layout");
  redirect(target);
}
const fail = (message: string) => {
  throw new BusinessError(message);
};
const blank = z.string().trim().max(500).default("");
const money = (label: string, max = 100000) =>
  z.coerce
    .number({ message: `Enter ${label}.` })
    .min(0, `Enter ${label}.`)
    .max(max, `Enter ${label}.`)
    .transform((v) => Math.round(v * 100));

/** Re-run another step's existing action and surface its own validation message. */
async function delegate(
  action: (state: ActionState, form: FormData) => Promise<ActionState>,
  form: FormData,
) {
  const result = await action({}, form);
  if (result.ok === false) fail(result.message ?? "Check your entries.");
  return result;
}

// 1. Business identity ---------------------------------------------------------------------
export async function saveBusinessStep(_: ActionState, form: FormData) {
  return setupAction("business", async (open) => {
    const v = z
      .object({
        name: z.string().trim().min(2, "Enter your business name.").max(120),
        phone: contactPhoneInput,
        contactEmail: z
          .union([z.email("Enter a valid business email."), z.literal("")])
          .transform((e) => e.toLowerCase()),
        address: blank,
        website: z.string().trim().max(200).default(""),
      })
      .parse(Object.fromEntries(form));
    await db.business.update({ where: { id: open.business.id }, data: v });
    return `/setup/${await completeStep(open, "business", { business: v })}`;
  });
}

// 2. Stations ------------------------------------------------------------------------------
const stationRow = z.object({
  id: z.string().max(100).default(""),
  name: z.string().trim().min(1, "Enter a name for each station.").max(120),
  address: blank,
  emissionsProgram: z.enum(["GEORGIA", "UNCONFIRMED"]).default("GEORGIA"),
  number: z
    .string()
    .trim()
    .toUpperCase()
    .max(40)
    .regex(/^[A-Z0-9_-]*$/, "Station numbers use letters, numbers, dashes or underscores."),
});
export async function saveStationsStep(_: ActionState, form: FormData) {
  return setupAction("stations", async (open) => {
    const multiple = form.get("multiple") === "yes";
    const count = Math.min(Number(form.get("count")) || 1, 20);
    const rows = Array.from({ length: multiple ? count : 1 }, (_, i) =>
      stationRow.parse({
        id: form.get(`station${i}.id`) ?? "",
        name: form.get(`station${i}.name`) ?? "",
        address: form.get(`station${i}.address`) ?? "",
        emissionsProgram: form.get(`station${i}.emissionsProgram`) ?? "GEORGIA",
        number: form.get(`station${i}.number`) ?? "",
      }),
    );
    if (!rows.length) fail("Please add at least one station.");
    const numbers = rows.map((r) => r.number).filter(Boolean);
    if (new Set(numbers).size !== numbers.length) fail("Please enter each station number once.");
    const certificate = Number(form.get("certificateStation") ?? 0);
    if (!(certificate >= 0 && certificate < rows.length))
      fail("Choose the station connected to the GCAF certificate portal.");
    const georgiaStation = rows.some((r) => r.emissionsProgram === "GEORGIA");
    if (georgiaStation && rows[certificate].emissionsProgram !== "GEORGIA")
      fail("Choose a Georgia station as the GCAF certificate station.");
    const existing = await db.station.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const kept = new Set<string>();
    const saved: { id: string; name: string; registered: boolean; certificate: boolean }[] = [];
    for (const [i, row] of rows.entries()) {
      const before = existing.find((s) => s.id === row.id);
      if (row.id && !before) fail("Please reload: a station changed in another window.");
      // A blank number keeps what was saved (the raw number is never shown again).
      const hash = row.number
        ? stationNumberHash(row.number)
        : (before?.stationHash ?? placeholderStationHash());
      const registered = row.number ? true : (before?.registeredNumber ?? false);
      if (row.number) {
        // Station numbers are unique across every workspace (they key station records).
        const owner = await systemDb.station.findUnique({
          where: { stationHash: hash },
          select: { id: true },
        });
        if (owner && owner.id !== before?.id)
          fail(`This station number is already registered to a workspace (${row.name}).`);
      }
      if (before && before.stationHash !== hash) {
        const records = await systemDb.stationAuthorization.count({
          where: { stationHash: before.stationHash },
        });
        if (records) fail(`Clear the license date for ${row.name} before changing its number.`);
      }
      const data = {
        name: row.name,
        address: row.address,
        stationHash: hash,
        registeredNumber: registered,
        emissionsProgram: row.emissionsProgram === "GEORGIA" ? ("GEORGIA" as const) : null,
        active: true,
      };
      const station = before
        ? await db.station.update({ where: { id: before.id }, data })
        : await db.station.create({ data: { ...data, businessId: open.business.id } });
      kept.add(station.id);
      saved.push({
        id: station.id,
        name: station.name,
        registered,
        certificate: i === certificate,
      });
    }
    // Stations removed in this step are retired, never deleted (they may hold history later).
    await db.station.updateMany({
      where: { id: { notIn: [...kept] }, active: true },
      data: { active: false, certificatePortal: false },
    });
    await db.station.updateMany({ where: {}, data: { certificatePortal: false } });
    await db.station.update({
      where: { id: saved[certificate].id },
      data: { certificatePortal: true },
    });
    return `/setup/${await completeStep(
      open,
      "stations",
      { stations: { multiple, saved, georgiaStation } },
      {
        stepOptions: { georgiaStation },
        incompleteSteps: ["analyzers", "gcaf"],
      },
    )}`;
  });
}

// 2a. Emissions analyzer equipment -----------------------------------------------------------
export async function saveAnalyzersStep(_: ActionState, form: FormData) {
  return setupAction("analyzers", async (open) => {
    const stations = await db.station.findMany({
      where: { active: true, emissionsProgram: "GEORGIA" },
      select: { id: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    if (!stations.length) fail("Add a Georgia station before choosing its analyzer.");
    const stationIds = stations.map((station) => station.id);
    const groups = parseAnalyzerSetupForm(form, stationIds);
    const existing = await db.equipment.findMany({
      where: { stationId: { in: stationIds }, category: "ANALYZER" },
    });
    const submittedIds = groups.flatMap((group) =>
      group.entries.map((entry) => entry.id).filter(Boolean),
    );
    if (new Set(submittedIds).size !== submittedIds.length)
      fail("An analyzer record can only be selected once.");
    for (const group of groups) {
      for (const entry of group.entries) {
        if (
          entry.id &&
          !existing.some((row) => row.id === entry.id && row.stationId === group.stationId)
        )
          fail("An analyzer record changed. Reload this setup step and try again.");
      }
    }
    const retained = new Set<string>();
    const removed = existing.filter((row) => row.active && !submittedIds.includes(row.id));
    for (const row of removed) {
      const [tickets, plans, downtime] = await Promise.all([
        db.maintenanceTicket.count({
          where: { equipmentId: row.id, status: { notIn: ["COMPLETED", "CANCELLED"] } },
        }),
        db.maintenancePlan.count({ where: { equipmentId: row.id, active: true } }),
        db.downtimeEvent.count({ where: { equipmentId: row.id, endedAt: null } }),
      ]);
      if (tickets || plans || downtime)
        fail("Close open service work and downtime before removing an analyzer.");
    }

    for (const group of groups) {
      for (const entry of group.entries) {
        const before = entry.id ? existing.find((row) => row.id === entry.id) : null;
        const equipment = {
          name: `${entry.manufacturerName} emissions analyzer`,
          category: "ANALYZER" as const,
          manufacturer: entry.manufacturerName,
          stationId: group.stationId,
          model: entry.model,
          serial: entry.serial,
          active: true,
        };
        const row = before
          ? await db.equipment.update({
              where: { id: before.id },
              data: { ...equipment, version: { increment: 1 } },
            })
          : await db.equipment.create({
              data: {
                ...equipment,
                code: `AN-${randomUUID().toUpperCase()}`,
                businessId: open.business.id,
              },
            });
        retained.add(row.id);
      }
    }
    await db.equipment.updateMany({
      where: {
        stationId: { in: stationIds },
        category: "ANALYZER",
        active: true,
        ...(retained.size ? { id: { notIn: [...retained] } } : {}),
      },
      data: { active: false, version: { increment: 1 } },
    });
    revalidatePath("/vendors");
    revalidatePath("/equipment");
    return `/setup/${await completeStep(open, "analyzers", { analyzers: { configured: true } })}`;
  });
}

// 2b. Connect GCAF (required for Georgia station onboarding) -------------------------------
export async function completeGcafStep() {
  await setupAction("gcaf", async (open) => {
    const ready = await designatedStationGcafReady();
    if (!ready) {
      fail(
        "Verify your station and complete both initial data checks (certificate balance and recent inspections) before continuing.",
      );
    }
    return `/setup/${await completeStep(open, "gcaf", { gcaf: { ready: true } })}`;
  });
}

// 3. Hours (the existing business-days setting) ---------------------------------------------
export async function saveHoursStep(_: ActionState, form: FormData) {
  return setupAction("hours", async (open) => {
    await delegate(saveSettings, form);
    const days = form.getAll("operatingDays").map(Number);
    return `/setup/${await completeStep(open, "hours", { hours: { days } })}`;
  });
}

// 4. Pricing -------------------------------------------------------------------------------
export async function savePricingStep(_: ActionState, form: FormData) {
  return setupAction("pricing", async (open) => {
    const v = z
      .object({ price: money("the price of one emissions test", 500) })
      .parse(Object.fromEntries(form));
    if (v.price < 100) fail("Please enter a test price of at least $1.00.");
    await db.business.update({
      where: { id: open.business.id },
      data: { testPriceCents: v.price },
    });
    return `/setup/${await completeStep(open, "pricing", { pricing: { priceCents: v.price } })}`;
  });
}

// 5. Optional areas ------------------------------------------------------------------------
export async function saveAreasStep(_: ActionState, form: FormData) {
  return setupAction("extras", async (open) => {
    const areas = form
      .getAll("areas")
      .map(String)
      .filter((a) => (OPTIONAL_AREAS as readonly string[]).includes(a));
    const optionalFeatures = form
      .getAll("optionalFeatures")
      .map(String)
      .filter((key) => OPTIONAL_FEATURES.some((feature) => feature.key === key));
    return `/setup/${await completeStep(open, "extras", { areas, optionalFeatures }, { areas })}`;
  });
}

// Payments ---------------------------------------------------------------------------------
export async function savePaymentsStep(_: ActionState, form: FormData) {
  return setupAction("payments", async (open) => {
    const methods = form
      .getAll("methods")
      .map(String)
      .filter((m) => (COUNTER_PAYMENT_METHODS as readonly string[]).includes(m));
    if (!methods.length) fail("Please choose at least one way customers pay.");
    const checkPayableTo = methods.includes("check")
      ? z
          .string()
          .trim()
          .min(1, "Enter who checks are made payable to.")
          .max(120)
          .parse(form.get("checkPayableTo") ?? "")
      : "";
    const onlinePayments = form.get("onlinePayments") === "yes";
    return `/setup/${await completeStep(open, "payments", {
      payments: { methods, checkPayableTo, onlinePayments },
    })}`;
  });
}

// Dealership billing -----------------------------------------------------------------------
export async function saveBillingStep(_: ActionState, form: FormData) {
  return setupAction("billing", async (open) => {
    const raw = Object.fromEntries(form);
    const v = z
      .object({
        invoicePrefix: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9]{1,8}$/, "Use 1–8 letters or numbers for the invoice prefix."),
        rate: money("the price per dealership car", 500),
        termsDays: z.coerce
          .number()
          .int("Enter payment terms in whole days.")
          .min(0, "Enter payment terms between 0 and 120 days.")
          .max(120, "Enter payment terms between 0 and 120 days."),
        tax: z.coerce
          .number()
          .min(0, "Enter a tax rate between 0% and 20%.")
          .max(20, "Enter a tax rate between 0% and 20%."),
      })
      .parse(raw);
    await db.business.update({
      where: { id: open.business.id },
      data: {
        invoicePrefix: v.invoicePrefix,
        dealerRateCents: v.rate,
        dealerTermsDays: v.termsDays,
        dealerTaxBps: Math.round(v.tax * 100),
      },
    });
    let dealership: string | null = null;
    const name = String(raw.dealerName ?? "").trim();
    if (name) {
      const exists = await db.dealership.findFirst({ where: { name }, select: { name: true } });
      if (!exists) {
        const row = await finance.saveDealer(open.userId, {
          version: 0,
          name,
          email: String(raw.dealerEmail ?? "").trim(),
          phone: String(raw.dealerPhone ?? "").trim(),
          billingAddress: String(raw.dealerAddress ?? "").trim(),
          notes: "",
          reason: "First dealership added during business setup.",
        });
        dealership = row.name;
      } else dealership = exists.name;
    }
    return `/setup/${await completeStep(open, "billing", {
      billing: {
        invoicePrefix: v.invoicePrefix,
        rateCents: v.rate,
        termsDays: v.termsDays,
        taxBps: Math.round(v.tax * 100),
        dealership,
      },
    })}`;
  });
}

// Staff: invitations and inspectors run the same actions as Employees -----------------------
export async function inviteSetupManager(_: ActionState, form: FormData) {
  return setupAction("staff", async () => {
    form.set("role", "ADMIN");
    return delegate(createManagerAccount, form);
  });
}
export async function addSetupInspector(_: ActionState, form: FormData) {
  return setupAction("staff", async () => {
    form.delete("id");
    if (!form.get("jobRole")) form.set("jobRole", "Emissions inspector");
    await delegate(saveEmployee, form);
    return { ok: true, message: `${form.get("name")} was added to staff.` };
  });
}
export async function saveStaffStep() {
  return setupAction("staff", async (open) => {
    const [managers, inspectors] = await Promise.all([
      db.user.count({ where: { role: "ADMIN", active: true } }),
      db.employee.count({ where: { user: { role: "EMPLOYEE", active: true } } }),
    ]);
    return `/setup/${await completeStep(open, "staff", { staff: { managers, inspectors } })}`;
  });
}

// Renewals and reminders -------------------------------------------------------------------
export async function saveRenewalsStep(_: ActionState, form: FormData) {
  return setupAction("renewals", async (open) => {
    const stations = await db.station.findMany({ where: { active: true } });
    const licenses: Record<string, string> = {};
    for (const station of stations) {
      const value = String(form.get(`license.${station.id}`) ?? "").trim();
      if (!value) continue;
      const date = dateString.safeParse(value);
      if (!date.success) fail(`Enter a valid license expiration date for ${station.name}.`);
      licenses[station.id] = value;
      await inStation(station.id, async () => {
        const current = await db.stationAuthorization.findFirst({
          where: { stationHash: station.stationHash },
        });
        if (current)
          await db.stationAuthorization.update({
            where: { id: current.id },
            data: { expiresOn: value },
          });
        else
          await db.stationAuthorization.create({
            data: { stationHash: station.stationHash, expiresOn: value },
          });
      });
    }
    const advanceDays = z.coerce
      .number()
      .int()
      .min(1, "Remind between 1 and 120 days ahead.")
      .max(120, "Remind between 1 and 120 days ahead.")
      .parse(form.get("advanceDays") ?? 30);
    const kinds = form
      .getAll("reminders")
      .map(String)
      .filter((k): k is "CERTIFICATION" | "DEALER" => k === "CERTIFICATION" || k === "DEALER");
    for (const kind of ["CERTIFICATION", "DEALER"] as const) {
      const old = await db.reminderPolicy.findFirst({
        where: { kind },
        orderBy: { revision: "desc" },
      });
      const active = kinds.includes(kind);
      if (!old && !active) continue;
      await saveReminderPolicy(open.userId, {
        kind,
        active,
        advanceDays,
        escalationDays: 7,
        recipients: [open.userId],
        escalationRecipients: [open.userId],
        revision: old?.revision ?? 0,
      });
    }
    return `/setup/${await completeStep(open, "renewals", {
      renewals: { licenses, reminders: kinds, advanceDays },
    })}`;
  });
}

// Branding and theme -----------------------------------------------------------------------
export async function saveBrandingStep(_: ActionState, form: FormData) {
  return setupAction("branding", async (open) => {
    const v = z
      .object({
        brandTheme: z.enum(Object.keys(BRAND_THEMES) as [string, ...string[]], {
          message: "Choose a color theme.",
        }),
        colorMode: z.enum(COLOR_MODES, { message: "Choose how the app starts." }),
      })
      .parse(Object.fromEntries(form));
    await db.business.update({
      where: { id: open.business.id },
      data: { brandTheme: v.brandTheme, defaultColorMode: v.colorMode },
    });
    return `/setup/${await completeStep(open, "branding", { branding: v })}`;
  });
}

// Integrations: requests are recorded only; nothing contacts a provider ----------------------
export async function saveIntegrationsStep(_: ActionState, form: FormData) {
  return setupAction("integrations", async (open) => {
    const requested = form
      .getAll("requested")
      .map(String)
      .filter((k) => INTEGRATIONS.some((i) => i.key === k));
    return `/setup/${await completeStep(open, "integrations", { integrations: { requested } })}`;
  });
}

// Review and finish ------------------------------------------------------------------------
export async function finishSetup() {
  return setupAction("review", async (open) => {
    if (!requiredComplete(open.setup.completed, open.stepOptions))
      fail(`Please finish ${requiredStepsFor(open.stepOptions).join(", ")} first.`);
    if (open.stepOptions.georgiaStation) {
      const gcafReady = await designatedStationGcafReady();
      if (!gcafReady) {
        fail(
          "Complete GCAF station verification and both initial data checks before finishing setup.",
        );
      }
    }
    const missing = setupSteps(open.setup.areas, open.stepOptions).filter(
      (s) => s !== "review" && !open.setup.completed.includes(s),
    );
    if (missing.length) fail("Please save every chosen setup step first.");
    await completeStep(open, "review", {});
    await db.business.update({
      where: { id: open.business.id },
      data: { setupCompletedAt: new Date() },
    });
    await db.auditLog.create({
      data: {
        actorId: open.userId,
        action: "BUSINESS_SETUP_COMPLETED",
        entityId: open.business.id,
        details: { areas: open.setup.areas },
      },
    });
    return "/dashboard";
  });
}
