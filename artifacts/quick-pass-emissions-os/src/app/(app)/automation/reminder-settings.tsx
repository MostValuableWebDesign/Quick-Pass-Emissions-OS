import { ReminderForm, ReminderField } from "@/components/reminder-form";
import type { lowVolumeSettings } from "@/modules/automation/low-volume";
import { saveLowVolumeAlert } from "@/app/low-volume-actions";
import Link from "next/link";
import "./reminders/reminder-policies.css";

export function StaffingAlertForm({
  staffing,
}: {
  staffing: Awaited<ReturnType<typeof lowVolumeSettings>>;
}) {
  return (
    <section
      className="schedule-config-panel"
      id="staffing-policy-form"
      aria-labelledby="staffing-alert-title"
    >
      <h3 id="staffing-alert-title">Staffing alert preferences</h3>
      <p className="muted">
        Free retests and aborted tests are excluded. Checks retry within the
        15-minute window using data through its start. Missing, stale or
        incomplete data never counts as zero.
      </p>
      {staffing.employees.length === 0 && (
        <p>
          <Link href="/employees">Add an active employee</Link> before
          configuring this rule.
        </p>
      )}
      <ReminderForm
        action={saveLowVolumeAlert}
        submit="Save staffing alert"
        kind="staffing"
      >
        <label className="field">
          <span>Paid-test threshold</span>
          <input
            name="threshold"
            type="number"
            min={0}
            max={10000}
            step={1}
            defaultValue={staffing.policy?.threshold ?? ""}
            required
          />
        </label>
        <label className="field">
          <span>Employee for coverage review</span>
          <select
            name="employeeId"
            defaultValue={staffing.policy?.employeeId ?? ""}
            required
          >
            <option value="" disabled>
              Select an active employee
            </option>
            {staffing.employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Staffing recommendation</span>
          <select
            name="recommendation"
            defaultValue={staffing.policy?.recommendation ?? "REVIEW_COVERAGE"}
            required
          >
            <option value="REVIEW_COVERAGE">Review coverage</option>
            <option value="CONSIDER_EARLY_DEPARTURE">
              Consider an early departure
            </option>
          </select>
        </label>
        <ReminderField
          label="Send alert email to"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          defaultValue={staffing.settings?.email ?? ""}
          required
          maxLength={254}
        />
        <label className="reminder-check-label">
          <input
            type="checkbox"
            name="active"
            defaultChecked={staffing.settings?.active ?? false}
          />
          <span>Enable in-app and automatic email alerts for my account</span>
        </label>
      </ReminderForm>
      <p className="muted reminder-fine-print">
        Saving this policy does not contact the selected employee or change
        employee pay. Automatic email requires a configured business email
        connection.
      </p>
    </section>
  );
}
