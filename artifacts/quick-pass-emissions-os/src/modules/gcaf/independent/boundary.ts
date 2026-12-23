// Every model in this register is broker-only. Do not add it to generic CRUD.
export const retrievalModels = [
  "GcafManualApproval",
  "GcafSchedule",
  "GcafWork",
  "GcafReport",
  "GcafVisit",
  "GcafWorkEvent",
];
export const connectionModels = [
  ...retrievalModels,
  "GcafProviderPermit",
  "GcafStationAuthority",
  "GcafConnection",
  "GcafCredentialVersion",
  "GcafStationGrant",
  "GcafConnectionEvent",
];

export function syntheticDatabase(url: string | undefined) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      ["postgresql:", "postgres:"].includes(parsed.protocol) &&
      parsed.hostname === "127.0.0.1" &&
      !!parsed.port &&
      !parsed.search &&
      !parsed.hash &&
      /^\/[a-zA-Z0-9_]+_test$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function syntheticEnabled() {
  return (
    (process.env.NODE_ENV === "test" ||
      process.env.NODE_ENV === "development") &&
    process.env.GCAF_SYNTHETIC_ONLY === "1" &&
    !process.env.REPLIT_DEPLOYMENT &&
    !process.env.EXPECTED_DATABASE_ID &&
    syntheticDatabase(process.env.DATABASE_URL) &&
    process.env.DATABASE_URL === process.env.TEST_DATABASE_URL &&
    /^[a-f0-9]{64}$/.test(process.env.GCAF_FIXTURE_KEY ?? "") &&
    process.env.GCAF_FIXTURE_KEY !== process.env.BETTER_AUTH_SECRET
  );
}
