---
name: Shared GCAF login scope
description: The owner's GCAF portal login and the stations visible through it.
---

The user says one GCAF login for the owner can see all stations associated with that owner, and that this login is intended to be shared by all users of this app. Any business owner may update the shared app login.

**Why:** The user clarified the login's scope and chose to let any business owner replace it after a GCAF verification.

**How to apply:** Do not require separate GCAF portal credentials per app user or owner-associated station. Keep app business/station authorization separate from the portal account's station visibility. Verify a replacement login before saving it app-wide, and never expose the saved value to the client.

The user also requires one shared GCAF connection-health status across every GCAF-backed Dashboard panel. Initial import/setup readiness is separate from live portal authentication: a confirmed login rejection changes the shared status to Not Connected, while cached imports remain visible. A timeout or other source error alone does not prove that credentials are invalid.

**Why:** The user saw a green Connected indicator while a Dashboard source pull reported rejected portal credentials and clarified that panels using the same GCAF source must share the connection status.

**How to apply:** Persist only confirmed live authentication outcomes for the active business station. Use that shared result on Connect GCAF and Dashboard, preserve saved data after failed pulls, and keep temporary source failures distinct from credential rejection.
