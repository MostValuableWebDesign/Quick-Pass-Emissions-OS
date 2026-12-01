"use client";

import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  clearDelfinoRentReminderAction,
  readDelfinoRentReminderAction,
} from "@/app/delfino-rent-actions";
import type { DelfinoRentReminderSnapshot } from "@/modules/dashboard/delfino-rent-reminder";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function DelfinoRentBanner({ initial }: { initial: DelfinoRentReminderSnapshot }) {
  const path = usePathname();
  const [snapshot, setSnapshot] = useState(initial);
  const [error, setError] = useState("");
  const [state, action, pending] = useActionState(clearDelfinoRentReminderAction, {
    ok: false,
    message: "",
  });

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void readDelfinoRentReminderAction()
        .then((next) => {
          if (active) {
            setSnapshot(next);
            setError("");
          }
        })
        .catch(() => {
          if (active) setError("Rent reminder could not refresh. Reload to check it.");
        });
    };
    refresh();
    const focused = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", focused);
    document.addEventListener("visibilitychange", focused);
    return () => {
      active = false;
      window.removeEventListener("focus", focused);
      document.removeEventListener("visibilitychange", focused);
    };
  }, [path]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(
      () => {
        void readDelfinoRentReminderAction()
          .then((next) => {
            if (active) {
              setSnapshot(next);
              setError("");
            }
          })
          .catch(() => {
            if (active) setError("Rent reminder could not refresh. Reload to check it.");
          });
      },
      Math.max(1000, Date.parse(snapshot.nextRefreshAt) - Date.now() + 100),
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [snapshot.nextRefreshAt]);

  const month = snapshot.month;
  if (!month || (state.ok && state.month === month)) return null;
  const dueDate = dateFormatter.format(new Date(`${month}-01T12:00:00.000Z`));
  const otherPending = snapshot.pendingCount - 1;

  return (
    <section
      className="payday-banner payday-banner--rent"
      role="alert"
      aria-label="Delfino rent collection reminder"
      data-testid="banner-delfino-rent"
    >
      <CalendarDays size={22} aria-hidden="true" />
      <div className="payday-banner-content">
        <strong>Collect Delfino’s rent</strong>
        <span> · Due {dueDate}</span>
        {otherPending > 0 && (
          <small>
            {otherPending} additional monthly rent{" "}
            {otherPending === 1 ? "reminder is" : "reminders are"} also pending.
          </small>
        )}
        <small>Marking this complete clears the reminder only; it does not record a payment.</small>
        {error || (!state.ok && state.message) ? (
          <small role="status">{error || state.message}</small>
        ) : null}
      </div>
      <div className="payday-banner-actions">
        <Link href="/rentals" className="payday-banner-button">
          Open rentals
        </Link>
        <form action={action}>
          <input type="hidden" name="month" value={month} />
          <button type="submit" className="payday-banner-button" disabled={pending}>
            {pending ? "Updating…" : "Mark collected"}
          </button>
        </form>
      </div>
    </section>
  );
}
