---
name: Refresh history transaction size
description: Why Performance refresh history must be saved in short batches, not one transaction.
---

Automatic Performance refresh history must stage in one transaction and process row decisions in small separate transactions, stopping early enough for the count snapshot to save.

**Why:** On 2026-12-01 production refreshes failed all afternoon. Processing ~55+ new rows (~0.5 s/row on production) inside one 30-second history transaction expired; the rollback discarded the work, so the backlog and failure grew with every refresh while the dev database (refreshed often, small backlog) kept succeeding.

**How to apply:** Do not move bulk row processing back into a single refresh transaction or make the count save depend on finishing all history. Leftover rows stay PENDING for the existing refresh-history drain. Owner-created history imports keep their chosen batch size.
