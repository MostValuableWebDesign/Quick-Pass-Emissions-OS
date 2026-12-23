import { z } from "zod";
import { operationsEnabled } from "../identity/boundary";

export function isApplicantHome(id?: string | null) {
  return (
    !!id &&
    /^trial-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      id,
    )
  );
}
export function setupEnabled() {
  return (
    operationsEnabled() &&
    process.env.QP_ONBOARDING === "isolated" &&
    !!process.env.QP_TEST_MAILBOX &&
    z.uuid().safeParse(process.env.QP_ENROLL_PIN).success
  );
}
export function duration(mode: "DEMO" | "TRIAL") {
  return z.coerce
    .number()
    .int()
    .min(1)
    .max(90)
    .parse(
      mode === "DEMO"
        ? (process.env.QP_DEMO_DAYS ?? 1)
        : (process.env.QP_TRIAL_DAYS ?? 14),
    );
}
