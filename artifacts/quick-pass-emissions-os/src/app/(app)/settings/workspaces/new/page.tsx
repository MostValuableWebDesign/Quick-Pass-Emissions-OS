import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/shared";
import { currentUser } from "@/lib/access";
import { systemDb } from "@/lib/system-db";
import { canProvisionBusiness } from "@/modules/setup/provisioning-access";
import { createWorkspaceOwnerInvitation } from "../actions";

export const dynamic = "force-dynamic";

export default async function NewBusinessWorkspacePage() {
  const actor = await currentUser();
  if (!canProvisionBusiness(actor)) notFound();

  const unverifiedBusinesses = await systemDb.business.count({
    where: { ownershipVerifiedAt: null },
  });
  const ready = unverifiedBusinesses === 0;

  return (
    <>
      <PageHeader
        title="Create a business workspace"
        description="Start invite-only onboarding for another business."
      />
      <section className="settings-group">
        <div className="settings-group-heading">
          <div>
            <h2>Invite the business Owner</h2>
            <p className="muted">
              Enter their business and contact details. We’ll create the workspace and show you a
              private, one-time invitation link to share.
            </p>
          </div>
        </div>
        {!ready && (
          <div className="notice warning" role="status">
            Verify all current workspace records before creating another business.
          </div>
        )}
        <section className="card card-body" style={{ maxWidth: 720 }}>
          <ActionForm
            action={createWorkspaceOwnerInvitation}
            submit="Create workspace and invitation"
            disabled={!ready}
          >
            <Field label="Business name">
              <input name="businessName" autoComplete="organization" required maxLength={120} />
            </Field>
            <Field label="Owner name">
              <input name="ownerName" autoComplete="name" required maxLength={160} />
            </Field>
            <Field label="Owner email">
              <input name="ownerEmail" type="email" autoComplete="email" required maxLength={254} />
            </Field>
          </ActionForm>
          <p className="muted space-top">
            No email is sent. The invitation expires after 48 hours. The invited Owner sets a
            password, signs in, and completes setup. Public signup remains off.
          </p>
        </section>
        <p className="space-top">
          <Link className="button button-ghost" href="/settings/account">
            Back to account settings
          </Link>
        </p>
      </section>
    </>
  );
}
