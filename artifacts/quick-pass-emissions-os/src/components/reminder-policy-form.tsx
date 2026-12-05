import type { ComponentProps } from "react";
import type { PolicyForm } from "./phase5-forms";
import { savePolicyAction } from "@/app/phase5-actions";
import { ReminderForm, ReminderField, ReminderRecipientFields } from "./reminder-form";

export function ReminderPolicyForm({
  kind,
  current,
  recipients,
}: ComponentProps<typeof PolicyForm>) {
  return (
    <ReminderForm
      action={savePolicyAction}
      submit={`Save ${kind.toLowerCase()} policy`}
      kind="policy"
    >
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="revision" value={current?.revision ?? 0} />
      <ReminderField name="active" label="Policy status">
        <select name="active" defaultValue={String(current?.active ?? false)}>
          <option value="true">Enabled</option>
          <option value="false">Disabled</option>
        </select>
      </ReminderField>
      <ReminderField name="advanceDays" label="Advance notice days before due">
        <input
          type="number"
          name="advanceDays"
          required
          min={0}
          max={365}
          step={1}
          defaultValue={current?.advanceDays ?? ""}
        />
      </ReminderField>
      <ReminderField name="escalationDays" label="Escalate after days overdue">
        <input
          type="number"
          name="escalationDays"
          required
          min={0}
          max={365}
          step={1}
          defaultValue={current?.escalationDays ?? ""}
        />
      </ReminderField>
      {(["recipients", "escalationRecipients"] as const).map((name) => (
        <ReminderRecipientFields
          key={name}
          name={name}
          label={
            name === "recipients" ? "Recipients (advance and overdue)" : "Escalation recipients"
          }
        >
          <div className="checks">
            {recipients.map((user) => (
              <label key={user.id}>
                <input
                  type="checkbox"
                  name={name}
                  value={user.id}
                  defaultChecked={current?.[name].includes(user.id) ?? false}
                />{" "}
                {user.name} ({user.role === "ADMIN" ? "Manager" : "Owner"})
              </label>
            ))}
          </div>
        </ReminderRecipientFields>
      ))}
      <p className="muted reminder-inline-note">
        Saving replaces open reminders of this kind. New reminders are created on the next run.
      </p>
    </ReminderForm>
  );
}
