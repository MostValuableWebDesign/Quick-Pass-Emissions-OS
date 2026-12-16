---
name: Verification tooling
description: Temporary-tool risks, silent diagnostics and security-patch release-age holds.
---

Prisma migration discovery includes empty directories left after deleting or renaming an uncommitted migration.

**Why:** A safe isolated upgrade stopped before tests with only the wrapper's generic migration error; the stale empty directory still counted as a broken migration.

**How to apply:** When renaming a new migration, remove its empty former directory as well as its file. Keep redacted subprocess diagnostics in isolated runners so setup failures are distinguishable from test failures.

Do not run Prisma client generation while database tests or another app process are importing it.

**Why:** Concurrent generation and isolated tests caused a transient “PrismaClient is not a constructor” before any test assertion; the same tests passed once generation finished.

**How to apply:** Finish generation before starting parallel checks. Use the already-generated client for a simultaneous Next build and test run.

A one-off Python package installation for PDF review can scaffold an unrelated root app and add system packages in this TypeScript workspace.

**Why:** The verification package installer generated root project scaffolding and system dependencies even though the app's PDF generator runs entirely in Node.

**How to apply:** Inspect package and configuration changes after installing temporary verification tools. Remove only newly generated, unused scaffolding and verification dependencies after review; preserve all existing app dependencies and files.

Inline `tsx -e` diagnostics may exit successfully without executing in this workspace; file-based `tsx` scripts execute correctly.

**Why:** Even a minimal console-output expression produced no output with the inline runner, while the same runtime executed script files normally.

**How to apply:** Use a temporary script file for operational diagnostics and require an explicit completion result rather than treating exit code zero alone as evidence that the diagnostic ran. Remove temporary diagnostics afterward.

A recommended Next.js security patch can still be held by pnpm's minimum release age. `ERR_PNPM_NO_MATURE_MATCHING_VERSION` is an age-policy rejection, not evidence that the patch failed the package firewall's vulnerability checks.

**Why:** The startup security-upgrade assistant recommended a newly published patch before the workspace's one-day release-age window had elapsed.

**How to apply:** Preserve the general age rule. If the owner approves an urgent temporary exception, scope it to exact package versions and remove it after installation. pnpm rejects combining a wildcard package name with a version-scoped exclusion; list each matching package explicitly.

Standalone Node success does not verify a server-side OCR/PDF flow bundled by Next.js.

**Why:** Local extraction passed while the web action failed because Webpack could not analyze a dynamically constructed module loader for its OCR assets.

**How to apply:** Keep language-data/worker dependencies statically resolvable and verify at least one scanned document through the actual server action. Keep diagnostics limited to fixed processing stages and error classifications, never source text or document identifiers.

A browser-test hydration diff containing `bb-custom-select-container` / `bb-customSelect` can come from the testing browser's select enhancement, not the application.

**Why:** A test browser replaced a native select before hydration; the resulting recoverable overlay appeared even though the saved-data workflow remained usable.

**How to apply:** Check whether the wrapper exists in application source and inspect the actual diff before changing rendering logic. Do not hide general hydration errors or rewrite working controls merely to accommodate test-browser injection.

Server-rendered form controls can appear usable before their client event handlers and saved tab inputs have loaded.

**Why:** Fast billing navigation allowed a checkbox and pagination click before hydration; React then restored the initial state, silently losing those interactions.

**How to apply:** Keep client-only editing controls inert until browser input restoration finishes. If a settings page must load saved values rather than restored unsaved browser drafts, reset to server defaults once on mount before enabling editing, never on every rerender. Browser checks should wait for that readiness before conditional checks, and target the full accessible account name rather than a similarly named profile-menu control.

Raw DOM locators can match both visible content and hidden copies of streamed Next.js markup.

**Why:** A Reminder Policies check found two copies of every native disclosure during streaming,
while accessible region queries only saw the visible page. Strict unscoped locators failed before
any interaction, even though the actual visible rows were correctly collapsed.

**How to apply:** Scope interaction checks to accessible regions or visible rows; inspect visibility
and counts before changing application behavior in response to a strict-locator failure.

Client form wrappers must not assume a Server Component child is an already-resolved React element.

**Why:** Cloning a server-delivered field child caused intermittent “Element type is invalid”
page failures even when database reads and static-render tests passed. Streamed children can be
opaque or deferred across the server/client boundary.

**How to apply:** Let the client field render its own native input/select from serializable props;
render option children normally without inspecting or cloning them. Check deferred children and
repeated real Next page loads, not only static React rendering.

Scope browser action-feedback selectors to the application's main region rather than the
first global `[role=status]`.

**Why:** Next development tooling can insert its own status element before the application's
feedback. A global first-status locator repeatedly missed a successful invitation activation,
then retried an already-consumed token and reported a misleading invalid-invitation failure.

**How to apply:** Wait for the page's own action status and hydration readiness. Do not infer
an authentication or persistence failure from a development-tool status element.
