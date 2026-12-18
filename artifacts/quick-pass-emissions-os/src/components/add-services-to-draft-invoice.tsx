import { ActionForm } from "@/components/action-form";
import { Money } from "@/components/phase3";
import * as actions from "@/app/phase4-actions";

type Service = {
  id: string;
  date: string;
  description: string;
  quantity: number;
  unitCents: number;
};

export function AddServicesToDraftInvoice({
  invoiceId,
  version,
  billingMonth,
  services,
  hasMore,
}: {
  invoiceId: string;
  version: number;
  billingMonth: string;
  services: Service[];
  hasMore: boolean;
}) {
  return (
    <section
      className="card card-body space-top"
      aria-labelledby="add-draft-services-heading"
    >
      <h2 id="add-draft-services-heading">Add line items to this draft</h2>
      <p className="muted">
        Choose unbilled services from {billingMonth}. The invoice uses its saved
        tax rate. Nothing is emailed or charged when you update the draft.
      </p>
      {services.length ? (
        <>
          {hasMore && (
            <p className="notice">
              Showing the first 100 eligible services. Add these, then return to
              this section for the next batch.
            </p>
          )}
          <ActionForm
            action={actions.addServicesToDraftInvoice}
            submit="Add selected line items"
            confirmEyebrow="Update invoice draft"
            confirmTitle="Add these services to the draft?"
            confirmConfirmLabel="Add line items"
            confirmCancelLabel="Review selections"
            confirmOnSubmit="The selected services will be assigned to this invoice, and its subtotal, tax, and total will be recalculated. The draft will not be emailed or charged."
          >
            <input type="hidden" name="id" value={invoiceId} />
            <input type="hidden" name="version" value={version} />
            <div className="dealer-invoice-service-list">
              {services.map((service) => (
                <label className="dealer-invoice-service" key={service.id}>
                  <input type="checkbox" name="serviceIds" value={service.id} />
                  <span className="dealer-invoice-service-main">
                    <strong>{service.date}</strong>
                    <span>{service.description}</span>
                  </span>
                  <span className="dealer-invoice-service-amount">
                    {service.quantity} × <Money cents={service.unitCents} />
                    <strong>
                      <Money cents={service.quantity * service.unitCents} />
                    </strong>
                  </span>
                </label>
              ))}
            </div>
            <label className="field">
              <span>Credit override reason, if required</span>
              <textarea name="creditOverrideReason" rows={2} maxLength={500} />
            </label>
          </ActionForm>
        </>
      ) : (
        <p className="muted">
          No additional unbilled services are currently eligible for this
          invoice’s billing month and issue date. Upload and review more VIRs
          above, then return here.
        </p>
      )}
    </section>
  );
}
