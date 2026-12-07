import { ActionForm, Field } from "@/components/action-form";
import { saveBusinessFeaturesAction } from "@/app/business-feature-actions";
import type { BusinessFeaturePolicy, BusinessFeatureKey } from "@/modules/business-features/policy";
import styles from "./business-features-form.module.css";

const choices: {
  key: BusinessFeatureKey;
  title: string;
  detail: string;
}[] = [
  {
    key: "employeeManagement",
    title: "Employee management",
    detail: "Maintain staff records independently of payroll or scheduling.",
  },
  {
    key: "staffScheduling",
    title: "Staff scheduling",
    detail: "Plan employee shifts and show missing-shift notices when ready.",
  },
  {
    key: "payrollTracking",
    title: "Payroll tracking",
    detail: "Show pay summaries and payday notices after payees and a payday are configured.",
  },
  {
    key: "commissions",
    title: "Commissions",
    detail: "Show commission-specific Performance panels separately from payroll.",
  },
  {
    key: "staffingAlerts",
    title: "Staffing alerts",
    detail: "Run only with a saved rule, business hours and current test data.",
  },
  {
    key: "inspectorCertification",
    title: "Inspector certification",
    detail: "Track the owner's inspector certification without enabling employee tools.",
  },
];

const weekdays = [
  [1, "Monday"],
  [2, "Tuesday"],
  [3, "Wednesday"],
  [4, "Thursday"],
  [5, "Friday"],
  [6, "Saturday"],
  [7, "Sunday"],
] as const;

export function BusinessFeaturesForm({ policy }: { policy: BusinessFeaturePolicy }) {
  return (
    <ActionForm action={saveBusinessFeaturesAction} submit="Save business features">
      <input type="hidden" name="revision" value={policy.revision} />
      <div className={styles.grid}>
        {choices.map(({ key, title, detail }) => {
          const status = policy.status[key];
          return (
            <label className={styles.choice} key={key}>
              <input type="checkbox" name={key} defaultChecked={policy.features[key]} />
              <span>
                <strong>{title}</strong>
                <small>{detail}</small>
                <small className={status.ready ? "success-text" : "muted"}>
                  {status.enabled
                    ? status.ready
                      ? "Ready"
                      : `Not ready: ${status.reasons.join(" ")}`
                    : "Off"}
                </small>
              </span>
            </label>
          );
        })}
      </div>
      <Field label="Payday schedule">
        <small>Used for the payday reminder; it does not confirm payment.</small>
        <select
          name="paydayWeekday"
          defaultValue={policy.paydayWeekday == null ? "" : String(policy.paydayWeekday)}
        >
          <option value="">Not configured</option>
          {weekdays.map(([value, label]) => (
            <option key={value} value={value}>
              Every {label}
            </option>
          ))}
        </select>
      </Field>
    </ActionForm>
  );
}
