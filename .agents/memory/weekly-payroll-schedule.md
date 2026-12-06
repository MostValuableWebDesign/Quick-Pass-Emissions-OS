---
name: Weekly payroll report scheduling
description: Owner-reported status of the external Sunday report schedule and its review-only payroll boundary.
---

The owner previously reported that the external Sunday weekly payroll-report schedule was in place, then specified it should run at 6:30 AM America/New_York. A Sunday report must use the Monday–Sunday week containing that same Sunday, including when generated manually before 6:30 AM. The scheduled output is a review PDF, not approved payroll or confirmation of payment. The external scheduler's setting must be updated separately and cannot be verified by the app.

**Why:** The owner stated that scheduling is in place, selected the weekly review PDF for the notification banner, clarified that its week must match the Sunday that triggers it, and set the run time to 6:30 AM Eastern.

**How to apply:** Keep Sunday's report dates aligned to that Sunday; manual generation on other weekdays can use the most recently completed Sunday-ending week. Use America/New_York so the time follows Eastern daylight saving changes. Update the separate scheduler to cron `30 6 * * 0`; do not claim that was changed unless verified. Keep the PDF action inside the existing Payroll is due reminder and Dashboard payday item; do not add a separate report banner. If the saved report is pending, the owner can download a fresh, unsaved review from current records; after the scheduled snapshot exists, the same action downloads it.

The weekly PDF action belongs in the existing **Payroll is due** reminder and the Dashboard's matching payday item, not in a separate report banner.

**Why:** The owner clarified that the separate banner duplicated an existing payday notification and that its PDF action should be added to the existing notification.

**How to apply:** Preserve the existing payday alert title, date window, acknowledgement and Dashboard item. Add only the owner-authorized PDF action; keep the pending-download fallback unsaved and review-only.

The Employee pay overview defaults to a single date of today. Switching to Date range selects Monday through today for the current payroll week, and the selected mode persists after applying.

**Why:** The owner chose a current-week-to-date range and asked for single-date views to begin on today.

**How to apply:** Keep explicit applied dates intact on reload. When the user switches modes, reset to that mode's default; don't include future payroll dates.
