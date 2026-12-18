---
name: Recorded partial payments
description: The agreed boundary for replacement payment links after partial receipts.
---

Prepare a replacement payment URL for the outstanding balance after a partial receipt is recorded in Quick Pass. Retire the old amount-specific Stripe request first; if its cancellation cannot be confirmed, hold the replacement for review. Do not enable partial card or bank payments through Stripe checkout unless the user approves that broader behavior.

**Why:** The user chose recorded partial payments only. Quick Pass currently records partial receipts as cash or check, while Stripe checkout requests the full remaining balance.

**How to apply:** Preserve this boundary when changing invoice receipts, payment-link preparation, or collection reminders. A prepared Quick Pass URL is not emailed automatically; dealership emails still follow the approval flow.
