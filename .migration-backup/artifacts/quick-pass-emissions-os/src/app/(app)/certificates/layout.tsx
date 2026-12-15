import { CertificateGate } from "@/components/certificate-gate";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <CertificateGate title="Certificate inventory">{children}</CertificateGate>;
}
