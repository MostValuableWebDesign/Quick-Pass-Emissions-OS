import { BusinessFeatureGate } from "@/components/business-feature-gate";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <BusinessFeatureGate feature="doorAccess" title="Door access">
      {children}
    </BusinessFeatureGate>
  );
}
