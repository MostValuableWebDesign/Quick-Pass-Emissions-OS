import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/auth";
import { systemDb } from "@/lib/system-db";
import { QUICK_PASS_BUSINESS_ID } from "@/lib/tenancy/backfill";
import { isQuickPassRecoveryWorkspaceEligible } from "@/modules/tenancy/workspace-recovery";
import { recoverQuickPassWorkspaceAction } from "../workspace-recovery-actions";
import "./workspace-recovery.css";

export const metadata: Metadata = { title: "Restore owner access", referrer: "same-origin" };
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

const messages: Record<string, { tone: "error" | "success"; text: string }> = {
  confirm: { tone: "error", text: "Check the confirmation box before continuing." },
  verification: {
    tone: "error",
    text: "Ownership verification failed, so Dashboard access remains blocked. Your account remains active. Review the counts below, resolve the issue, then retry.",
  },
  unavailable: {
    tone: "error",
    text: "Recovery is not available for this account or workspace. No access changes were made.",
  },
  failed: {
    tone: "error",
    text: "Recovery could not confirm completion. Your account’s active status was not changed. You can safely retry the backfill.",
  },
  backup: {
    tone: "error",
    text: "Confirm that a recent production backup is available before continuing.",
  },
  complete: {
    tone: "success",
    text: "Quick Pass ownership checks passed. Your Owner account is linked to the workspace.",
  },
  station: {
    tone: "success",
    text: "Your Owner account is linked. Station setup still needs review before GCAF panels can refresh.",
  },
};

export default async function WorkspaceRecovery({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    unassigned?: string;
    crossBusiness?: string;
    unverifiedStations?: string;
    guardTriggers?: string;
    businessTables?: string;
  }>;
}) {
  if (process.env.NODE_ENV !== "production") notFound();
  const [params, session] = await Promise.all([
    searchParams,
    auth.api.getSession({ headers: await headers() }),
  ]);

  if (!session) {
    return (
      <main className="workspace-recovery-page">
        <section className="workspace-recovery-card">
          <p className="login-access-label">OWNER ACCESS RECOVERY</p>
          <h1>Sign in first</h1>
          <p>Sign in with the Owner account that needs access, then return here.</p>
          <Button asChild>
            <Link href="/login?error=workspace">Return to sign in</Link>
          </Button>
        </section>
      </main>
    );
  }

  const [user, businesses] = await Promise.all([
    systemDb.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, active: true, businessId: true },
    }),
    systemDb.business.findMany({ select: { id: true }, take: 2 }),
  ]);
  const eligible = isQuickPassRecoveryWorkspaceEligible({
    isProduction: true,
    user,
    businessIds: businesses.map(({ id }) => id),
  });
  const alreadyRestored = user?.active && user.businessId === QUICK_PASS_BUSINESS_ID;
  const feedback = params.status ? messages[params.status] : null;
  const verificationCounts =
    params.status === "verification"
      ? {
          unassigned: Number(params.unassigned) || 0,
          crossBusiness: Number(params.crossBusiness) || 0,
          unverifiedStations: Number(params.unverifiedStations) || 0,
          guardTriggers: Number(params.guardTriggers) || 0,
          businessTables: Number(params.businessTables) || 0,
        }
      : null;

  return (
    <main className="workspace-recovery-page">
      <section className="workspace-recovery-card" aria-labelledby="recovery-heading">
        <p className="login-access-label">OWNER ACCESS RECOVERY</p>
        <h1 id="recovery-heading">Restore Quick Pass access</h1>
        <p>
          This one-time recovery assigns existing unlinked records to Quick Pass and installs the
          ownership safeguards. It does not reset or delete data or change your account’s active
          status.
        </p>
        <p>
          Before continuing, confirm that a recent production backup is available. If you cannot
          confirm a backup, stop here and do not run the recovery.
        </p>
        {feedback && (
          <p
            className={`workspace-recovery-message is-${feedback.tone}`}
            role={feedback.tone === "error" ? "alert" : "status"}
          >
            {feedback.text}
          </p>
        )}
        {verificationCounts && (
          <ul className="workspace-recovery-report" aria-label="Ownership verification counts">
            <li>Unassigned records: {verificationCounts.unassigned}</li>
            <li>Cross-business references: {verificationCounts.crossBusiness}</li>
            <li>Unverified station records: {verificationCounts.unverifiedStations}</li>
            <li>
              Installed guard triggers: {verificationCounts.guardTriggers} of{" "}
              {verificationCounts.businessTables} business tables
            </li>
          </ul>
        )}
        {alreadyRestored ? (
          <div className="workspace-recovery-actions">
            <p>Your Owner access is restored.</p>
            <Button asChild>
              <Link href="/dashboard">Open Dashboard</Link>
            </Button>
          </div>
        ) : !eligible ? (
          <p className="workspace-recovery-message" role="alert">
            This recovery is limited to an Owner account while Quick Pass is the only business
            workspace. No data was changed.
          </p>
        ) : (
          <form action={recoverQuickPassWorkspaceAction} className="workspace-recovery-form">
            <label>
              <input type="checkbox" name="confirm" value="yes" required />
              <span>
                Assign existing unlinked records to Quick Pass and continue only if ownership
                verification passes.
              </span>
            </label>
            <label>
              <input type="checkbox" name="backupConfirmed" value="yes" required />
              <span>I confirmed that a recent production backup is available.</span>
            </label>
            <Button type="submit">Restore Quick Pass access</Button>
          </form>
        )}
        <p className="workspace-recovery-footnote">
          If station setup is incomplete, Dashboard station panels may still need a GCAF connection
          after the workspace link is restored.
        </p>
      </section>
    </main>
  );
}
