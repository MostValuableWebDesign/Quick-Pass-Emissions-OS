export type ConnectionCommand = {
  permitId: string;
  generation: number;
  action: "connect" | "rotate" | "disconnect" | "revoke" | "check";
  stations?: string[];
};
export type ConnectionView = {
  id: string;
  generation: number;
  status: string;
  connected: boolean;
  allowed: boolean;
  checkedAt: string | null;
  expiresAt: string | null;
  stations: {
    id: string;
    name: string;
    eligible: boolean;
    assigned: boolean;
  }[];
  history: { id: string; event: string; at: string; generation: number }[];
};
