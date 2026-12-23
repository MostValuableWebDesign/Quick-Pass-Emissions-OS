// Simulation only. No environment credentials, shared resolver, HTTP fallback or database.
import { randomUUID } from "node:crypto";
import { verifyGcafStationConnection } from "@/modules/gcaf/provider";
import { createGcafTestProviderTransport } from "@/modules/gcaf/test-provider";

export type Station = {
  id: string;
  business: string;
  number: string;
  analyzer: string;
  verifiedUntil: number;
  certificates: boolean;
};
export type Member = {
  business: string;
  owner: boolean;
  stations: string[];
  active: boolean;
};
export type Account = {
  business: string;
  permitUntil: number;
  expires: number;
  // Provider-returned scope, independent of the local ownership register.
  grants: { number: string; analyzer: string; reading: number }[];
};
export type Kind = "vir" | "performance" | "certificates" | "scheduled";
export type Target = Readonly<{
  business: string;
  station: string;
  connection: string;
  generation: number;
  kind: Kind;
}>;
type State = "active" | "expired" | "revoked" | "disconnected";
type Binding = {
  business: string;
  generation: number;
  state: State;
  stations: Station[];
  // Opaque fixture vault reference. Never part of a view or job.
  handle?: string;
};
function deny(): never {
  throw Error("Connection unavailable");
}

export class SyntheticBroker {
  #bindings = new Map<string, Binding>();
  #vault = new Map<string, string>();
  #tickets = new WeakMap<Target, string>();
  #sessions = new Map<string, Map<string, { id: string; until: number }>>();
  #cache = new Map<string, Map<string, { reading: number; until: number }>>();
  #audit: {
    actor: string;
    connection: string;
    generation: number;
    event: State;
  }[] = [];

  constructor(
    private readonly members: Map<string, Member>,
    private readonly stations: Station[],
    private readonly accounts: Map<string, Account>,
    private readonly now: () => number,
  ) {
    if (process.env.NODE_ENV !== "test" || process.env.REPLIT_DEPLOYMENT)
      deny();
    for (const key of ["number", "id"] as const)
      if (new Set(stations.map((s) => s[key])).size !== stations.length) deny();
  }

  // Actor IDs stand for already authenticated sessions. Resolve membership on every action.
  station(actor: string, id: string, owner = false) {
    const m = this.members.get(actor);
    const s = this.stations.find((x) => x.id === id);
    if (
      !s ||
      !m?.active ||
      m.business !== s.business ||
      s.verifiedUntil <= this.now() ||
      (!m.owner && (owner || !m.stations.includes(id)))
    )
      deny();
    return { ...s };
  }

  #owner(actor: string, id: string) {
    const m = this.members.get(actor);
    const b = this.#bindings.get(id);
    if (!m?.active || !m.owner || !b || b.business !== m.business) deny();
    return b;
  }

  #grant(a: Account, s: Station) {
    const matching = a.grants.filter(
      (g) => g.number === s.number && g.analyzer === s.analyzer,
    );
    if (
      matching.length !== 1 ||
      a.business !== s.business ||
      a.permitUntil <= this.now() ||
      a.expires <= this.now() ||
      s.verifiedUntil <= this.now()
    )
      deny();
    return matching[0];
  }

  // Synthetic activation and compare-and-swap rotation. A replacement must verify
  // the complete assignment. Grant set changes need a separate operator review.
  async connect(
    actor: string,
    ids: string[],
    candidate: string,
    replace?: { id: string; generation: number },
  ) {
    const requested = [...ids].sort();
    const prior = replace && this.#owner(actor, replace.id);
    if (
      !requested.length ||
      new Set(requested).size !== requested.length ||
      (prior &&
        (prior.generation !== replace?.generation ||
          JSON.stringify(prior.stations.map((s) => s.id)) !==
            JSON.stringify(requested)))
    )
      deny();
    const stations = requested.map((id) => this.station(actor, id, true));
    const account = this.accounts.get(candidate);
    if (!account || stations[0].business === "quick-pass") deny();
    for (const station of stations) {
      const grant = this.#grant(account, station);
      // The production verifier always receives an explicit test transport here.
      // Discard provider error text, station labels and cookies on every outcome.
      const result = await verifyGcafStationConnection({
        username: "fixture",
        password: candidate,
        stationNumber: station.number,
        analyzer: station.analyzer,
        transport: createGcafTestProviderTransport({
          stationNumber: grant.number,
          analyzer: grant.analyzer,
          stationName: "Fixture",
          scenario: "success",
          attemptScopeKey: randomUUID(),
        }),
      });
      if (
        !result.ok ||
        result.verified.stationNumber !== station.number ||
        result.verified.analyzer !== station.analyzer
      )
        deny();
    }
    // Recheck after I/O. Never publish just the first successful station.
    if (replace && this.#owner(actor, replace.id) !== prior) deny();
    if (this.accounts.get(candidate) !== account) deny();
    for (const s of stations) {
      const current = this.station(actor, s.id, true);
      if (
        current.business !== s.business ||
        current.number !== s.number ||
        current.analyzer !== s.analyzer
      )
        deny();
      this.#grant(account, current);
      for (const binding of this.#bindings.values())
        if (binding !== prior && binding.stations.some((x) => x.id === s.id))
          deny();
    }
    const id = replace?.id ?? randomUUID();
    const handle = randomUUID();
    this.#vault.set(handle, candidate);
    this.#publish(actor, id, {
      business: account.business,
      stations,
      generation: (prior?.generation ?? 0) + 1,
      state: "active",
      handle,
    });
    return this.status(actor, id);
  }

  #publish(actor: string, id: string, next: Binding) {
    const previous = this.#bindings.get(id);
    if (previous?.handle) this.#vault.delete(previous.handle);
    this.#sessions.delete(id);
    this.#cache.delete(id);
    this.#bindings.set(id, next);
    this.#audit.push({
      actor,
      connection: id,
      generation: next.generation,
      event: next.state,
    });
  }

  disconnect(actor: string, id: string, generation: number) {
    const b = this.#owner(actor, id);
    if (generation !== b.generation) deny();
    this.#publish(actor, id, {
      ...b,
      state: "disconnected",
      handle: undefined,
      generation: generation + 1,
    });
  }

  #account(id: string, b: Binding) {
    const token = b.handle && this.#vault.get(b.handle);
    const account = token ? this.accounts.get(token) : undefined;
    try {
      if (!account) deny();
      for (const s of b.stations) {
        const current = this.stations.find((x) => x.id === s.id);
        if (
          !current ||
          current.number !== s.number ||
          current.analyzer !== s.analyzer ||
          current.business !== b.business
        )
          deny();
        this.#grant(account, current);
      }
      return account;
    } catch {
      this.#publish("worker", id, {
        ...b,
        generation: b.generation + 1,
        handle: undefined,
        state: account && account.expires <= this.now() ? "expired" : "revoked",
      });
      deny();
    }
  }

  status(actor: string, id: string) {
    const b = this.#owner(actor, id);
    if (b.state === "active") {
      try {
        this.#account(id, b);
      } catch {
        /* expiry published a safe status */
      }
    }
    const { generation, state, stations } = this.#owner(actor, id);
    return { id, generation, state, stations: stations.map((s) => s.id) };
  }

  authorizeWork(actor: string, station: string, kind: Kind) {
    return this.station(actor, station, kind !== "performance");
  }

  ticket(actor: string, id: string, station: string, kind: Kind): Target {
    const s = this.authorizeWork(actor, station, kind);
    const b = this.#bindings.get(id);
    if (
      !b ||
      b.business !== s.business ||
      b.state !== "active" ||
      !b.stations.some((x) => x.id === s.id) ||
      (kind === "certificates" && !s.certificates)
    )
      deny();
    this.#account(id, b);
    const t = Object.freeze({
      business: s.business,
      station,
      connection: id,
      generation: b.generation,
      kind,
    });
    this.#tickets.set(t, actor);
    return t;
  }

  #resolve(t: Target) {
    const actor = this.#tickets.get(t);
    const b = this.#bindings.get(t.connection);
    if (
      !actor ||
      !b ||
      b.business !== t.business ||
      b.state !== "active" ||
      b.generation !== t.generation
    )
      deny();
    const s = this.authorizeWork(actor, t.station, t.kind);
    if (
      s.business !== t.business ||
      (t.kind === "certificates" && !s.certificates)
    )
      deny();
    const a = this.#account(t.connection, b);
    return this.#grant(a, s);
  }

  // Worker-only. Session IDs stay inside the synthetic provider boundary.
  start(t: Target) {
    const grant = this.#resolve(t);
    const sessions =
      this.#sessions.get(t.connection) ??
      new Map<string, { id: string; until: number }>();
    this.#sessions.set(t.connection, sessions);
    if ((sessions.get(t.station)?.until ?? 0) <= this.now())
      sessions.set(t.station, { id: randomUUID(), until: this.now() + 10 });
    const session = sessions.get(t.station)!;
    const reading = grant.reading;
    return () => {
      this.#resolve(t);
      if (
        this.#sessions.get(t.connection)?.get(t.station)?.id !== session.id ||
        session.until <= this.now()
      )
        deny();
      const cache =
        this.#cache.get(t.connection) ??
        new Map<string, { reading: number; until: number }>();
      cache.set(JSON.stringify([t.station, t.kind]), {
        reading,
        until: this.now() + 5,
      });
      this.#cache.set(t.connection, cache);
    };
  }

  cached(actor: string, id: string, station: string, kind: Kind) {
    this.ticket(actor, id, station, kind);
    const entry = this.#cache.get(id)?.get(JSON.stringify([station, kind]));
    return entry && entry.until > this.now() ? entry.reading : undefined;
  }
}
