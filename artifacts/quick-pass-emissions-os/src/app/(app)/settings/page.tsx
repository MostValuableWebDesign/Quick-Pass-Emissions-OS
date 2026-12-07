import { manager } from "@/lib/access";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/shared";
import { ActionForm, Field } from "@/components/action-form";
import { removeClosure, saveClosure } from "@/app/actions";
import { saveCertificateAlertThresholdAction } from "@/app/certificate-portal-actions";
import { readCertificatePortalStatus } from "@/modules/certificates/portal";
import { readBusinessHours } from "@/lib/business-hours";
import { BusinessHoursForm } from "@/components/business-hours-form";
import { BusinessFeaturesForm } from "@/components/business-features-form";
import { businessFeaturePolicy } from "@/modules/business-features/policy";

export default async function Settings() {
  const actor = await manager();
  const certStatus =
    actor.role === "OWNER" ? await readCertificatePortalStatus().catch(() => null) : null;
  const [settings, closures, features] = await Promise.all([
    db.businessSetting.findUnique({ where: { id: "business" } }),
    db.closure.findMany({ orderBy: { date: "asc" } }),
    businessFeaturePolicy(db),
  ]);
  const operatingHours = readBusinessHours(settings?.operatingHours);
  return (
    <>
      <PageHeader
        title="Business settings"
        description="Set opening and closing times for each operating day and record closures."
      />
      <section className="settings-group">
        <div className="settings-group-heading">
          <div>
            <h2>Business operations</h2>
            <p className="muted">Set open days and hours, and record planned closures.</p>
          </div>
        </div>
        <div className="two-columns settings-card-grid">
          <section className="card card-body">
            <h2>Business operating days</h2>
            <BusinessHoursForm
              operatingDays={settings?.operatingDays ?? []}
              operatingHours={operatingHours}
            />
          </section>
          <section className="card card-body">
            <h2>Holidays & business closures</h2>
            <ActionForm action={saveClosure} submit="Add closure">
              <Field label="Closed date">
                <input name="date" type="date" required />
              </Field>
              <Field label="Reason">
                <input name="reason" required maxLength={2000} />
              </Field>
            </ActionForm>
            {closures.map((c) => (
              <div className="list-row" key={c.date}>
                <span>
                  {c.date} · {c.reason}
                </span>
                <ActionForm action={removeClosure} submit="Remove" className="inline-form">
                  <input type="hidden" name="date" value={c.date} />
                </ActionForm>
              </div>
            ))}
          </section>
        </div>
      </section>
      <section className="settings-group">
        <div className="settings-group-heading">
          <div>
            <h2>Business Features</h2>
            <p className="muted">
              Choose which optional staff and payroll tools this business uses. Each choice is
              independent.
            </p>
          </div>
        </div>
        {actor.role === "OWNER" ? (
          <section className="card card-body">
            <BusinessFeaturesForm policy={features} />
          </section>
        ) : (
          <p className="muted">Only the business owner can change these feature settings.</p>
        )}
      </section>
      {actor.role === "OWNER" && certStatus?.connected && (
        <section className="settings-group">
          <div className="settings-group-heading">
            <div>
              <h2>Emissions & certificates</h2>
              <p className="muted">Low-certificate alerts.</p>
            </div>
          </div>
          <div className="settings-card-grid">
            <section className="card card-body">
              <h2>Low certificate alert</h2>
              <p className="muted">
                A banner will display across the app when the provider portal balance is at or below
                this number.
              </p>
              <ActionForm
                action={saveCertificateAlertThresholdAction}
                submit="Save alert threshold"
              >
                <Field label="Alert at or below portal balance">
                  <input
                    name="threshold"
                    type="number"
                    min="0"
                    max="1000000"
                    step="1"
                    required
                    defaultValue={certStatus.threshold}
                  />
                </Field>
              </ActionForm>
            </section>
          </div>
        </section>
      )}
      {actor.role === "OWNER" && !certStatus?.connected && (
        <section className="settings-group">
          <div className="settings-group-heading">
            <div>
              <h2>Emissions & certificates</h2>
              <p className="muted">GCAF not connected.</p>
            </div>
          </div>
          <p className="muted">
            Certificate alerts are unavailable until this workspace has a verified station
            connection.
          </p>
        </section>
      )}
    </>
  );
}
