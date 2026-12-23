import type { Kind, SyntheticBroker, Target } from "./connections";

// Logical ticks and page sizes are simulation inputs, never provider quota defaults.
const spacing: Record<Kind, number> = {
  vir: 6,
  performance: 3,
  certificates: 4,
  scheduled: 8,
};
type Failure = "timeout" | { retryAfter: number };
type Job = {
  target: Target;
  window: string;
  pages: number;
  cursor: number;
  failures: number;
  after: number;
  state: "pending" | "done" | "stopped" | "review";
};

export class Dispatcher {
  #jobs = new Map<string, Job>();
  #turns: string[] = [];
  #next = 0;
  #tenantReady = new Map<string, number>();
  #laneReady = new Map<string, number>();
  #connectionReady = new Map<string, number>();

  constructor(
    private broker: SyntheticBroker,
    private now: () => number,
  ) {}

  enqueue(
    actor: string,
    id: string,
    station: string,
    kind: Kind,
    window: string,
    pages = 1,
  ) {
    const target = this.broker.ticket(actor, id, station, kind);
    if (
      !Number.isSafeInteger(pages) ||
      pages < 1 ||
      pages > 10000 ||
      !window ||
      window.length > 64 ||
      (kind !== "vir" && pages !== 1)
    )
      throw Error("Invalid work");
    const key = JSON.stringify([target, window]);
    if (this.#jobs.has(key)) return key;
    const pending = [...this.#jobs.values()].filter(
      (j) =>
        j.state === "pending" &&
        j.target.business === target.business &&
        j.target.kind === kind,
    );
    if (pending.length >= 4) throw Error("Lane full");
    this.#jobs.set(key, {
      target,
      window,
      pages,
      cursor: 0,
      failures: 0,
      after: 0,
      state: "pending",
    });
    if (!this.#turns.includes(target.business))
      this.#turns.push(target.business);
    return key;
  }

  progress(actor: string, key: string) {
    const j = this.#jobs.get(key);
    if (!j) throw Error("Connection unavailable");
    const s = this.broker.authorizeWork(actor, j.target.station, j.target.kind);
    if (s.business !== j.target.business) throw Error("Connection unavailable");
    return {
      cursor: j.cursor,
      state: j.state,
      failures: j.failures,
      after: j.after,
    };
  }

  // One bounded provider page per turn. No timer, automatic retry loop or HTTP.
  step(failure?: Failure) {
    const now = this.now();
    if (now < this.#next) return;
    for (let i = 0; i < this.#turns.length; i++) {
      const business = this.#turns.shift()!;
      this.#turns.push(business);
      if ((this.#tenantReady.get(business) ?? 0) > now) continue;
      for (const [key, j] of this.#jobs) {
        const t = j.target;
        const lane = JSON.stringify([business, t.kind]);
        if (
          t.business !== business ||
          j.state !== "pending" ||
          j.after > now ||
          (this.#laneReady.get(lane) ?? 0) > now ||
          (this.#connectionReady.get(t.connection) ?? 0) > now
        )
          continue;
        this.#next = now + 1;
        this.#tenantReady.set(business, now + 2);
        this.#laneReady.set(lane, now + spacing[t.kind]);
        // Rotate the page behind siblings in the same business.
        this.#jobs.delete(key);
        this.#jobs.set(key, j);
        try {
          const commit = this.broker.start(t);
          if (failure) {
            j.failures++;
            j.after = now + 8 * 2 ** (j.failures - 1);
            if (failure !== "timeout") {
              j.after = Math.max(j.after, now + failure.retryAfter);
              this.#connectionReady.set(t.connection, j.after);
            }
            if (j.failures >= 3) j.state = "review";
          } else {
            commit();
            j.failures = 0;
            j.cursor++;
            if (j.cursor === j.pages) j.state = "done";
          }
        } catch {
          // A retired generation or lost authority cannot be retried as a new grant.
          j.state = "stopped";
        }
        return key;
      }
    }
  }
}
