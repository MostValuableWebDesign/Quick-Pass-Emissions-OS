import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { fixture } from "./fixture";
import { previewCsv } from "./manual";
import { parseCsv } from "@/modules/station/history/parser";
import { normalizeInspection } from "@/modules/station/history/rules";
import { digest } from "@/modules/station/report";

beforeEach(() =>
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("Network forbidden");
    }),
  ),
);
afterEach(() => {
  const network = globalThis.fetch;
  vi.unstubAllGlobals();
  expect(network).not.toHaveBeenCalled();
});
const denied = "Connection unavailable";

describe("provider and owner are separate authorities", () => {
  it("verifies two accounts and scopes sessions, cache, status and certificate reads", async () => {
    const { broker, connectA, connectB, a, b } = fixture();
    const [x, y] = await Promise.all([connectA(), connectB()]);
    expect(x.stations).toEqual(["north", "south"]);
    expect(y.stations).toEqual(["east"]);
    expect(x.id).not.toBe(y.id);
    const t = broker.ticket("alice", x.id, "north", "vir");
    const finish = broker.start(t);
    broker.start(broker.ticket("manager", x.id, "south", "performance"))();
    broker.start(broker.ticket("bob", y.id, "east", "vir"))();
    finish();
    expect(broker.cached("alice", x.id, "north", "vir")).toBe(10);
    expect(broker.cached("manager", x.id, "south", "performance")).toBe(11);
    expect(broker.cached("bob", y.id, "east", "vir")).toBe(20);
    expect(
      broker.cached("alice", x.id, "north", "performance"),
    ).toBeUndefined();
    expect(() => broker.ticket("alice", x.id, "south", "certificates")).toThrow(
      denied,
    );
    expect(() =>
      broker.cached("manager", x.id, "north", "performance"),
    ).toThrow(denied);
    expect(() => broker.status("manager", x.id)).toThrow(denied);
    for (const credential of [a, b])
      expect(JSON.stringify([x, y, t])).not.toContain(credential);
  });
  it("checks the initiating grant again at dispatch and commit and expires cached results", async () => {
    const { broker, connectA, members, at, jobs } = fixture();
    const x = await connectA();
    expect(() => broker.ticket("manager", x.id, "south", "vir")).toThrow(
      denied,
    );
    const t = broker.ticket("manager", x.id, "south", "performance");
    const pending = broker.start(t);
    broker.start(t)();
    const job = jobs.enqueue("manager", x.id, "south", "performance", "today");
    members.get("manager")!.stations = [];
    expect(pending).toThrow(denied);
    jobs.step();
    expect(jobs.progress("alice", job).state).toBe("stopped");
    expect(broker.cached("alice", x.id, "south", "performance")).toBe(11);
    at(5);
    expect(
      broker.cached("alice", x.id, "south", "performance"),
    ).toBeUndefined();
  });
  it("rejects cross-business credential use, replacement, direct status, fabricated jobs and disconnect", async () => {
    const { broker, connectA, connectB, a, b } = fixture();
    const x = await connectA();
    await expect(broker.connect("bob", ["east"], a)).rejects.toThrow(denied);
    await expect(broker.connect("alice", ["east"], b)).rejects.toThrow(denied);
    await expect(broker.connect("manager", ["south"], a)).rejects.toThrow(
      denied,
    );
    const y = await connectB();
    await expect(broker.connect("bob", ["east"], b, x)).rejects.toThrow(denied);
    expect(() => broker.status("bob", x.id)).toThrow(denied);
    expect(() => broker.cached("bob", x.id, "east", "vir")).toThrow(denied);
    expect(() => broker.disconnect("bob", x.id, x.generation)).toThrow(denied);
    const t = broker.ticket("bob", y.id, "east", "scheduled");
    expect(() => broker.start({ ...t, connection: x.id })).toThrow(denied);
    expect(broker.status("alice", x.id)).toEqual(x);
  });
  it("rejects an unverified claim, missing provider permit, invalid login and wrong analyzer without partial activation", async () => {
    const { broker, connectA, accounts, a, stations, issue } = fixture();
    const account = accounts.get(a)!;
    stations[0].verifiedUntil = 0;
    await expect(connectA()).rejects.toThrow(denied);
    stations[0].verifiedUntil = 100;
    account.permitUntil = 0;
    await expect(connectA()).rejects.toThrow(denied);
    account.permitUntil = 100;
    accounts.set("invalid", account);
    await expect(broker.connect("alice", ["north"], "invalid")).rejects.toThrow(
      denied,
    );
    account.grants[1].analyzer = "WRONG";
    await expect(connectA()).rejects.toThrow(denied);
    account.grants[1].analyzer = "A2";
    account.grants.push(account.grants[0]);
    await expect(connectA()).rejects.toThrow(denied);
    account.grants.pop();
    expect((await connectA()).state).toBe("active");
    await expect(
      broker.connect("legacy", ["original"], issue("quick-pass", 99)),
    ).rejects.toThrow(denied);
  });
  it("atomically rotates a verified candidate and discards stale sessions and late responses", async () => {
    const { broker, connectA, connectB, replacement, b } = fixture();
    const x = await connectA(),
      y = await connectB();
    const t = broker.ticket("alice", x.id, "north", "performance");
    broker.start(t)();
    const pending = broker.start(t);
    const unaffected = broker.start(
      broker.ticket("bob", y.id, "east", "performance"),
    );
    await expect(broker.connect("alice", x.stations, b, x)).rejects.toThrow(
      denied,
    );
    expect(broker.cached("alice", x.id, "north", "performance")).toBe(10);
    const next = await broker.connect("alice", x.stations, replacement, x);
    expect(next.generation).toBe(2);
    expect(pending).toThrow(denied);
    expect(() => broker.start(t)).toThrow(denied);
    expect(() => broker.disconnect("alice", x.id, 1)).toThrow(denied);
    expect(
      broker.cached("alice", x.id, "north", "performance"),
    ).toBeUndefined();
    broker.start(broker.ticket("alice", x.id, "north", "performance"))();
    expect(broker.cached("alice", x.id, "north", "performance")).toBe(30);
    broker.disconnect("alice", x.id, 2);
    expect(() => broker.ticket("alice", x.id, "north", "vir")).toThrow(denied);
    unaffected();
    expect(broker.cached("bob", y.id, "east", "performance")).toBe(20);
    const off = broker.status("alice", x.id);
    expect(off.state).toBe("disconnected");
    expect(
      (await broker.connect("alice", x.stations, replacement, off)).generation,
    ).toBe(4);
    expect(broker.status("bob", y.id)).toEqual(y);
  });
  it("fences simultaneous replacements and rechecks membership after verification", async () => {
    const { broker, connectA, replacement, members } = fixture();
    const x = await connectA();
    const replace = () => broker.connect("alice", x.stations, replacement, x);
    const results = await Promise.allSettled([replace(), replace()]);
    expect(results.map((r) => r.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const current = broker.status("alice", x.id);
    const pending = broker.connect("alice", x.stations, replacement, current);
    members.get("alice")!.active = false;
    await expect(pending).rejects.toThrow(denied);
  });
  it("halts only the affected connection on expiry and grant loss", async () => {
    const { broker, accounts, a, at, connectA, connectB, replacement } =
      fixture();
    accounts.get(a)!.expires = 2;
    const x = await connectA(),
      y = await connectB();
    const late = broker.start(broker.ticket("alice", x.id, "north", "vir"));
    at(2);
    expect(late).toThrow(denied);
    const expired = broker.status("alice", x.id);
    expect(expired.state).toBe("expired");
    await broker.connect("alice", x.stations, replacement, expired);
    accounts.get(replacement)!.grants.pop();
    expect(broker.status("alice", x.id).state).toBe("revoked");
    expect(broker.status("bob", y.id)).toEqual(y);
  });
});

describe("bounded work and resumable windows", () => {
  it("coalesces triggers, reserves lane capacity and shares dispatch across businesses", async () => {
    const { connectA, connectB, at, jobs } = fixture();
    const x = await connectA(),
      y = await connectB();
    const backfill = (n: number) =>
      jobs.enqueue("alice", x.id, "north", "vir", String(n), 10000);
    const first = backfill(0);
    for (let i = 1; i < 4; i++) backfill(i);
    expect(() => backfill(4)).toThrow("Lane full");
    const urgent = jobs.enqueue(
      "alice",
      x.id,
      "north",
      "certificates",
      "balance",
    );
    const scheduled = () =>
      jobs.enqueue("bob", y.id, "east", "scheduled", "tick");
    const second = scheduled();
    expect(scheduled()).toBe(second);
    expect(jobs.step()).toBe(first);
    expect(jobs.step()).toBeUndefined();
    at(1);
    expect(jobs.step()).toBe(second);
    at(2);
    expect(jobs.step()).toBe(urgent);
    at(3);
    expect(jobs.step()).toBeUndefined();
    expect(jobs.progress("alice", first).cursor).toBe(1);
    expect(jobs.progress("bob", second).state).toBe("done");
    expect(() => jobs.progress("bob", first)).toThrow(denied);
  });
  it("honors connection cooldown while another business finishes and resumes the failed page once", async () => {
    const { connectA, connectB, jobs, at } = fixture();
    const x = await connectA(),
      y = await connectB();
    const job = jobs.enqueue("alice", x.id, "south", "vir", "period", 2);
    jobs.step();
    at(6);
    jobs.step({ retryAfter: 20 });
    expect(jobs.progress("alice", job)).toMatchObject({
      after: 26,
      failures: 1,
      cursor: 1,
    });
    const other = jobs.enqueue("bob", y.id, "east", "performance", "period");
    at(7);
    expect(jobs.step()).toBe(other);
    at(25);
    expect(jobs.step()).toBeUndefined();
    at(26);
    expect(jobs.step()).toBe(job);
    expect(jobs.progress("alice", job)).toMatchObject({
      state: "done",
      cursor: 2,
      failures: 0,
    });
    expect(jobs.enqueue("alice", x.id, "south", "vir", "period", 2)).toBe(job);
    at(40);
    expect(jobs.step()).toBeUndefined();
  });
  it("caps transient retries and blocks obsolete jobs after a disconnect", async () => {
    const { broker, connectA, jobs, at } = fixture();
    const x = await connectA();
    const job = jobs.enqueue("alice", x.id, "south", "vir", "period", 2);
    for (const time of [0, 8, 24]) {
      at(time);
      expect(jobs.step("timeout")).toBe(job);
    }
    expect(jobs.progress("alice", job).state).toBe("review");
    const obsolete = jobs.enqueue("alice", x.id, "north", "scheduled", "tick");
    broker.disconnect("alice", x.id, x.generation);
    at(40);
    jobs.step();
    expect(jobs.progress("alice", obsolete).state).toBe("stopped");
  });
});

describe("manual review without connected accounts", () => {
  const header = "Station ID,Inspection ID,Test Date,Result,VIN\n";
  const row = "GA100001,001,2026-01-02,Pass,1HGCM82633A004352";
  const period = { start: "2026-01-01", end: "2026-01-31", reported: 1 };
  it("separates duplicate evidence, conflicts, missing IDs and incomplete totals", () => {
    const { broker, accounts } = fixture();
    accounts.clear();
    const preview = (body: string) =>
      previewCsv(broker, "alice", "north", period, header + body, new Map());
    expect(preview(row).coverage).toBe("awaiting-review");
    expect(
      preview(
        [
          row,
          row,
          row.replace("Pass", "Fail"),
          row.replace(",001,", ",,"),
        ].join("\n"),
      ),
    ).toMatchObject({
      coverage: "partial",
      outcomes: ["candidate", "duplicate", "conflict", "review"],
    });
    expect(() => preview(row.replace("GA100001", "GA200001"))).toThrow();
    expect(() => preview(row.replace("01-02", "02-02"))).toThrow();
    expect(() =>
      previewCsv(broker, "bob", "north", period, header + row, new Map()),
    ).toThrow(denied);
  });
  it("checks existing canonical evidence only inside the matching station", () => {
    const { broker } = fixture();
    const existing = normalizeInspection(
      parseCsv(header + row)[0],
      digest("GA100001"),
      "CSV",
    );
    const prior = new Map([
      [JSON.stringify(["alpha", "north", "001"]), existing.signature],
    ]);
    expect(
      previewCsv(broker, "alice", "north", period, header + row, prior)
        .outcomes,
    ).toEqual(["duplicate"]);
    expect(
      previewCsv(
        broker,
        "bob",
        "east",
        period,
        header + row.replace("GA100001", "GA200001"),
        prior,
      ).outcomes,
    ).toEqual(["candidate"]);
    expect(prior.size).toBe(1);
  });
});
