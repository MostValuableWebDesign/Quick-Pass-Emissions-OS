"use client";
import { useActionState, useRef } from "react";
import { Building2 } from "lucide-react";
import { selectStation } from "@/app/workspace-actions";

export type WorkspaceSummary = {
  businessName: string;
  activeStationId: string | null;
  stations: { id: string; name: string }[];
};

/** Business name plus the station the workspace is showing; switching is re-verified on the server. */
export function WorkspaceSwitcher({ workspace }: { workspace: WorkspaceSummary }) {
  const [state, action, pending] = useActionState(selectStation, {});
  const form = useRef<HTMLFormElement>(null);
  const active = workspace.stations.find((s) => s.id === workspace.activeStationId);
  return (
    <div className="workspace-switcher" aria-label="Business workspace">
      <Building2 size={16} aria-hidden="true" />
      <span className="workspace-switcher-business">{workspace.businessName}</span>
      {workspace.stations.length > 1 ? (
        <form ref={form} action={action}>
          <label className="sr-only" htmlFor="workspace-station">
            Station
          </label>
          <select
            id="workspace-station"
            name="stationId"
            defaultValue={workspace.activeStationId ?? ""}
            disabled={pending}
            onChange={() => form.current?.requestSubmit()}
          >
            {workspace.stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </form>
      ) : (
        <span className="workspace-switcher-station">{active?.name ?? "No station"}</span>
      )}
      {state.ok === false && (
        <span role="alert" className="error-text">
          {state.message}
        </span>
      )}
    </div>
  );
}
