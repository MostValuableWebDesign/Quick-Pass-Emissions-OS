import Link from "next/link";
import { ActionForm, Field } from "./action-form";
import { managerAction } from "@/app/manager-actions";
import { managerTaskAreas, priorities } from "@/modules/manager/rules";
import type { managerOverview } from "@/modules/manager/service";
export type ManagerData = Awaited<ReturnType<typeof managerOverview>>;
type WorkspaceTabId = "overview" | "schedule" | "supplies" | "registers" | "responsibilities";
const workspaceTabs: { id: WorkspaceTabId; href: string; label: string }[] = [
  { id: "overview", href: "/operations", label: "Manager overview" },
  { id: "schedule", href: "/operations/schedule", label: "My weekly schedule" },
  { id: "supplies", href: "/operations/supplies", label: "Supplies" },
  {
    id: "registers",
    href: "/operations/registers",
    label: "Payments & deposits",
  },
  { id: "responsibilities", href: "/tasks", label: "All responsibilities" },
];
export function WorkspaceTabs({
  active,
  sample = false,
}: {
  active: WorkspaceTabId;
  sample?: boolean;
}) {
  return (
    <nav className="tabs" aria-label="Operations manager">
      {workspaceTabs.map((tab) => {
        const selected = active === tab.id;
        return (
          <Link
            key={tab.id}
            href={sample ? `${tab.href}${tab.href.includes("?") ? "&" : "?"}sample=1` : tab.href}
            className={selected ? "selected" : undefined}
            aria-current={selected ? "page" : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
export function Command({ name }: { name: string }) {
  return <input type="hidden" name="command" value={name} />;
}
export const words = (value: string) => value.toLowerCase().replaceAll("_", " ");
export const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n / 100);
export function CreateManagerTask({ data }: { data: ManagerData }) {
  return (
    <details className="card card-body" id="new-task">
      <summary>Create a task</summary>
      <ActionForm action={managerAction} submit="Create responsibility">
        <Command name="CREATE_TASK" />
        <input type="hidden" name="frequency" value="ONCE" />
        <Field label="Task title">
          <input name="title" required maxLength={160} />
        </Field>
        <Field label="Business area">
          <select name="area">
            {managerTaskAreas(data.features).map((a) => (
              <option key={a} value={a}>
                {words(a)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Station / property">
          <input
            name="station"
            maxLength={100}
            placeholder="Choose a property label"
          />
        </Field>
        <Field label="Execution assigned to">
          <select name="employeeId" required defaultValue={data.actor.employee?.id}>
            {data.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.user.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Manager overseeing work">
          <select name="oversightId" required defaultValue={data.actor.id}>
            {!data.people.some((p) => p.userId === data.actor.id) && (
              <option value={data.actor.id}>{data.actor.name}</option>
            )}
            {data.people
              .filter((p) => ["OWNER", "ADMIN"].includes(p.user.role))
              .map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.user.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Priority">
          <select name="priority" defaultValue={"NORMAL"}>
            {priorities.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Due date">
          <input name="date" type="date" defaultValue={data.today} required />
        </Field>
        <Field label="Deadline · Eastern">
          <input name="time" type="time" required defaultValue={"17:00"} />
        </Field>
        <Field label="Estimated minutes">
          <input
            name="durationMinutes"
            type="number"
            min={5}
            max={480}
            defaultValue={30}
            required
          />
        </Field>
        <Field label="Instructions / objective / draft copy" wide>
          <textarea name="description" maxLength={2000} />
        </Field>
        <Field label="Checklist · one item per line" wide>
          <textarea name="checklist" maxLength={4800} />
        </Field>
        <label className="checkbox">
          <input name="reviewRequired" type="checkbox" defaultChecked />
          Another manager reviews completion
        </label>
        <p className="muted">
          Staff do not log in. Management records execution and reviews. Add dependencies to the
          task after creation. This does not send messages or create a payment.
        </p>
      </ActionForm>
    </details>
  );
}
