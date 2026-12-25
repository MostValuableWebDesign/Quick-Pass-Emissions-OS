---
name: Isolated PostgreSQL test runs
description: Keep long disposable database suites reliable when the workspace can sleep.
---

For long serialized tests that depend on local PostgreSQL, start PostgreSQL inside the same keep-alive shell task as the suite. Save logs under an ignored workspace path such as `.local`, not `/tmp`.

**Why:** workspace sleep can stop background PostgreSQL processes and clear temporary files before a long test comparison finishes.

**How to apply:** use disposable databases ending in `_test`, start and stop the local server in one task, keep live integrations unset, and verify cleanup after completion.
