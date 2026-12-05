"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Car, Gauge, LayoutDashboard, type LucideIcon } from "lucide-react";
import { WORKSPACES, type Workspace } from "@/lib/navigation";
import "./workspace-switcher.css";

const ICONS: Record<Workspace, LucideIcon> = {
  manager: LayoutDashboard,
  emissions: Gauge,
  carwash: Car,
};

/** Route-derived workspace switcher. Each option opens that workspace's landing page. */
export function WorkspaceSwitcher({
  current,
  variant,
  onNavigate,
}: {
  current: Workspace;
  variant: "sidebar" | "header";
  onNavigate?: () => void;
}) {
  const router = useRouter();
  if (variant === "header") {
    return (
      <div className="workspace-switcher workspace-switcher-header">
        <select
          aria-label="Select workspace"
          value={current}
          onChange={(event) => {
            const destination = WORKSPACES.find((workspace) => workspace.id === event.target.value);
            if (destination) {
              onNavigate?.();
              router.push(destination.href);
            }
          }}
        >
          {WORKSPACES.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.label}
            </option>
          ))}
        </select>
      </div>
    );
  }
  const label = variant === "sidebar" ? "Workspace" : "Workspace (header)";
  return (
    <nav aria-label={label} className={`workspace-switcher workspace-switcher-${variant}`}>
      {variant === "sidebar" && <p className="workspace-switcher-caption nav-label">WORKSPACE</p>}
      <ul>
        {WORKSPACES.map((ws) => {
          const Icon = ICONS[ws.id];
          const active = ws.id === current;
          return (
            <li key={ws.id}>
              <Link
                href={ws.href}
                className={`workspace-option${active ? " active" : ""}`}
                aria-current={active ? "true" : undefined}
                title={ws.label}
                data-workspace={ws.id}
                data-testid={`link-workspace-${ws.id}-${variant}`}
                onClick={onNavigate}
              >
                <Icon size={16} aria-hidden="true" />
                <span className="workspace-option-label">{ws.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
