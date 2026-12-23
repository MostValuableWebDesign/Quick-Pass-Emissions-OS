export function isolatedDatabaseEnvironment(env, url) {
  if (
    env.REPLIT_DEPLOYMENT ||
    env.NODE_ENV === "production" ||
    !new URL(url).pathname.endsWith("_test") ||
    url === env.DATABASE_URL
  )
    throw new Error("Verification must use a separate isolated test database.");
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(([key]) =>
        /^(PATH|HOME|LANG|USER|TMPDIR|SHELL|NODE_ENV|PORT|CI|REPLIT_DEV_DOMAIN|PG_TOOLS_BIN|ESBUILD_BINARY_PATH|PLAYWRIGHT_BROWSERS_PATH|E2E_[A-Z0-9_]+)$/.test(
          key,
        ),
      ),
    ),
    E2E_PORTAL_LIVE: "",
    GA_STATION_ID: "",
    GA_DASHBOARD_USERNAME: "",
    GA_DASHBOARD_PASSWORD: "",
    PRIVATE_OBJECT_DIR: "",
    STRIPE_CONNECTION_ID: "",
    STRIPE_SECRET_KEY: "",
    OPENAI_API_KEY: "",
    CRON_SECRET: "",
    DOTENV_CONFIG_PATH: "/dev/null",
    DATABASE_URL: url,
    TEST_DATABASE_URL: url,
    EXPECTED_DATABASE_ID: "",
    DATA_BACKUP_DIR: "",
    RESTORE_DATABASE_URL: "",
    GOOGLE_BUSINESS_CLIENT_ID: "",
    GOOGLE_BUSINESS_CLIENT_SECRET: "",
    GOOGLE_BUSINESS_ENCRYPTION_KEY: "",
    SEAM_API_KEY: "",
    SEAM_CONNECTED_ACCOUNT_ID: "",
    DOOR_CODE_HMAC_KEY: "",
    RESEND_API_KEY: "",
    COLLECTIONS_RESEND_API_KEY: "",
    COLLECTIONS_FROM_EMAIL: "",
    COLLECTIONS_APP_URL: "",
    OWNER_SUMMARY_FROM_EMAIL: "",
    OWNER_SUMMARY_APP_URL: "",
  };
}

export function assertOwnedDatabase(env) {
  const name = env.E2E_OWNED_DATABASE;
  if (
    !/^quick_pass_verify_[a-f0-9]{32}_test$/.test(name ?? "") ||
    !env.DATABASE_URL ||
    env.DATABASE_URL !== env.TEST_DATABASE_URL ||
    new URL(env.DATABASE_URL).pathname !== `/${name}` ||
    env.NODE_ENV === "production" ||
    (!env.REPLIT_DEV_DOMAIN && env.E2E_DIRECT !== "1")
  ) {
    throw new Error(
      "Browser verification requires the runner-owned isolated database.",
    );
  }
}

export function assertCompleteReport(report, expected) {
  const stats = report?.stats;
  // Never count empty, skipped, flaky/retried, or interrupted coverage as passing.
  if (
    !Number.isInteger(expected) ||
    expected < 1 ||
    !stats ||
    stats.expected !== expected ||
    stats.unexpected !== 0 ||
    stats.skipped !== 0 ||
    stats.flaky !== 0 ||
    report.errors?.length
  ) {
    throw new Error(
      "Browser coverage incomplete: every expected regression check must pass without skips.",
    );
  }
}
