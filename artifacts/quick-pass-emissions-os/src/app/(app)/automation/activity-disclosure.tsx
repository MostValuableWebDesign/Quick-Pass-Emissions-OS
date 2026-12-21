"use client";

import { useEffect, useRef, type ReactNode } from "react";

const historyHashes = [
  "#automation-activity",
  "#hourly-run-history",
  "#scheduled-run-history",
  "#job-history",
  "#delivery-history",
];

export function ActivityDisclosure({
  open,
  children,
}: {
  open: boolean;
  children: ReactNode;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const openBookmark = () => {
      if (disclosure.current && historyHashes.includes(window.location.hash)) {
        disclosure.current.open = true;
      }
    };
    openBookmark();
    window.addEventListener("hashchange", openBookmark);
    return () => window.removeEventListener("hashchange", openBookmark);
  }, []);
  return (
    <>
      {historyHashes.slice(1).map((hash) => (
        <span
          key={hash}
          id={hash.slice(1)}
          className="activity-bookmark"
          aria-hidden="true"
        />
      ))}
      <details
        ref={disclosure}
        className="schedule-details"
        id="automation-activity"
        open={open || undefined}
      >
        <summary>Automation activity</summary>
        {children}
      </details>
    </>
  );
}
