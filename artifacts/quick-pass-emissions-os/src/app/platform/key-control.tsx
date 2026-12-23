"use client";
import { useState, useSyncExternalStore } from "react";
import {
  startRegistration,
  startAuthentication,
} from "@simplewebauthn/browser";
async function send(command: string, data: Record<string, string>) {
  const r = await fetch("/platform/action/" + command, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(data),
  });
  if (!r.ok) throw Error();
  return r.json();
}
const hasKey = () => !!window.PublicKeyCredential;
const noEvents = () => () => {};
export function KeyControl({ enroll = false }: { enroll?: boolean }) {
  const supported = useSyncExternalStore(noEvents, hasKey, () => false);
  const [message, set] = useState("");
  const [busy, lock] = useState(false);
  const button = (
    <button
      className="secondary"
      type="button"
      disabled={busy || !supported}
      onClick={async (e) => {
        lock(true);
        set("");
        try {
          const values = new FormData(e.currentTarget.form!);
          const get = (name: string) => String(values.get(name) ?? "");
          const response = enroll
            ? await startRegistration({
                optionsJSON: await send("key-register", { code: get("step") }),
              })
            : await startAuthentication({
                optionsJSON: await send("key-login", {
                  email: get("email"),
                  password: get("password"),
                }),
              });
          await send(enroll ? "key-bind" : "key-verify", {
            response: JSON.stringify(response),
          });
          window.location.replace("/platform");
        } catch {
          set(
            "Passkey unavailable. Check your device, credentials and access. Use recovery if the device was lost.",
          );
          lock(false);
        }
      }}
    >
      {enroll ? "Register passkey" : "Use password and passkey"}
    </button>
  );
  const content = (
    <>
      {button}
      {!supported && <small>Requires a browser with passkey support.</small>}
      {message && <p role="status">{message}</p>}
    </>
  );
  if (!enroll) return content;
  return (
    <details className="card">
      <summary>Protect this account with a passkey</summary>
      <p>
        After registration, sign in with your password and passkey. Other
        sessions close. Keep your authenticator for approvals and your recovery
        codes offline.
      </p>
      <form method="post" onSubmit={(e) => e.preventDefault()}>
        <label>
          Enrollment verification code
          <input name="step" type="password" autoComplete="off" />
        </label>
        {content}
      </form>
    </details>
  );
}
