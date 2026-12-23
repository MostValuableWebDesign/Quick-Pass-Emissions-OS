import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { runInScope, TenantScopeError } from "@/lib/tenancy/context";
import { currentScope, businessScope } from "@/lib/tenancy/scope";
import { BusinessError, requireRule } from "@/modules/phase2";
import {
  isSetupStep,
  nextStep,
  normalizeAreas,
  resumeStep,
  stepAvailable,
  type SetupStep,
  type SetupStepOptions,
} from "./catalog";

export type SetupAnswers = Record<string, unknown>;

/** The signed-in owner's business while its invite-only setup is still open. */
export async function openSetup(userId: string, role: string) {
  requireRule(role === "OWNER", "Only the business owner can complete setup.");
  const business = await db.business.findFirst();
  requireRule(business, "Your business workspace no longer exists.");
  requireRule(business.setupRequired, "This business does not use guided setup.");
  requireRule(!business.setupCompletedAt, "This business has already completed setup.");
  const setup =
    (await db.businessSetup.findFirst()) ??
    (await db.businessSetup.create({ data: {} }).catch(async (error) => {
      // Two tabs opening setup at once: keep the row the other request created.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const row = await db.businessSetup.findFirst();
        if (row) return row;
      }
      throw error;
    }));
  const georgiaStationCount = await db.station.count({
    where: { active: true, emissionsProgram: "GEORGIA" },
  });
  return {
    business,
    setup,
    answers: (setup.answers ?? {}) as SetupAnswers,
    userId,
    stepOptions: { georgiaStation: georgiaStationCount > 0 } satisfies SetupStepOptions,
  };
}
export type OpenSetup = Awaited<ReturnType<typeof openSetup>>;

/** Whether this member should be sent to setup instead of the workspace. */
export async function setupPending(role: string) {
  if (role !== "OWNER") return false;
  const business = await db.business.findFirst({
    select: { setupRequired: true, setupCompletedAt: true },
  });
  return !!business?.setupRequired && !business.setupCompletedAt;
}

export function requireStep(
  step: string,
  setup: OpenSetup["setup"],
  options: SetupStepOptions = {},
): SetupStep {
  if (!isSetupStep(step)) throw new BusinessError("That setup step does not exist.");
  if (!stepAvailable(step, setup.completed, setup.areas, options))
    throw new BusinessError("Please finish the earlier setup steps first.");
  return step;
}

export function currentResumeStep(setup: OpenSetup["setup"], options: SetupStepOptions = {}) {
  // The saved position wins when still valid (it can point back to an edited step).
  const saved = setup.step;
  if (isSetupStep(saved) && stepAvailable(saved, setup.completed, setup.areas, options))
    return saved;
  return resumeStep(setup.completed, setup.areas, options);
}

/**
 * Mark a step saved and move to the next one. Answers are merged so an edit of one step
 * never drops another step's answers; `version` guards against two tabs saving at once.
 */
export async function completeStep(
  open: OpenSetup,
  step: SetupStep,
  patch: SetupAnswers,
  options: {
    areas?: string[];
    stepOptions?: SetupStepOptions;
    incompleteSteps?: SetupStep[];
  } = {},
) {
  const areas = options.areas ? normalizeAreas(options.areas) : open.setup.areas;
  const stepOptions = options.stepOptions ?? open.stepOptions;
  const completed = [
    ...new Set([
      ...open.setup.completed.filter(
        (completedStep) => !options.incompleteSteps?.includes(completedStep as SetupStep),
      ),
      step,
    ]),
  ];
  const next = nextStep(step, areas, stepOptions);
  const saved = await db.businessSetup.updateMany({
    where: { id: open.setup.id, version: open.setup.version },
    data: {
      answers: { ...open.answers, ...patch } as Prisma.InputJsonValue,
      completed,
      areas,
      step: next,
      version: { increment: 1 },
    },
  });
  if (saved.count !== 1)
    throw new BusinessError("Please reload: setup was changed in another window.");
  await db.auditLog.create({
    data: {
      actorId: open.userId,
      action: "BUSINESS_SETUP_STEP_SAVED",
      entityId: open.setup.id,
      details: { step, next },
    },
  });
  return next;
}

/** State station numbers are hashed exactly like the configured station portal ID. */
export function stationNumberHash(number: string) {
  return createHash("sha256").update(number).digest("hex");
}
/** Private placeholder for a station without a state number yet (never a real station ID). */
export function placeholderStationHash() {
  return (
    "provisional:" +
    createHash("sha256")
      .update(`unregistered:${randomBytes(16).toString("hex")}`)
      .digest("hex")
  );
}

/** Run work with one station of the owner's business active (station-level records). */
export async function inStation<T>(stationId: string, work: () => Promise<T>) {
  const scope = await currentScope();
  const target = await businessScope(scope.businessId, "job", { stationId });
  // Never promote a manager or token to a job with unrestricted business access.
  if (
    !scope.owner &&
    (!target.activeStationHash || !scope.stationHashes.includes(target.activeStationHash))
  )
    throw new TenantScopeError("Station access denied.");
  return runInScope(
    {
      ...scope,
      ...(scope.owner
        ? {
            stationHashes: target.stationHashes,
            businessStationHashes: target.businessStationHashes,
          }
        : {}),
      activeStationHash: target.activeStationHash,
      activeStationId: target.activeStationId,
    },
    work,
  );
}
