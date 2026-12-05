"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import type { ActionState } from "@/app/actions";
import {
  validateReminderForm,
  type ReminderFieldErrors,
  type ReminderFormKind,
} from "@/lib/reminder-form-validation";
import { ActionForm } from "./action-form";

const Errors = createContext<ReminderFieldErrors>({});

/** Local to Reminder Policies: editing never dispatches an action. */
export function ReminderForm({
  action,
  submit,
  kind,
  children,
}: {
  action: (state: ActionState, data: FormData) => Promise<ActionState>;
  submit: string;
  kind: ReminderFormKind;
  children: ReactNode;
}) {
  const [errors, setErrors] = useState<ReminderFieldErrors>({});
  const [ready, setReady] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Discard browser-restored draft controls, not persisted settings. Enable input only
    // after the server's default values and submit handlers are ready.
    const frame = requestAnimationFrame(() => {
      container.current?.querySelector("form")?.reset();
      setReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <Errors.Provider value={errors}>
      <div
        ref={container}
        onChange={(event) => {
          const target = event.target;
          const name =
            target instanceof HTMLInputElement ||
            target instanceof HTMLSelectElement ||
            target instanceof HTMLTextAreaElement
              ? target.name
              : "";
          setErrors((previous) => {
            if (!previous[name]) return previous;
            const next = { ...previous };
            delete next[name];
            return next;
          });
        }}
        onSubmitCapture={(event) => {
          if (!ready || !(event.target instanceof HTMLFormElement)) {
            event.preventDefault();
            return;
          }
          const form = event.target;
          const next = validateReminderForm(kind, new FormData(form));
          setErrors(next);
          if (Object.keys(next).length) {
            event.preventDefault();
            const control = form.elements.namedItem(Object.keys(next)[0]);
            if (control instanceof HTMLElement) control.focus();
            else if (control instanceof RadioNodeList)
              (control[0] as HTMLElement | undefined)?.focus();
            return;
          }
        }}
      >
        <ActionForm action={action} submit={submit} noValidate disabled={!ready}>
          <fieldset className="reminder-form-fields" disabled={!ready}>
            {children}
          </fieldset>
        </ActionForm>
        {!!Object.keys(errors).length && (
          <p role="status" className="error-text">
            Check the highlighted fields.
          </p>
        )}
      </div>
    </Errors.Provider>
  );
}

type ReminderFieldProps = { name: string; label: string } & (
  ({ as?: "input" } & ComponentProps<"input">) | ({ as: "select" } & ComponentProps<"select">)
);

/** Own the control here rather than cloning opaque/deferred Server Component children. */
export function ReminderField({ name, label, as = "input", ...attributes }: ReminderFieldProps) {
  const id = useId();
  const error = useContext(Errors)[name];
  const controlProps = {
    ...attributes,
    name,
    "aria-label": label,
    "aria-invalid": !!error,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
  return (
    <div className="field">
      <label>
        <span>{label}</span>
        {as === "select" ? (
          <select {...(controlProps as ComponentProps<"select">)} />
        ) : (
          <input {...(controlProps as ComponentProps<"input">)} />
        )}
      </label>
      {error && (
        <p id={`${id}-error`} className="error-text reminder-field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function ReminderRecipientFields({
  children,
  name = "recipients",
  label = "Send certificate emails to",
}: {
  children: ReactNode;
  name?: string;
  label?: string;
}) {
  const error = useContext(Errors)[name];
  const id = useId();
  return (
    <fieldset className="reminder-recipient-fieldset" aria-describedby={error ? id : undefined}>
      <legend>{label}</legend>
      {children}
      {error && (
        <p id={id} className="error-text reminder-field-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}
