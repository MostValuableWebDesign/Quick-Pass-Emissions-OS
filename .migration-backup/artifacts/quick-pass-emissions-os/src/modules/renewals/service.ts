import { type CertificationRenewalProgress, type Role, type Prisma } from "@prisma/client";
import { z } from "zod";
import { businessDate } from "@/lib/time";
import {
  businessFeaturePolicy,
  requireEnabledBusinessFeature,
} from "@/modules/business-features/policy";
import { readAsActor } from "@/lib/read-as-actor";
import { canManageRole } from "@/lib/policy";
import { dateString } from "@/lib/validation";
import { activeStationHash } from "@/modules/station/service";
import { readStationEmissionsProgram } from "@/modules/station/emissions-program";
import { automation } from "@/modules/automation/transaction";
import { reconcileReminders } from "@/modules/automation/reminders";
import { audit, requireRule } from "@/modules/phase2";
import {
  daysUntil,
  filingDeadline,
  renewalDateStatus,
  renewalWarningDays,
  sortRenewals,
  type GeorgiaRenewalDateStatus,
} from "./rules";

const managerRoles: Role[] = ["OWNER", "ADMIN"];
const sourceTypes = ["INSPECTOR_CERTIFICATION", "STATION_AUTHORIZATION"] as const;
const progressValues = ["NOT_STARTED", "IN_PROGRESS"] as const;
type RenewalSource = (typeof sourceTypes)[number];

const sourceFields = z.object({
  source: z.enum(sourceTypes),
  employeeId: z.string().trim().max(100).optional(),
});

function validateSource(
  value: { source: RenewalSource; employeeId?: string },
  ctx: z.RefinementCtx,
) {
  if (value.source === "INSPECTOR_CERTIFICATION" && !value.employeeId)
    ctx.addIssue({ code: "custom", message: "Choose a certification record." });
}

const progressInput = sourceFields
  .extend({
    progress: z.enum(progressValues),
    ownerId: z.string().trim().max(100).optional(),
  })
  .superRefine(validateSource);

const confirmedDateInput = sourceFields
  .extend({ expirationDate: dateString })
  .superRefine(validateSource);

const applicationSubmissionInput = sourceFields
  .extend({ submittedOn: dateString })
  .superRefine(validateSource);

type RenewalSnapshot = {
  expiration: string | null;
  progress: CertificationRenewalProgress;
  ownerId: string | null;
  applicationSubmittedOn: string | null;
};

export type RenewalHistoryEntry = {
  id: string;
  previousExpiration: string | null;
  newExpiration: string | null;
  previousProgress: CertificationRenewalProgress | null;
  newProgress: CertificationRenewalProgress | null;
  previousApplicationSubmittedOn: string | null;
  newApplicationSubmittedOn: string | null;
  previousOwnerName: string | null;
  newOwnerName: string | null;
  actorName: string;
  createdAt: string;
};

export type CertificationRenewalItem = {
  key: string;
  source: RenewalSource;
  recordId: string | null;
  employeeId: string | null;
  title: string;
  expirationDate: string | null;
  fileByDate: string | null;
  daysRemaining: number | null;
  dateStatus: GeorgiaRenewalDateStatus;
  progress: CertificationRenewalProgress;
  applicationSubmittedOn: string | null;
  isGeorgia: boolean;
  ownerId: string | null;
  ownerName: string | null;
  editable: boolean;
  history: RenewalHistoryEntry[];
};

export type CertificationRenewalsData = {
  today: string;
  advanceDays: number;
  isGeorgia: boolean;
  emissionsProgram: "GEORGIA" | null;
  verifiedByGcaf: boolean;
  inspectorCertificationEnabled: boolean;
  items: CertificationRenewalItem[];
  managers: { id: string; name: string; active: boolean }[];
};

async function validateNewOwner(
  tx: Prisma.TransactionClient,
  ownerId: string | null,
  currentOwnerId: string | null,
) {
  if (!ownerId || ownerId === currentOwnerId) return;
  const owner = await tx.user.findFirst({
    where: { id: ownerId, active: true, role: { in: managerRoles } },
    select: { id: true },
  });
  requireRule(!!owner, "Choose an active owner or manager.");
}

function sameSnapshot(left: RenewalSnapshot, right: RenewalSnapshot) {
  return (
    left.expiration === right.expiration &&
    left.progress === right.progress &&
    left.ownerId === right.ownerId &&
    left.applicationSubmittedOn === right.applicationSubmittedOn
  );
}

async function recordChange(
  tx: Prisma.TransactionClient,
  actor: { id: string; name: string },
  source: { employeeId: string } | { stationAuthorizationId: string },
  previous: RenewalSnapshot,
  next: RenewalSnapshot,
) {
  if (sameSnapshot(previous, next)) return false;
  const ownerIds = [
    ...new Set([previous.ownerId, next.ownerId].filter((id): id is string => !!id)),
  ];
  const owners = ownerIds.length
    ? await tx.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } })
    : [];
  const ownerNames = new Map(owners.map((owner) => [owner.id, owner.name]));
  await tx.certificationRenewalHistory.create({
    data: {
      ...source,
      previousExpiration: previous.expiration,
      newExpiration: next.expiration,
      previousProgress: previous.progress,
      newProgress: next.progress,
      previousApplicationSubmittedOn: previous.applicationSubmittedOn,
      newApplicationSubmittedOn: next.applicationSubmittedOn,
      previousOwnerId: previous.ownerId,
      previousOwnerName: previous.ownerId ? (ownerNames.get(previous.ownerId) ?? null) : null,
      newOwnerId: next.ownerId,
      newOwnerName: next.ownerId ? (ownerNames.get(next.ownerId) ?? null) : null,
      actorId: actor.id,
      actorName: actor.name,
    },
  });
  return true;
}

/** Used by the existing employee profile editor so all confirmed date edits retain history. */
export async function recordEmployeeCertificationExpiryChange(
  tx: Prisma.TransactionClient,
  actor: { id: string; name: string },
  input: {
    employeeId: string;
    previousExpiration: string | null;
    newExpiration: string | null;
    previousProgress: CertificationRenewalProgress;
    newProgress: CertificationRenewalProgress;
    ownerId: string | null;
    previousApplicationSubmittedOn: string | null;
    newApplicationSubmittedOn: string | null;
  },
) {
  if (
    input.previousExpiration !== input.newExpiration ||
    input.previousProgress !== "NOT_STARTED" ||
    input.newProgress !== "NOT_STARTED" ||
    input.ownerId !== null
  )
    await requireEnabledBusinessFeature(tx, "inspectorCertification");
  return recordChange(
    tx,
    actor,
    { employeeId: input.employeeId },
    {
      expiration: input.previousExpiration,
      progress: input.previousProgress,
      ownerId: input.ownerId,
      applicationSubmittedOn: input.previousApplicationSubmittedOn,
    },
    {
      expiration: input.newExpiration,
      progress: input.newProgress,
      ownerId: input.ownerId,
      applicationSubmittedOn: input.newApplicationSubmittedOn,
    },
  );
}

export async function readCertificationRenewals(
  actorId: string,
  now = new Date(),
): Promise<CertificationRenewalsData> {
  return readAsActor(
    actorId,
    managerRoles,
    async (tx, actor) => {
      const today = businessDate(now);
      const stationHash = await activeStationHash();
      const featurePolicy = await businessFeaturePolicy(tx, now);
      const [policy, employees, stationAuthorization, managers, stationProgram] = await Promise.all(
        [
          tx.reminderPolicy.findFirst({
            where: { kind: "CERTIFICATION" },
            orderBy: { revision: "desc" },
            select: { advanceDays: true },
          }),
          featurePolicy.features.inspectorCertification
            ? tx.employee.findMany({
                where: { user: { active: true } },
                include: {
                  user: { select: { id: true, name: true, role: true } },
                  certificationRenewalOwner: {
                    select: { id: true, name: true, active: true, role: true },
                  },
                },
                orderBy: { user: { name: "asc" } },
              })
            : Promise.resolve([]),
          tx.stationAuthorization.findUnique({
            where: { stationHash },
            include: {
              renewalOwner: { select: { id: true, name: true, active: true, role: true } },
            },
          }),
          tx.user.findMany({
            where: { active: true, role: { in: managerRoles } },
            select: { id: true, name: true, active: true },
            orderBy: [{ role: "asc" }, { name: "asc" }],
          }),
          readStationEmissionsProgram(tx, stationHash),
        ],
      );
      const isGeorgia = stationProgram.isGeorgia;
      const employeeIds = employees.map((employee) => employee.id);
      const historyWhere = [
        ...(employeeIds.length ? [{ employeeId: { in: employeeIds } }] : []),
        ...(stationAuthorization ? [{ stationAuthorizationId: stationAuthorization.id }] : []),
      ];
      const history = historyWhere.length
        ? await tx.certificationRenewalHistory.findMany({
            where: { OR: historyWhere },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: {
              id: true,
              employeeId: true,
              stationAuthorizationId: true,
              previousExpiration: true,
              newExpiration: true,
              previousProgress: true,
              newProgress: true,
              previousApplicationSubmittedOn: true,
              newApplicationSubmittedOn: true,
              previousOwnerName: true,
              newOwnerName: true,
              actorName: true,
              createdAt: true,
            },
          })
        : [];
      const managerOptions = new Map(
        managers.map((user) => [user.id, { id: user.id, name: user.name, active: true }]),
      );
      for (const owner of [
        ...employees.map((employee) => employee.certificationRenewalOwner),
        stationAuthorization?.renewalOwner ?? null,
      ]) {
        if (owner && !managerOptions.has(owner.id)) {
          managerOptions.set(owner.id, {
            id: owner.id,
            name: owner.name,
            active: owner.active && managerRoles.includes(owner.role),
          });
        }
      }
      const historyByEmployee = new Map<string, RenewalHistoryEntry[]>();
      const stationHistory: RenewalHistoryEntry[] = [];
      for (const event of history) {
        const { employeeId, stationAuthorizationId, ...entry } = event;
        const mapped = { ...entry, createdAt: entry.createdAt.toISOString() };
        if (employeeId) {
          const existing = historyByEmployee.get(employeeId) ?? [];
          existing.push(mapped);
          historyByEmployee.set(employeeId, existing);
        } else if (stationAuthorizationId) {
          stationHistory.push(mapped);
        }
      }
      const advanceDays = renewalWarningDays(isGeorgia, policy?.advanceDays ?? null);
      const items: CertificationRenewalItem[] = employees.map((employee) => {
        const expirationDate = employee.certificationExpires?.trim() || null;
        const applicationSubmittedOn = employee.renewalApplicationSubmittedOn;
        return {
          key: `employee-${employee.id}`,
          source: "INSPECTOR_CERTIFICATION",
          recordId: employee.id,
          employeeId: employee.id,
          title: employee.user.name,
          expirationDate,
          fileByDate: filingDeadline(expirationDate, isGeorgia),
          daysRemaining: daysUntil(expirationDate, today),
          dateStatus: renewalDateStatus(expirationDate, today, advanceDays, {
            isGeorgia,
            applicationSubmittedOn,
          }),
          progress: employee.certificationRenewalProgress,
          applicationSubmittedOn,
          isGeorgia,
          ownerId: employee.certificationRenewalOwnerId,
          ownerName: employee.certificationRenewalOwner?.name ?? null,
          editable: canManageRole(actor.role, employee.user.role),
          history: historyByEmployee.get(employee.id) ?? [],
        };
      });
      const stationExpiration = stationAuthorization?.expiresOn?.trim() || null;
      const stationSubmittedOn = stationAuthorization?.renewalApplicationSubmittedOn ?? null;
      items.push({
        key: "station-authorization",
        source: "STATION_AUTHORIZATION",
        recordId: stationAuthorization?.id ?? null,
        employeeId: null,
        title: "Configured station authorization",
        expirationDate: stationExpiration,
        fileByDate: filingDeadline(stationExpiration, isGeorgia),
        daysRemaining: daysUntil(stationExpiration, today),
        dateStatus: renewalDateStatus(stationExpiration, today, advanceDays, {
          isGeorgia,
          applicationSubmittedOn: stationSubmittedOn,
        }),
        progress: stationAuthorization?.renewalProgress ?? "NOT_STARTED",
        applicationSubmittedOn: stationSubmittedOn,
        isGeorgia,
        ownerId: stationAuthorization?.renewalOwnerId ?? null,
        ownerName: stationAuthorization?.renewalOwner?.name ?? null,
        editable: true,
        history: stationHistory,
      });
      return {
        today,
        advanceDays,
        isGeorgia,
        emissionsProgram: stationProgram.emissionsProgram,
        verifiedByGcaf: stationProgram.verifiedByGcaf,
        inspectorCertificationEnabled: featurePolicy.features.inspectorCertification,
        items: sortRenewals(items),
        managers: [...managerOptions.values()],
      };
    },
    60000,
  );
}

export async function updateCertificationRenewal(actorId: string, input: unknown) {
  const data = progressInput.parse(input);
  const ownerId = data.ownerId || null;
  return automation(actorId, managerRoles, async (tx, actor) => {
    const actorName = await tx.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { name: true },
    });
    const historyActor = { id: actor.id, name: actorName.name };
    const nextProgress = data.progress;
    if (data.source === "INSPECTOR_CERTIFICATION") {
      await requireEnabledBusinessFeature(tx, "inspectorCertification");
      const employee = await tx.employee.findUnique({
        where: { id: data.employeeId! },
        include: { user: { select: { active: true, role: true } } },
      });
      requireRule(!!employee?.user.active, "This staff record is inactive.");
      requireRule(
        canManageRole(actor.role, employee.user.role),
        "Only the owner may manage privileged accounts.",
      );
      await validateNewOwner(tx, ownerId, employee.certificationRenewalOwnerId);
      const previous = {
        expiration: employee.certificationExpires,
        progress: employee.certificationRenewalProgress,
        ownerId: employee.certificationRenewalOwnerId,
        applicationSubmittedOn: employee.renewalApplicationSubmittedOn,
      };
      const next = {
        ...previous,
        progress: nextProgress,
        ownerId,
        applicationSubmittedOn: previous.applicationSubmittedOn,
      };
      requireRule(
        !previous.applicationSubmittedOn || nextProgress === "IN_PROGRESS",
        "A submitted application remains in progress until a renewed expiration is confirmed.",
      );
      if (!sameSnapshot(previous, next)) {
        await tx.employee.update({
          where: { id: employee.id },
          data: {
            certificationRenewalProgress: nextProgress,
            certificationRenewalOwnerId: ownerId,
            renewalApplicationSubmittedOn: next.applicationSubmittedOn,
          },
        });
        await recordChange(tx, historyActor, { employeeId: employee.id }, previous, next);
        await audit(tx, actor.id, "CERTIFICATION_RENEWAL_UPDATED", employee.id, {
          progress: nextProgress,
          ownerId,
        });
      }
    } else {
      const stationHash = await activeStationHash();
      const current = await tx.stationAuthorization.findUnique({ where: { stationHash } });
      await validateNewOwner(tx, ownerId, current?.renewalOwnerId ?? null);
      const previous: RenewalSnapshot = {
        expiration: current?.expiresOn ?? null,
        progress: current?.renewalProgress ?? "NOT_STARTED",
        ownerId: current?.renewalOwnerId ?? null,
        applicationSubmittedOn: current?.renewalApplicationSubmittedOn ?? null,
      };
      const next = {
        ...previous,
        progress: nextProgress,
        ownerId,
        applicationSubmittedOn: previous.applicationSubmittedOn,
      };
      requireRule(
        !previous.applicationSubmittedOn || nextProgress === "IN_PROGRESS",
        "A submitted application remains in progress until a renewed expiration is confirmed.",
      );
      if (!sameSnapshot(previous, next)) {
        const saved = current
          ? await tx.stationAuthorization.update({
              where: { id: current.id },
              data: {
                renewalProgress: nextProgress,
                renewalOwnerId: ownerId,
                renewalApplicationSubmittedOn: next.applicationSubmittedOn,
              },
            })
          : await tx.stationAuthorization.create({
              data: {
                stationHash,
                renewalProgress: nextProgress,
                renewalOwnerId: ownerId,
                renewalApplicationSubmittedOn: next.applicationSubmittedOn,
              },
            });
        await recordChange(tx, historyActor, { stationAuthorizationId: saved.id }, previous, next);
        await audit(tx, actor.id, "CERTIFICATION_RENEWAL_UPDATED", saved.id, {
          progress: nextProgress,
          ownerId,
        });
      }
    }
  });
}

export async function recordRenewalApplicationSubmission(
  actorId: string,
  input: unknown,
  now = new Date(),
) {
  const data = applicationSubmissionInput.parse(input);
  const today = businessDate(now);
  requireRule(data.submittedOn <= today, "Submission dates cannot be in the future.");
  return automation(actorId, ["OWNER"], async (tx, actor) => {
    const stationHash = await activeStationHash();
    const stationProgram = await readStationEmissionsProgram(tx, stationHash);
    requireRule(
      stationProgram.isGeorgia,
      "Confirm the Georgia emissions program or connect this station to GCAF before recording a filing.",
    );
    const actorName = await tx.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { name: true },
    });
    const historyActor = { id: actor.id, name: actorName.name };

    if (data.source === "INSPECTOR_CERTIFICATION") {
      await requireEnabledBusinessFeature(tx, "inspectorCertification");
      const employee = await tx.employee.findUnique({
        where: { id: data.employeeId! },
        include: { user: { select: { active: true, role: true } } },
      });
      requireRule(!!employee?.user.active, "This staff record is inactive.");
      requireRule(
        canManageRole(actor.role, employee.user.role),
        "Only the owner may manage privileged accounts.",
      );
      const previous: RenewalSnapshot = {
        expiration: employee.certificationExpires,
        progress: employee.certificationRenewalProgress,
        ownerId: employee.certificationRenewalOwnerId,
        applicationSubmittedOn: employee.renewalApplicationSubmittedOn,
      };
      const next: RenewalSnapshot = {
        ...previous,
        progress: "IN_PROGRESS",
        applicationSubmittedOn: data.submittedOn,
      };
      if (!sameSnapshot(previous, next)) {
        await tx.employee.update({
          where: { id: employee.id },
          data: {
            certificationRenewalProgress: "IN_PROGRESS",
            renewalApplicationSubmittedOn: data.submittedOn,
          },
        });
        await recordChange(tx, historyActor, { employeeId: employee.id }, previous, next);
        await audit(tx, actor.id, "CERTIFICATION_APPLICATION_SUBMITTED", employee.id, {
          submittedOn: data.submittedOn,
          expirationDate: employee.certificationExpires,
        });
      }
    } else {
      const current = await tx.stationAuthorization.findUnique({ where: { stationHash } });
      const previous: RenewalSnapshot = {
        expiration: current?.expiresOn ?? null,
        progress: current?.renewalProgress ?? "NOT_STARTED",
        ownerId: current?.renewalOwnerId ?? null,
        applicationSubmittedOn: current?.renewalApplicationSubmittedOn ?? null,
      };
      const next: RenewalSnapshot = {
        ...previous,
        progress: "IN_PROGRESS",
        applicationSubmittedOn: data.submittedOn,
      };
      if (!sameSnapshot(previous, next)) {
        const saved = current
          ? await tx.stationAuthorization.update({
              where: { id: current.id },
              data: {
                renewalProgress: "IN_PROGRESS",
                renewalApplicationSubmittedOn: data.submittedOn,
              },
            })
          : await tx.stationAuthorization.create({
              data: {
                stationHash,
                renewalProgress: "IN_PROGRESS",
                renewalApplicationSubmittedOn: data.submittedOn,
              },
            });
        await recordChange(tx, historyActor, { stationAuthorizationId: saved.id }, previous, next);
        await audit(tx, actor.id, "CERTIFICATION_APPLICATION_SUBMITTED", saved.id, {
          submittedOn: data.submittedOn,
          expirationDate: saved.expiresOn,
        });
      }
    }
    await reconcileReminders(tx, now, ["CERTIFICATION"]);
  });
}

export async function confirmCertificationRenewal(
  actorId: string,
  input: unknown,
  now = new Date(),
) {
  const data = confirmedDateInput.parse(input);
  const today = businessDate(now);
  return automation(actorId, managerRoles, async (tx, actor) => {
    const actorName = await tx.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { name: true },
    });
    const historyActor = { id: actor.id, name: actorName.name };
    if (data.source === "INSPECTOR_CERTIFICATION") {
      await requireEnabledBusinessFeature(tx, "inspectorCertification");
      const employee = await tx.employee.findUnique({
        where: { id: data.employeeId! },
        include: { user: { select: { active: true, role: true } } },
      });
      requireRule(!!employee?.user.active, "This staff record is inactive.");
      requireRule(
        canManageRole(actor.role, employee.user.role),
        "Only the owner may manage privileged accounts.",
      );
      requireRule(
        !employee.certificationExpires || data.expirationDate > employee.certificationExpires,
        "Please enter a date later than the current expiration date.",
      );
      requireRule(
        !employee.certificationExpires || data.expirationDate >= today,
        "Please enter a new expiration date that is today or later.",
      );
      const previous = {
        expiration: employee.certificationExpires,
        progress: employee.certificationRenewalProgress,
        ownerId: employee.certificationRenewalOwnerId,
        applicationSubmittedOn: employee.renewalApplicationSubmittedOn,
      };
      const next = {
        expiration: data.expirationDate,
        progress: "NOT_STARTED" as const,
        ownerId: employee.certificationRenewalOwnerId,
        applicationSubmittedOn: null,
      };
      await tx.employee.update({
        where: { id: employee.id },
        data: {
          certificationExpires: data.expirationDate,
          certificationRenewalProgress: next.progress,
          renewalApplicationSubmittedOn: null,
        },
      });
      await recordChange(tx, historyActor, { employeeId: employee.id }, previous, next);
      await audit(tx, actor.id, "CERTIFICATION_RENEWAL_CONFIRMED", employee.id, {
        previousExpiration: employee.certificationExpires,
        newExpiration: data.expirationDate,
        previousApplicationSubmittedOn: employee.renewalApplicationSubmittedOn,
      });
    } else {
      const stationHash = await activeStationHash();
      const current = await tx.stationAuthorization.findUnique({ where: { stationHash } });
      requireRule(
        !current?.expiresOn || data.expirationDate > current.expiresOn,
        "Please enter a date later than the current expiration date.",
      );
      requireRule(
        !current?.expiresOn || data.expirationDate >= today,
        "Please enter a new expiration date that is today or later.",
      );
      const previous: RenewalSnapshot = {
        expiration: current?.expiresOn ?? null,
        progress: current?.renewalProgress ?? "NOT_STARTED",
        ownerId: current?.renewalOwnerId ?? null,
        applicationSubmittedOn: current?.renewalApplicationSubmittedOn ?? null,
      };
      const next: RenewalSnapshot = {
        expiration: data.expirationDate,
        progress: "NOT_STARTED",
        ownerId: current?.renewalOwnerId ?? null,
        applicationSubmittedOn: null,
      };
      const saved = current
        ? await tx.stationAuthorization.update({
            where: { id: current.id },
            data: {
              expiresOn: data.expirationDate,
              renewalProgress: "NOT_STARTED",
              renewalApplicationSubmittedOn: null,
            },
          })
        : await tx.stationAuthorization.create({
            data: {
              stationHash,
              expiresOn: data.expirationDate,
              renewalProgress: "NOT_STARTED",
              renewalApplicationSubmittedOn: null,
            },
          });
      await recordChange(tx, historyActor, { stationAuthorizationId: saved.id }, previous, next);
      await audit(tx, actor.id, "CERTIFICATION_RENEWAL_CONFIRMED", saved.id, {
        previousExpiration: current?.expiresOn ?? null,
        newExpiration: data.expirationDate,
        previousApplicationSubmittedOn: current?.renewalApplicationSubmittedOn ?? null,
      });
    }
    await reconcileReminders(tx, now, ["CERTIFICATION"]);
  });
}
