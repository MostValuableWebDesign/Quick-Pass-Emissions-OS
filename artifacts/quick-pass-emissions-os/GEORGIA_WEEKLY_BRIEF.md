# Georgia Weekly Brief

Open **Emissions → Georgia Weekly Brief**. Active Owners and Managers can read published
issues when at least one active station they can access has the existing Georgia emissions
program selected. A connection to the Georgia dashboard and the business-wide grant are
unnecessary. Published issues are shared across eligible workspaces.

## Schedule and sources

The existing authenticated `POST /api/jobs` and `pnpm run jobs` each check the shared
brief once, outside the business loop. The edition becomes due at **8:00 AM America/New_York
on Monday**, or on the first later tick in that edition week. Existing scheduler cadence
determines the actual start time. If the scheduler has been off for weeks, the next draft
covers the missed dates since the last published coverage, through the preceding Sunday.
The first issue covers the previous Monday through Sunday. One database key per edition
week and a one-minute source-check lease prevent duplicate drafts and concurrent checks.
A failed public check is retained for review. Use **Recheck sources** to retry it.

The default list checks [GCAF Station Notices](https://cleanairforce.com/stations/owners-managers/station-notices),
[GCAF Forms and Program Info](https://cleanairforce.com/common/forms-and-programs),
[Georgia EPD Inspection and Maintenance](https://epd.georgia.gov/air-protection-branch/air-branch-programs/mobile-and-area-sources-program/inspection-and),
[Georgia EPD Proposed Rules](https://epd.georgia.gov/public-announcements-0/proposed-rules),
[Georgia's published I/M rules](https://rules.sos.ga.gov/gac/391-3-20), and the
[Georgia DOR kiosk FAQ](https://dor.georgia.gov/mvd-self-service-tag-kiosk-faq).

Automatic checks compare a page fingerprint with the last published review. The GCAF
Station Notices check also brings explicitly dated links within the coverage into the editor.
A changed fingerprint is a review prompt. Operators read notices and linked documents for the entire
coverage period, including documents revised at an unchanged link. The job does not
generate summaries, set effective dates, or publish. An operator can manually review PDFs,
county announcements and other official sources. The Secretary of State rules start in manual
mode because the site refused unattended requests during verification.

For a different source list, set `GEORGIA_BRIEF_SOURCES` to a JSON array of up to ten
entries with unique IDs and URLs. Start with the defaults in `sources.ts` and retain
coverage of the four official publishers. Use an expected heading on automatic checks.
Use manual mode for official sites that block automation or publish in unsupported formats.

```json
[
  {
    "id": "state-kiosk",
    "name": "Georgia DOR · Tag kiosks",
    "url": "https://dor.georgia.gov/mvd-self-service-tag-kiosk-faq",
    "mode": "MANUAL"
  }
]
```

## Editorial review

1. The platform operator configures `GEORGIA_BRIEF_OPERATOR_USER_IDS` in the app environment
   with comma-separated, immutable IDs of approved active app accounts. The list is empty
   by default. Readers cannot grant themselves editorial access through business settings.
2. Sign in with an approved account. Open **Emissions → Brief editorial desk** and select
   a draft. **Prepare current week** is available after the Monday cutoff when a tick was
   missed.
3. Open every official source, review dated notices and linked files, and record the review.
   For manual or failed checks, record how the official information was verified. A failure
   remains visible in the editor even after a manual verification.
4. Use **Add verified update** to enter the headline, what changed, affected audience, and
   direct official link. Add a practical action where applicable. Record source publication,
   effective date, and deadline separately and leave any unannounced date blank. Use the
   **Tag renewal kiosk only** topic for kiosk-only updates.
5. Select **Publish issue** and confirm. Every source must be reviewed. For an issue with
   zero updates, explicitly confirm the completed review found no significant changes.
   Published issues appear in the weekly archive and are read-only.

The feature stays in-app with no paid AI, email or push delivery. A configured, persistent
scheduler is required for unattended Monday preparation. A local preview does not provision
a hosted scheduler or publish to production.

## Preview verification

Run the existing disposable database harness with `E2E_GEORGIA_BRIEF_ONLY=1` and
`pnpm run test:e2e`. On a local loopback preview also set `E2E_DIRECT=1` and use the
harness's local database setup. The sample issues and accounts are created only in the
runner-owned database.
