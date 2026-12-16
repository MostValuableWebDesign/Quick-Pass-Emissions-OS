---
name: Rental overlap protection
description: The owner's requirement for preventing overlapping detailing-bay rental agreements.
---

Keep database-level protection against overlapping non-cancelled rental agreements, including direct database writes. The owner explicitly chose this over relying only on application checks when Publish could not apply the current exclusion constraint.

**Why:** Application-only validation cannot protect direct SQL writers; the owner chose to preserve the stronger invariant despite the Publish blocker.

**How to apply:** Do not remove or downgrade the database-level overlap guarantee to unblock Publish without renewed owner approval. If the managed Publish path cannot install the required PostgreSQL extension and exclusion constraint, investigate a supported database design and confirm any behavior changes first.
