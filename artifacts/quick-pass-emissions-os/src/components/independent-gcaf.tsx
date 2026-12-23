"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, RefreshCw } from "lucide-react";
import type {
  ConnectionView,
  ConnectionCommand,
} from "@/modules/gcaf/independent/contract";
import { manageSyntheticConnection } from "@/app/independent-gcaf-actions";
import styles from "./independent-gcaf.module.css";

const messages: Record<string, string> = {
  ACTIVATED: "Connection verified.",
  RECONNECTED: "Connection restored.",
  VERIFIED: "Station access verified.",
  ROTATED: "New credential verified. Previous access ended.",
  REVOKED: "Access revoked.",
  EXPIRED: "Credential expired. Reconnect to verify access.",
  DISCONNECTED: "Connection disconnected. History retained.",
  FAILED: "Verification failed. No replacement was activated.",
  UNAVAILABLE: "Access or station details changed. Refresh and try again.",
};
const display = (value: string) =>
  value[0] + value.slice(1).toLowerCase().replaceAll("_", " ");
const date = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/New_York",
  }).format(new Date(iso));

function Account({
  account,
  index,
}: {
  account: ConnectionView;
  index: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [feedback, setFeedback] = useState("");
  const [confirm, setConfirm] = useState<"disconnect" | "revoke" | null>(null);
  const [choices, setChoices] = useState<string[]>([]);
  const selected = choices.filter((id) =>
    account.stations.some((s) => s.id === id && s.eligible),
  );
  const ended = account.status === "REVOKED" || account.status === "EXPIRED";
  function submit(action: ConnectionCommand["action"]) {
    setFeedback("");
    start(async () => {
      try {
        const { event } = await manageSyntheticConnection({
          permitId: account.id,
          generation: account.generation,
          action,
          ...(action === "connect" ? { stations: selected } : {}),
        });
        setFeedback(messages[event] ?? messages.UNAVAILABLE);
        if (event !== "FAILED") setChoices([]);
      } catch {
        setFeedback(messages.UNAVAILABLE);
      }
      setConfirm(null);
      router.refresh();
    });
  }
  return (
    <section
      className={"card card-body " + styles.account}
      aria-label={`Connection ${index}`}
      aria-busy={pending}
    >
      <header className={styles.line}>
        <div>
          <p className="eyebrow">Synthetic provider</p>
          <h2>Connection {index}</h2>
        </div>
        <span
          className={
            "setup-pill " +
            (account.status === "ACTIVE"
              ? "setup-pill-success"
              : "setup-pill-info")
          }
        >
          {display(account.status)}
        </span>
      </header>
      {!account.allowed && (
        <p className="notice warning">
          Provider approval is missing or expired. Request a new review.
        </p>
      )}
      <fieldset className={styles.list} disabled={pending}>
        <legend>
          {account.connected
            ? "Station assignments"
            : "Select approved stations"}
        </legend>
        {account.stations.map((s) => (
          <label key={s.id} className={styles.line}>
            <span>
              {!account.connected && (
                <input
                  type="checkbox"
                  checked={selected.includes(s.id)}
                  disabled={!s.eligible}
                  onChange={(e) =>
                    setChoices(
                      e.target.checked
                        ? [...selected, s.id]
                        : selected.filter((id) => id !== s.id),
                    )
                  }
                />
              )}{" "}
              {s.name}
            </span>
            <small>
              {!s.eligible
                ? "Review required"
                : s.assigned
                  ? "Assigned"
                  : "Approved"}
            </small>
          </label>
        ))}
        {!account.stations.length && (
          <p className="muted">Waiting for station approval.</p>
        )}
      </fieldset>
      {account.checkedAt && (
        <div className={styles.times}>
          <span>Last check {date(account.checkedAt)} ET</span>
          {account.expiresAt && (
            <span>Credential expires {date(account.expiresAt)} ET</span>
          )}
        </div>
      )}
      {confirm ? (
        <div className="notice warning">
          <p>
            End access for all assigned stations? Inspection history and
            certificates will stay in place.
          </p>
          <div className={styles.actions}>
            <button
              className="button button-primary"
              disabled={pending}
              onClick={() => submit(confirm)}
            >
              Confirm {confirm}
            </button>
            <button
              className="button button-outline"
              disabled={pending}
              onClick={() => setConfirm(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.actions}>
          {!account.connected ? (
            <button
              className="button button-primary"
              disabled={pending || !selected.length}
              onClick={() => submit("connect")}
            >
              <ShieldCheck size={16} />
              {account.generation ? "Reconnect" : "Verify and connect"}
            </button>
          ) : (
            <>
              <button
                className="button button-primary"
                disabled={pending}
                onClick={() => submit("check")}
              >
                <RefreshCw size={16} />
                {ended ? "End inactive access" : "Test connection"}
              </button>
              {!ended && (
                <>
                  <button
                    className="button button-outline"
                    disabled={pending}
                    onClick={() => submit("rotate")}
                  >
                    Rotate credential
                  </button>
                  <button
                    className="button button-outline"
                    disabled={pending}
                    onClick={() => setConfirm("disconnect")}
                  >
                    Disconnect
                  </button>
                  <button
                    className="button button-outline"
                    disabled={pending}
                    onClick={() => setConfirm("revoke")}
                  >
                    Revoke credential
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
      {(pending || feedback) && (
        <p role="status">{pending ? "Checking access…" : feedback}</p>
      )}
      <details>
        <summary>Recent activity</summary>
        {account.history.map((e) => (
          <div className={styles.line} key={e.id}>
            <span>{display(e.event)}</span>
            <small>{date(e.at)} ET</small>
          </div>
        ))}
      </details>
    </section>
  );
}

export function IndependentGcaf({ accounts }: { accounts: ConnectionView[] }) {
  return (
    <div className="stack">
      {!accounts.length && (
        <div className="card card-body">
          <h2>Waiting for provider approval</h2>
          <p className="muted">
            An operator must verify your business and station assignments before
            you can connect.
          </p>
        </div>
      )}
      {accounts.map((account, index) => (
        <Account key={account.id} index={index + 1} account={account} />
      ))}
    </div>
  );
}
