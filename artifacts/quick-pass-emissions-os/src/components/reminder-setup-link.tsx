"use client";

/** Open only the local disclosure; no settings change or job is triggered. */
export function ReminderSetupLink({
  target,
  children,
}: {
  target: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={`#${target}`}
      onClick={() => {
        const summary = document.getElementById(target);
        const details = summary?.closest("details");
        if (details) details.open = true;
        summary?.focus();
      }}
    >
      {children}
    </a>
  );
}
