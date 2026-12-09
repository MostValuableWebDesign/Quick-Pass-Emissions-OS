---
name: Job-specific scheduler cadence
description: The user's requirement for timing the app's external background-job triggers.
---

Schedule each background job for the time window when its work is due. The user says the app does not need to be aware of work every five minutes.

**Why:** the user stated that jobs should run only when their schedules are due and that no app work requires five-minute awareness.

**How to apply:** Do not assume an all-day five-minute trigger is needed. When revising job scheduling, account for each worker's due time, retry window, and other jobs sharing that runner.
