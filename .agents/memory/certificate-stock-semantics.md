---
name: Certificate stock semantics
description: Why operational certificate stock follows GCAF, not the retained physical ledger.
---

Use the last successful, correctly scoped GCAF count as the operational stock authority across
the app. Keep independent physical-count records as historical evidence; do not overwrite or
silently reconcile them merely to make the screens agree.

**Why:** The user saw 130 cached certificates on Dashboard/Certificates and unknown stock on
Operations/Owner Exceptions, and explicitly requested one GCAF balance with verification age.
The disagreement reflected two independent sources, not evidence that the GCAF count was zero.

**How to apply:** Preserve last-known count on failed refresh, distinguish stale data from a
current reorder decision, and keep verified zero distinct from no successful reading.
Order-history depletion is a planning proxy, not verified consumption. Planning lead times
and observation windows are not warning-window settings; a change to that meaning needs an
explicit product decision.

Automatic certificate emails are opt-in. A failed refresh does not make a still-in-window
balance stale. Reorder incidents resolve only on fresh above-threshold stock; stale incidents
resolve on any fresh success, including zero. Record recovery during refresh, not only polling,
so a subsequent drop can establish a genuinely new incident.

The owner selected background GCAF monitoring with user choices of daily, every four hours,
or hourly. Reorder notifications must use the existing certificate threshold from Settings,
not a second schedule-specific threshold. The hourly choice is acceptable as an alert buffer.

**Why:** The owner explicitly approved these three intervals and expects the configured
threshold to provide advance warning before stock becomes critically low.

**How to apply:** Keep schedule cadence separate from the fixed five-minute freshness rule
and from email opt-in. Existing published website is Autoscale; do not replace it with a
Scheduled deployment. Replit's official docs do not confirm whether a Scheduled deployment
can coexist with Autoscale or share its production database; verify both before configuring
the separate runner.

**Why:** The user requested automatic certificate emails with one message per recipient/incident,
business-hours stale delivery, forecast warnings only in Daily Owner Email, and live sending
disabled until they enable it. A source outage is not evidence that a recent verified count expired.

**How to apply:** Keep the five-minute freshness rule fixed and shared with Dashboard; do not
expose a configurable minutes field. Distinguish this age rule from how often a scheduler runs.
Reuse the background jobs without enabling delivery or publishing. Keep
retry payloads stable; unknown acceptance requires review, not an unsafe resend. This is narrow authorization for certificate
stock refresh/alerts, not general unattended station-test ingestion.

The owner chose the existing connected Quick Pass Gmail mailbox for standalone certificate
alert emails, rather than configuring a Gmail address as a Resend sender.

**Why:** The owner explicitly selected connected Gmail when asked which sender certificate
alerts should use. Gmail does not provide the Resend idempotency guarantee.

**How to apply:** Keep daily owner and payroll email setup separate unless the owner requests
otherwise. Verify the connected mailbox and check Sent using an exact delivery marker before
retrying; an unclear send or abandoned worker must not trigger a blind automatic resend.

The owner specified certificate background checks run Monday–Friday 8 AM–6 PM, Saturday
8 AM–5 PM, and not on Sundays; recorded closure dates also skip them.

**Why:** The owner explicitly asked that background checks not run after hours or on closed days.

**How to apply:** Keep this window in Eastern Time and separate from the hourly, four-hour or daily
interval choice and the five-minute stock freshness rule.
