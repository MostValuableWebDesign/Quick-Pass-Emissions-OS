# Georgia Weekly Brief

Open **Emissions → Georgia Weekly Brief** in Quick Pass Emissions OS. The reader shows
the latest published issue and the weekly archive. Published issues are shared through
the existing Emissions access rules. Reading requires only an app sign-in.

## Weekly publication

The existing job runner checks the brief once per invocation, outside the workspace
loop. An issue becomes due at **8 a.m. Eastern each Monday**. The first scheduler tick at
or after that time runs the check. An incomplete check retries on the next tick. Each
week has one shared issue and an expiring database lease protects concurrent runs.

The first automatic issue checks dated material from the previous Monday through the
day the check runs. Later issues cover the period since the last successful collection.
The boundary date is rechecked so a notice posted later that day can appear in the
following issue. The runner also compares substantive text in monitored notices and
reference documents. Similar notices and recurring announcements are deduplicated.
The app publishes verified items directly, or **No significant changes identified this
week** when all required checks complete without a qualifying change.

If a required check is incomplete, the reader shows the current check's status and
keeps the latest published issue available. In **Weekly Brief status**, an allowlisted
active Owner or Admin can see the last attempt, last publication, and failed sources,
and retry the current check. Set `GEORGIA_BRIEF_OPERATOR_USER_IDS` to a comma-separated
list of the operator accounts' immutable user IDs. The scheduled job publishes
independently of that allowlist.

## Sources

The default profiles check:

- [GCAF Station Notices](https://cleanairforce.com/stations/owners-managers/station-notices)
  and [Forms and Program Info](https://cleanairforce.com/common/forms-and-programs).
- [Georgia EPD Inspection and Maintenance](https://epd.georgia.gov/air-protection-branch/air-branch-programs/mobile-and-area-sources-program/inspection-and),
  [Proposed Rules](https://epd.georgia.gov/public-announcements-0/proposed-rules),
  and the [Georgia EPD I/M rule archive](https://epd.georgia.gov/subject-391-3-20).
- [Georgia DOR kiosk FAQ](https://dor.georgia.gov/mvd-self-service-tag-kiosk-faq)
  and its [press release archive](https://dor.georgia.gov/press-releases).

The collector reads relevant official HTML and text-based PDFs. Summaries use excerpts
from the verified notice. The reader displays publication dates, event dates, deadlines,
and effective dates separately. It displays **Effective date not announced** when the
source supplies no confirmed effective date. Kiosk-only updates are labeled.

An incomplete download, unreadable required document, or unverifiable notice leaves the
check incomplete. Scanned PDFs require an equivalent text source. The EPD subject archive
covers the I/M rules when unattended access to the Secretary of State site is blocked.
The initial check uses dated announcements and establishes a baseline for undated
reference material.

To customize the official sources, set `GEORGIA_BRIEF_SOURCES` to a JSON array of up
to twelve required sources. Start with the profiles in
`src/modules/georgia-brief/sources.ts`, keeping their official coverage. Each entry needs
a unique `id`, a `name`, an approved HTTPS `url`, and an `expectedHeading`. The optional
`kind` describes the source structure and defaults to `NOTICES`. An optional `fallback`
accepts the equivalent official `url` and `expectedHeading`. Configuration errors
surface in diagnostics.

## Replit scheduler

The deployed app serves published issues. The independent job runner collects the shared
issue and checks workspace delivery schedules. The platform operator manages collection in
**Weekly Brief status**. Workspace owners manage their own delivery target in **Schedules**.

See [Job schedules](JOB_SCHEDULES.md#trigger-options-and-costs) for the shared worker and
one-shot trigger options. Confirm that the external trigger covers the collection and
delivery targets. Keep the preview and production databases separate.

## Preview verification

Run `E2E_GEORGIA_BRIEF_ONLY=1 pnpm run test:e2e` in the app workspace using the
disposable database harness. On a local loopback preview also set `E2E_DIRECT=1` with
the harness's local database setup. The browser run starts the existing jobs endpoint
with an injected clock and synthetic official responses, then checks publication, the
archive, incomplete status, and retry recovery in the app.
