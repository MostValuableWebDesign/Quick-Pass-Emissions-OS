---
name: Job-specific scheduler cadence
description: The user's requirement for timing the app's external background-job triggers.
---

Schedule each background job for the time window when its work is due. The user says the app does not need to be aware of work every five minutes.

**Why:** The user said jobs should run only when due and that no app work requires five-minute awareness; they paused the worker redesign after learning its deployment requirement.

**How to apply:** Do not assume an all-day five-minute trigger is needed. When revising job scheduling, account for each worker's due time, retry window, and other jobs sharing that runner. Replit documentation says Autoscale may pause between requests; a worker that sleeps until a future schedule needs a separate always-on deployment, while fixed-time triggers cannot automatically follow app-edited schedules.

