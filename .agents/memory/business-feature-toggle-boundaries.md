---
name: Business feature-toggle boundaries
description: User-defined limits for Payroll, Inspector certification and Commissions feature toggles.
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
