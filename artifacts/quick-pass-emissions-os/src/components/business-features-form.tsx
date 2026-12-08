"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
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
  {
    key: "dealershipBilling",
    title: "Dealership billing",
    detail:
      "Available in every business workspace. Email and payment connections remain business-specific.",
  },
  {
    key: "tagRenewal",
    title: "Tag renewal",
    detail: "Include tag-renewal work in Operations Manager and its schedules.",
  },
  {
    key: "cameraViewing",
    title: "Camera viewing",
    detail: "Show the camera area; a camera provider must be connected separately.",
  },
  {
    key: "doorAccess",
    title: "Door access",
    detail: "Show door tools; a door provider must be connected separately.",
  },
  {
    key: "marketing",
    title: "Marketing",
    detail: "Show campaign tools; Google Business Profile is a separate connection.",
  },
  {
    key: "inbox",
    title: "Inbox",
    detail: "Show inbox tools; a business-owned Gmail connection is separate.",
  },
  {
    key: "dailyOwnerEmail",
    title: "Daily owner email",
    detail: "Show report settings; sender setup and scheduling are separate.",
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

const optionalAppFeatures = new Set<BusinessFeatureKey>([
  "tagRenewal",
  "cameraViewing",
  "doorAccess",
  "marketing",
  "inbox",
  "dailyOwnerEmail",
]);

const featureGroups: {
  title: string;
  keys: BusinessFeatureKey[];
}[] = [
  {
    title: "Team & payroll",
    keys: [
      "employeeManagement",
      "staffScheduling",
      "payrollTracking",
      "commissions",
      "staffingAlerts",
      "inspectorCertification",
    ],
  },
  {
    title: "Station services",
    keys: ["tagRenewal", "cameraViewing", "doorAccess"],
  },
  {
    title: "App-wide",
    keys: ["dealershipBilling"],
  },
  {
    title: "Communications & marketing",
    keys: ["marketing", "inbox", "dailyOwnerEmail"],
  },
];

export function BusinessFeaturesForm({ policy }: { policy: BusinessFeaturePolicy }) {
  const [payrollEnabled, setPayrollEnabled] = useState(policy.features.payrollTracking);
  const choiceByKey = new Map(choices.map((choice) => [choice.key, choice]));

  function renderChoice(key: BusinessFeatureKey) {
    const choice = choiceByKey.get(key)!;
    const { title, detail } = choice;
    const status = policy.status[key];
    const enabled = key === "payrollTracking" ? payrollEnabled : policy.features[key];

    if (key === "dealershipBilling") {
      return (
        <div className={styles.choice} key={key}>
          <span className={styles.copy}>
            <strong>{title}</strong>
            <small>{detail}</small>
          </span>
          <span className={`${styles.setting} ${styles.on}`}>App-wide</span>
        </div>
      );
    }

    return (
      <div className={styles.choice} key={key}>
        <label className={styles.choiceLabel}>
          <input
            type="checkbox"
            name={key}
            checked={key === "payrollTracking" ? payrollEnabled : undefined}
            defaultChecked={key === "payrollTracking" ? undefined : policy.features[key]}
            onChange={
              key === "payrollTracking"
                ? (event) => setPayrollEnabled(event.target.checked)
                : undefined
            }
          />
          <span className={styles.copy}>
            <strong>{title}</strong>
            <small>{detail}</small>
            {enabled && (
              <small className={status.ready ? styles.ready : "muted"}>
                {optionalAppFeatures.has(key)
                  ? "Connection and automation status are separate from this setting."
                  : status.ready
                    ? "Ready"
                    : `Setup needed: ${status.reasons.join(" ")}`}
              </small>
            )}
          </span>
        </label>
        <span className={`${styles.setting} ${enabled ? styles.on : styles.off}`}>
          {enabled ? "On" : "Off"}
        </span>
        {key === "payrollTracking" &&
          (payrollEnabled ? (
            <label className={styles.payday}>
              <span>
                Payday schedule
                <small>Used for the payday reminder; it does not confirm payment.</small>
              </span>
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
            </label>
          ) : (
            <input
              type="hidden"
              name="paydayWeekday"
              value={policy.paydayWeekday == null ? "" : String(policy.paydayWeekday)}
            />
          ))}
      </div>
    );
  }

  return (
    <ActionForm
      action={saveBusinessFeaturesAction}
      submit="Save business features"
      className={styles.form}
      footerClassName={styles.footer}
    >
      <input type="hidden" name="revision" value={policy.revision} />
      <p className={`${styles.intro} muted`}>
        Feature settings control app access. They do not connect services or send messages.
      </p>
      <div className={styles.groups} data-testid="business-feature-groups">
        <section className={styles.group}>
          <h3>{featureGroups[0].title}</h3>
          <div>{featureGroups[0].keys.map(renderChoice)}</div>
        </section>
        <div className={styles.groupStack}>
          {featureGroups.slice(1).map((group) => (
            <section className={styles.group} key={group.title}>
              <h3>{group.title}</h3>
              <div>{group.keys.map(renderChoice)}</div>
            </section>
          ))}
        </div>
      </div>
    </ActionForm>
  );
}
