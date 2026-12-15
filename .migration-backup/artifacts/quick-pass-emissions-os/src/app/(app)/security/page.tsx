import type { Metadata } from "next";
import { Video } from "lucide-react";
import Link from "next/link";
import { manager } from "@/lib/access";
import { PageHeader } from "@/components/shared";
import { BusinessFeatureGate } from "@/components/business-feature-gate";
import { businessBrand } from "@/modules/setup/branding";

export const metadata: Metadata = { title: "Camera viewing" };

export default async function SecurityPage() {
  const actor = await manager();
  const brand = await businessBrand();
  return (
    <BusinessFeatureGate feature="cameraViewing" title="Camera viewing">
      <>
        <PageHeader
          eyebrow={brand.name}
          title="Camera viewing"
          description={`Camera viewing is not connected for ${brand.name}.`}
        >
          <span className="badge neutral">Not connected</span>
        </PageHeader>
        <section className="card" aria-labelledby="camera-system-title">
          <div className="card-heading">
            <h2 id="camera-system-title">No camera provider connected</h2>
            <Video size={24} aria-hidden="true" />
          </div>
          <div className="card-body">
            <p>
              This business has no configured camera integration. Camera feeds, controls, and
              recordings are not available here.
            </p>
            {actor.role === "OWNER" && (
              <p className="muted">
                An owner can review <Link href="/settings">business settings</Link> for available
                connection options.
              </p>
            )}
          </div>
        </section>
      </>
    </BusinessFeatureGate>
  );
}
