---
name: Weekly payroll report scheduling
description: Owner-reported status of the external Sunday report schedule and its review-only payroll boundary.
---

The owner previously reported that the external Sunday weekly payroll-report schedule was in place, then specified it should run at 6:30 AM America/New_York. A Sunday report must use the Monday–Sunday week containing that same Sunday, including when generated manually before 6:30 AM. The scheduled output is a review PDF, not approved payroll or confirmation of payment. The external scheduler's setting must be updated separately and cannot be verified by the app.

**Why:** The owner stated that scheduling is in place, selected the weekly review PDF for the notification banner, clarified that its week must match the Sunday that triggers it, and set the run time to 6:30 AM Eastern.

**How to apply:** Keep Sunday's report dates aligned to that Sunday; manual generation on other weekdays can use the most recently completed Sunday-ending week. Use America/New_York so the time follows Eastern daylight saving changes. Update the separate scheduler to cron `30 6 * * 0`; do not claim that was changed unless verified. The app can only show the report banner after a saved PDF exists; the banner itself never runs or verifies the scheduler.
