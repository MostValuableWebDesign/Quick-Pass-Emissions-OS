"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { CertificatePortalStatus } from "@/modules/certificates/portal-types";
import { CERTIFICATE_BALANCE_TTL_MS } from "@/modules/certificates/portal-types";
import { refreshCertificateBalanceAction } from "@/app/certificate-portal-actions";

export function CertificatePortalSync({
  initial,
  role,
}: {
  initial: CertificatePortalStatus | null;
  role: string;
}) {
  const path = usePathname();
  const router = useRouter();
  const statusRef = useRef(initial);
  const inflight = useRef(false);
  const manager = role === "OWNER" || role === "ADMIN";

  useEffect(() => {
    statusRef.current = initial;
  }, [initial]);

  // Freshness can expire while the page stays open. This is a read-only render
  // refresh at the cache boundary, not a provider poll or a scheduled job.
  useEffect(() => {
    if (!initial?.connected || !initial.checkedAt) return;
    const remaining = Date.parse(initial.checkedAt) + CERTIFICATE_BALANCE_TTL_MS - Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(() => router.refresh(), remaining + 100);
    return () => clearTimeout(timer);
  }, [initial?.connected, initial?.checkedAt, router]);

  useEffect(() => {
    if (!manager || !initial?.connected || inflight.current) return;
    inflight.current = true;
    refreshCertificateBalanceAction(false)
      .then((res) => {
        const prev = statusRef.current;
        const next = res.data;
        if (!next) return;
        statusRef.current = next;
        if (
          !prev ||
          prev.balance !== next.balance ||
          prev.startingBalance !== next.startingBalance ||
          prev.threshold !== next.threshold ||
          prev.checkedAt !== next.checkedAt ||
          prev.error !== next.error
        )
          router.refresh();
      })
      .catch(() => {})
      .finally(() => {
        inflight.current = false;
      });
  }, [path, manager, initial?.connected, router]);

  return null;
}
