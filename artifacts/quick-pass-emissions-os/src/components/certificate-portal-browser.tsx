import type { ReactNode } from "react";
import type { CertificatePortalStatus } from "@/modules/certificates/portal-types";

export function CertificatePortalBrowser({
  initial,
  actions,
}: {
  initial: CertificatePortalStatus | null;
  actions: ReactNode;
}) {
  return (
    <section
      className="certificate-portal-header"
      id="portal"
      aria-label="Certificate purchasing portal"
    >
      <div className="portal-head">
        <div>
          {initial?.connected ? (
            <dl className="portal-ids">
              <div>
                <dt>Station</dt>
                <dd data-testid="text-station">{initial.station}</dd>
              </div>
              <div>
                <dt>Analyzer</dt>
                <dd data-testid="text-analyzer">{initial.analyzer}</dd>
              </div>
            </dl>
          ) : (
            <p className="muted" role="status">
              GCAF not connected.
            </p>
          )}
        </div>
        {initial?.connected && actions}
      </div>
    </section>
  );
}
