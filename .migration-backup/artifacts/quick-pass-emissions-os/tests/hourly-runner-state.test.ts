import { describe, expect, it } from "vitest";
import {
  hourlyRunnerState,
  type HourlyRunnerSnapshot,
} from "@/modules/automation/hourly-runner-state";

const at = (time: string) => new Date(`2026-12-10T${time}Z`).getTime();
const verified: HourlyRunnerSnapshot = {
  asOf: at("22:36:00"),
  enabled: true,
  version: 1,
  timeZone: "America/New_York",
  attempt: { status: "SUCCESS", startedAt: at("22:00:00"), completedAt: at("22:00:04") },
  lastSuccess: { slot: at("22:00:00"), completedAt: at("22:00:04") },
  leaseUntil: null,
  resumeAt: null,
};

describe("hourly runner status", () => {
  it("shows paused and unverified without a countdown", () => {
    expect(hourlyRunnerState({ ...verified, enabled: false })).toEqual({ kind: "paused" });
    expect(hourlyRunnerState({ ...verified, attempt: null, lastSuccess: null })).toEqual({
      kind: "unverified",
    });
  });

  it("counts down from verified evidence and freezes the missed target", () => {
    expect(hourlyRunnerState(verified)).toEqual({
      kind: "scheduled",
      expected: at("23:00:00"),
      minutes: 24,
    });
    expect(hourlyRunnerState(verified, at("23:00:00"))).toEqual({
      kind: "waiting",
      expected: at("23:00:00"),
    });
    expect(hourlyRunnerState(verified, at("23:45:00"))).toEqual({
      kind: "waiting",
      expected: at("23:00:00"),
    });
    expect(hourlyRunnerState({ ...verified, resumeAt: at("23:00:00") })).toMatchObject({
      kind: "scheduled",
    });
  });

  it("requires a live lease for checking and preserves the last verified time on failure", () => {
    const running: HourlyRunnerSnapshot = {
      ...verified,
      asOf: at("23:02:00"),
      attempt: { status: "RUNNING", startedAt: at("23:02:00"), completedAt: null },
      leaseUntil: at("23:12:00"),
    };
    expect(hourlyRunnerState(running)).toEqual({ kind: "checking", expiresAt: at("23:12:00") });
    expect(hourlyRunnerState(running, at("23:12:00"))).toEqual({
      kind: "failed",
      at: at("23:02:00"),
    });
    expect(
      hourlyRunnerState({
        ...running,
        attempt: { status: "FAILED", startedAt: at("23:02:00"), completedAt: at("23:04:00") },
      }),
    ).toEqual({ kind: "failed", at: at("23:04:00") });
    expect(running.lastSuccess).toEqual(verified.lastSuccess);
  });
});
