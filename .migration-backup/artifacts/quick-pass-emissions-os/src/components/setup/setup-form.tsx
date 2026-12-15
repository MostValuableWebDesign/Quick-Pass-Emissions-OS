"use client";
import { startTransition, useActionState, type FormEvent } from "react";
import Link from "next/link";
import type { ActionState } from "@/app/actions";
import { Button } from "../ui/button";

/**
 * One setup step. Fields stay as typed when a save is refused (no automatic form reset);
 * a successful save moves to the next step on the server.
 */
export function SetupForm({
  action,
  children,
  submit = "Save and continue",
  back,
  className = "setup-form",
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  submit?: string;
  back?: string | null;
  className?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    startTransition(() => dispatch(form));
  }
  return (
    <form className={className} onSubmit={submitForm} noValidate>
      <fieldset disabled={pending} className="setup-fields">
        {children}
      </fieldset>
      {state.message && (
        <p role={state.ok ? "status" : "alert"} className={state.ok ? "success" : "error-text"}>
          {state.message}
        </p>
      )}
      <SetupFooter back={back}>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submit}
        </Button>
      </SetupFooter>
    </form>
  );
}

export function SetupFooter({
  back,
  children,
}: {
  back?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="setup-footer">
      {back ? (
        <Link className="button button-ghost" href={back}>
          Back
        </Link>
      ) : (
        <span />
      )}
      {children}
    </div>
  );
}
