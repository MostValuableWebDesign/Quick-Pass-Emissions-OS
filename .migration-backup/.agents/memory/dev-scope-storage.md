---
name: Shared tenant scope store in development
description: Why the tenant AsyncLocalStorage must be process-global when the dev Prisma client is cached on globalThis.
---

The tenant scope AsyncLocalStorage must be one store per process (kept on globalThis).

**Why:** Next loads route and page bundles as separate module instances, while the development
Prisma client (with the tenancy extension) is reused from globalThis. A per-module store made
the cached client miss scopes entered by a later-loaded route: invoice payment links returned 500
("Sign in to continue") only after the Dashboard had been opened. Production does not cache the
client, so it only showed up in preview.

**How to apply:** any new process-wide state read by the cached client (scopes, test hooks)
must live on globalThis too. Recheck token/public routes after a signed-in page has loaded.
