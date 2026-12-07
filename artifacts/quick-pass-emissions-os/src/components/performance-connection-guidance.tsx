import Link from "next/link";

export function PerformanceConnectionGuidance({ canConfigure }: { canConfigure: boolean }) {
  return (
    <section
      className="notice warning"
      role="status"
      data-testid="performance-gcaf-connection-guidance"
    >
      <strong>Connect GCAF to see station performance</strong>
      {canConfigure && (
        <>
          {" "}
          <Link href="/settings">Open business settings</Link>
        </>
      )}
    </section>
  );
}
