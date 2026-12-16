---
name: Business feature-toggle boundaries
description: Owner-selected feature visibility, provider boundaries, and historical-data retention.
---

When Payroll tracking is off, remove Payroll from task creation and filters but preserve existing Payroll task history. Do not generate or backfill Payroll occurrences for the disabled interval.

**Why:** The user explicitly asked to preserve historical tasks while removing Payroll from new work and filters.

**How to apply:** Gate task creation and recurrence with the business's Payroll setting. Keep existing Payroll tasks/templates available in history; resume recurring tasks forward from re-enablement.

The Inspector certification toggle controls inspector records and reminders only. Station authorization records and their reminders/alerts remain available while Inspector certification is off.

**Why:** The user explicitly said the toggle should control only inspector records and station authorization should always remain visible.

**How to apply:** Keep station authorization in Certification & Renewals, navigation, dashboards and reminder sources independently of the inspector feature state.

When Commissions is off, omit commission-eligibility metrics from owner reports while retaining general test counts.

**Why:** The user asked to hide commission-eligibility metrics from the owner report when Commissions is disabled.

**How to apply:** Gate commission-specific reporting rows only; do not remove unrelated test totals or historical business data.

Optional feature selection is not proof that a provider is connected. Keep selected, connected,
configured, and ready states distinct; provider access and payment actions are business-scoped.
Invoice drafts may be prepared before Stripe is connected, but payment links require that
business's own Stripe connection.

**Why:** The user requires the app to explain missing connections rather than treating a feature
choice as provider authorization or reusing Quick Pass's provider connection for another business.

**How to apply:** Check the current business's own integration before live provider actions. Do not
send, pay, or create links merely because a feature is enabled.

Tag renewal is opt-in only, including for Quick Pass. Keep core emissions areas available; an
optional feature controls its own new pages and actions, not unrelated station work. Turning a
feature off suppresses new alerts and scheduled work but preserves existing history, settings,
and role permissions.

**Why:** The user asked that tag renewal appear only when explicitly selected and that feature
choices control new work without erasing existing business records or access.

**How to apply:** Gate navigation, task choices, alerts, and schedules by the saved business
choice. Preserve records and settings, and keep role authorization checks in place.
