---
name: Inspection VIN review policy
description: Owner verification and retention rules for uncertain inspection VINs.
---

Preserve inspection rows with missing, short, or invalid-check-digit VINs, but keep them out of vehicle matching, retest classification, and commission until an owner verifies the VIN against the saved original report. After verification, apply the existing VIN/date rules. The owner chose to keep the current retention behavior without a payment-status gate; some archived documentation conflicts with that choice.

**Why:** Changing payment qualification would alter retention results, and the user's existing decision is to preserve current behavior despite the documentation mismatch.

**How to apply:** Do not infer a VIN from a plate or adjacent row. Verify only from the original report, then use the verified identity for existing date-based classification without changing payment qualification.
