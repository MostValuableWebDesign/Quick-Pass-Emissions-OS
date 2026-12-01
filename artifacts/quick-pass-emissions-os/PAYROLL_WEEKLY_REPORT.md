# Weekly payroll review PDF

The owner-only report captures the previous completed Monday–Sunday pay week. When it runs on
Sunday after **6:30 PM America/New_York**, it includes that Monday through Sunday and saves one
immutable snapshot for the week. Testing activity and recorded presence determine paid days;
unconfirmed records stay marked unknown. Payroll-excluded employees are omitted. The PDF is a
review estimate only: it does not approve payroll or issue payments.

## Sunday schedule

The code provides a dedicated one-shot worker:

```sh
pnpm --filter @workspace/quick-pass-emissions-os run payroll-weekly-report-job
```

To run automatically, configure a separate Replit Scheduled Deployment in the production
environment for Sunday at or after 6:30 PM Eastern, using the command above and the persistent
business database. The project currently has no production schedule configured. This worker
generates a PDF snapshot only; it never sends email. Do not use `owner-email-job` for this purpose:
that is a separate email-delivery job.

If the schedule is not active or misses a run, an owner can open **Payroll & commissions → Weekly
payroll reports** and generate the latest completed week's PDF manually. Saved reports can be
downloaded again.

## Optional owner email

Email is sent only after an active owner clicks **Email PDF to me**. The recipient is that signed-in
owner account's email, shown on the report page. Sending requires the existing Resend key, verified
sender address and published HTTPS app URL settings. Provider acceptance is recorded, but does not
confirm inbox delivery. Retries use the same provider idempotency key and stop for review after the
safe retry window.
