import { ContactLine } from "@/components/support-contact";

/** Shared GCAF public support contact; this is not a workspace vendor assignment. */
export function GcafContactCard() {
  return (
    <section className="card card-body space-top" aria-labelledby="gcaf-contact-title">
      <p className="eyebrow">Shared program contact</p>
      <h2 id="gcaf-contact-title">Georgia’s Clean Air Force (GCAF)</h2>
      <p className="muted">
        Available in every business workspace. This contact is not verified in the app or assigned
        to equipment.
      </p>
      <ContactLine kind="phone" label="GCAF support" value="1-800-449-2471" />
      <ContactLine
        kind="email"
        label="Station and inspector assistance"
        value="industry@cleanairforce.com"
      />
      <ContactLine kind="url" label="Official GCAF website" value="https://cleanairforce.com/" />
      <p>
        <strong>Hours:</strong> Monday–Friday, 8:00 a.m.–6:00 p.m. EST
      </p>
      <p className="muted">
        Use GCAF for program or station questions; contact the analyzer manufacturer for equipment
        service.
      </p>
    </section>
  );
}
