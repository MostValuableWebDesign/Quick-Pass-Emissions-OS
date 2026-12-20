"use client";

import { ScheduleTimingFields } from "./schedule-timing-fields";
import { ActionForm } from "./action-form";
import { saveOwnerEmailAction, retryOwnerEmailAction } from "@/app/owner-email-actions";
export function OwnerEmailForm({
  setting,
  owners,
}: {
  setting: {
    active: boolean;
    revision: number;
    recipients: string[];
    time: string;
    weekdays: number[];
  } | null;
  owners: { id: string; name: string; email: string }[];
}) {
  return (
    <ActionForm action={saveOwnerEmailAction} submit="Save owner email settings">
      <input type="hidden" name="revision" value={setting?.revision ?? 0} />
      <input type="hidden" name="active" value={String(setting?.active ?? false)} />
      <ScheduleTimingFields
        time={setting?.time ?? "18:30"}
        days={setting?.weekdays ?? []}
        explanation="Saves a current-day report and emails the selected owners after delivery is enabled."
      />
      <fieldset>
        <legend>Owner recipients</legend>
        {owners.map((o) => (
          <label className="check-row" key={o.id}>
            <input
              type="checkbox"
              name="recipients"
              value={o.id}
              defaultChecked={setting?.recipients.includes(o.id)}
            />{" "}
            {o.name} ({o.email})
          </label>
        ))}
      </fieldset>
      <p className="muted">
        New timing takes effect on the next eligible run. Pausing cancels unsent emails and keeps
        report history.
      </p>
    </ActionForm>
  );
}
export function OwnerEmailRetry({ id }: { id: string }) {
  return (
    <ActionForm action={retryOwnerEmailAction} submit="Retry email">
      <input type="hidden" name="id" value={id} />
    </ActionForm>
  );
}
