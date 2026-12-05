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
