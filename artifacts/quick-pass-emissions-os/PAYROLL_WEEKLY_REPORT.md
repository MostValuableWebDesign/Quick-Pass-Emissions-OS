# Weekly payroll review PDF

The owner-only report uses Monday–Sunday weeks, with each week ending on its Sunday. A report
generated on Sunday uses the week containing that same Sunday; on other days, manual generation
uses the most recently completed Sunday-ending week. The scheduled run at **6:30 AM
America/New_York** includes that Monday through Sunday and saves one immutable snapshot for the
week. Testing activity and recorded presence determine paid days;
unconfirmed records stay marked unknown. Payroll-excluded employees are omitted. The PDF is a
review estimate only: it does not approve payroll or issue payments.

## Sunday schedule

The Quick Pass website is published as an Autoscale deployment. Replit applies one deployment
type per project, so do **not** change the website project to Scheduled. To keep the website online,
create a separate Replit project from this repository and configure that project as a Scheduled
Deployment.

Use this one-shot worker as the scheduled run command:

```sh
pnpm --filter @workspace/quick-pass-emissions-os run payroll-weekly-report-job
```

Schedule it with cron `30 6 * * 0` and timezone `America/New_York`. In the scheduler project's
Secrets, set `PAYROLL_REPORT_DATABASE_URL` to the existing Quick Pass **production** database
connection, and set `EXPECTED_DATABASE_ID` to that database's existing storage ID. The worker
refuses to run without both values and verifies the storage identity before reading or writing.
Do not create or use a separate scheduler database, and do not paste database credentials into
chat or source files. Publish the updated Quick Pass app first so its additive report migration is
applied to production. The owner previously reported that a production schedule was in place; set
that separate scheduler to the updated **6:30 AM** cron. This app cannot change or independently
verify the external scheduler's settings or successful runs.

This worker only saves the PDF snapshot; it never sends email. Do not use `owner-email-job` for
this purpose: that is a separate email-delivery job.

When a saved report exists for the latest completed Monday–Sunday week, an owner-only banner
appears across the app with a direct PDF download link. The banner only reads the saved report; it
does not run the scheduled job. A missing banner means no report is saved for that completed week.
The PDF remains a review estimate and does not approve payroll or confirm payment.

If the schedule is not active or misses a run, an owner can open **Payroll & commissions → Weekly
payroll reports** and generate the latest completed week's PDF manually. Saved reports can be
downloaded again.

## Optional owner email

Email is sent only after an active owner clicks **Email PDF to me**. The recipient is that signed-in
owner account's email, shown on the report page. Sending requires the existing Resend key, verified
sender address and published HTTPS app URL settings. Provider acceptance is recorded, but does not
confirm inbox delivery. Retries use the same provider idempotency key and stop for review after the
safe retry window.
