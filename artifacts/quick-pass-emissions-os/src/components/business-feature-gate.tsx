import Link from "next/link";
import { PageHeader } from "@/components/shared";
import { db } from "@/lib/db";
import { businessFeaturePolicy, type BusinessFeatureKey } from "@/modules/business-features/policy";

export async function BusinessFeatureGate({
  feature,
  title,
  children,
}: {
  feature: BusinessFeatureKey;
  title: string;
  children: React.ReactNode;
}) {
  const policy = await businessFeaturePolicy(db);
  if (policy.features[feature]) return children;
  return (
    <>
      <PageHeader title={title} />
      <section className="card card-body" role="status">
        <h2>{title} is off for this business</h2>
        <p>
          Existing records are unchanged. An owner can turn this area on in{" "}
          <Link href="/settings">Business Features</Link>.
        </p>
      </section>
    </>
  );
}
