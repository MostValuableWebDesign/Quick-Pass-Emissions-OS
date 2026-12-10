import { followingHour } from "./hourly-timing";

export type HourlyRunnerSnapshot = {
  asOf: number;
  enabled: boolean;
  version: number;
  timeZone: string;
  resumeAt: number | null;
  leaseUntil: number | null;
  attempt: { status: string; startedAt: number; completedAt: number | null } | null;
  lastSuccess: { slot: number; completedAt: number } | null;
};

export function hourlyRunnerState(snapshot: HourlyRunnerSnapshot, now = snapshot.asOf) {
  const { enabled, attempt, lastSuccess, resumeAt, leaseUntil } = snapshot;
  if (!enabled) return { kind: "paused" as const };
  if (attempt?.status === "RUNNING" && leaseUntil && leaseUntil > now)
    return { kind: "checking" as const, expiresAt: leaseUntil };
  if (attempt?.status === "FAILED" || attempt?.status === "RUNNING")
    return { kind: "failed" as const, at: attempt.completedAt ?? attempt.startedAt };
  if (!lastSuccess) return { kind: "unverified" as const };

  const expected = Math.max(followingHour(new Date(lastSuccess.slot)).getTime(), resumeAt ?? 0);
  return expected <= now
    ? { kind: "waiting" as const, expected }
    : { kind: "scheduled" as const, expected, minutes: Math.ceil((expected - now) / 60_000) };
}
