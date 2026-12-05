"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { CertificatePortalStatus } from "@/modules/certificates/portal-types";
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

  useEffect(() => {
    if (!manager || inflight.current) return;
    inflight.current = true;
    refreshCertificateBalanceAction(false)
      .then((res) => {
        const prev = statusRef.current;
        const next = res.data;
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
  }, [path, manager, router]);

  return null;
}
