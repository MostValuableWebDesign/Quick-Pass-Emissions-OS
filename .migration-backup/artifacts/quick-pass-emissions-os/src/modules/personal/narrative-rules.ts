import { createHash } from "node:crypto";
import { z } from "zod";
import type { SummarySnapshot } from "./types";

const completedSchema = z.object({
  id: z.string(),
  title: z.string(),
  completedDate: z.string(),
  completionNote: z.string(),
  reopened: z.boolean(),
});

const unfinishedSchema = z.object({
  id: z.string(),
  title: z.string(),
  priority: z.string(),
  dueDate: z.string().nullable(),
  status: z.string(),
});

export const summaryNarrativeSnapshotSchema = z
  .object({
    text: z.string(),
    completed: z.array(completedSchema),
    unfinished: z.array(unfinishedSchema),
    reopened: z.array(z.object({ id: z.string(), title: z.string(), reopenedDate: z.string() })),
    narrative: z.string().optional(),
    narrativeSourceFingerprint: z.string().optional(),
    narrativeRevision: z.number().int().nonnegative().optional(),
    narrativeStale: z.boolean().optional(),
    narrativeSavedAt: z.string().optional(),
  })
  .passthrough();

export type PersonalNarrativeEvidence = {
  period: { startDate: string; endDate: string };
  completed: {
    title: string;
    completedDate: string;
    completionNote: string;
    reopened: boolean;
  }[];
  inProgress: { title: string; priority: string; dueDate: string | null }[];
  reopened: { title: string; reopenedDate: string }[];
};

export function buildPersonalNarrativeEvidence(
  snapshot: Pick<SummarySnapshot, "completed" | "unfinished" | "reopened">,
  startDate: string,
  endDate: string,
): PersonalNarrativeEvidence {
  const completed = snapshot.completed
    .map(({ title, completedDate, completionNote, reopened }) => ({
      title,
      completedDate,
      completionNote,
      reopened,
    }))
    .sort(
      (a, b) =>
        a.completedDate.localeCompare(b.completedDate) ||
        a.title.localeCompare(b.title) ||
        a.completionNote.localeCompare(b.completionNote),
    );
  const inProgress = snapshot.unfinished
    .filter((task) => task.status === "IN_PROGRESS")
    .map(({ title, priority, dueDate }) => ({ title, priority, dueDate }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.priority.localeCompare(b.priority));
  const reopened = snapshot.reopened
    .map(({ title, reopenedDate }) => ({ title, reopenedDate }))
    .sort((a, b) => a.reopenedDate.localeCompare(b.reopenedDate) || a.title.localeCompare(b.title));
  return { period: { startDate, endDate }, completed, inProgress, reopened };
}

export function personalNarrativeFingerprint(evidence: PersonalNarrativeEvidence) {
  return createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
}

export function preserveNarrativeOnSummaryRefresh(
  next: SummarySnapshot,
  previousValue: unknown,
  startDate: string,
  endDate: string,
): SummarySnapshot {
  const previous = summaryNarrativeSnapshotSchema.safeParse(previousValue);
  if (!previous.success || !previous.data.narrative) return next;

  const priorFingerprint = previous.data.narrativeSourceFingerprint ?? "";
  const nextFingerprint = personalNarrativeFingerprint(
    buildPersonalNarrativeEvidence(next, startDate, endDate),
  );
  return {
    ...next,
    narrative: previous.data.narrative,
    narrativeSourceFingerprint: priorFingerprint,
    narrativeRevision: previous.data.narrativeRevision ?? 0,
    narrativeStale: priorFingerprint !== nextFingerprint,
    ...(previous.data.narrativeSavedAt ? { narrativeSavedAt: previous.data.narrativeSavedAt } : {}),
  };
}

export function savePersonalNarrative(
  snapshotValue: unknown,
  input: {
    startDate: string;
    endDate: string;
    text: string;
    sourceFingerprint: string;
    expectedRevision: number;
    savedAt: string;
  },
): SummarySnapshot {
  const snapshot = summaryNarrativeSnapshotSchema.parse(snapshotValue) as SummarySnapshot;
  const evidence = buildPersonalNarrativeEvidence(snapshot, input.startDate, input.endDate);
  const fingerprint = personalNarrativeFingerprint(evidence);
  if (fingerprint !== input.sourceFingerprint)
    throw new Error(
      "This summary changed in another session. Draft a new narrative before saving.",
    );
  const revision = snapshot.narrativeRevision ?? 0;
  if (revision !== input.expectedRevision)
    throw new Error("This summary changed in another session. Reload it before saving.");
  return {
    ...snapshot,
    narrative: input.text.trim(),
    narrativeSourceFingerprint: fingerprint,
    narrativeRevision: revision + 1,
    narrativeStale: false,
    narrativeSavedAt: input.savedAt,
  };
}
