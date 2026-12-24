import { describe, it, expect } from "vitest";
import { verifiedPrefix, type Entry } from "../review/replit-ledger";

const receipts = Array.from({ length: 75 }, (_, i) => ({
  name: "step-" + i,
  checksum: String(i),
}));
const successful = receipts.map((r, i): Entry => ({
  ...r,
  id: String(i),
  steps: 1,
  retired: false,
  succeeded: true,
  collision: false,
  fingerprint: "row-" + i,
}));
const failure: Entry = {
  ...successful[41],
  id: "failure",
  steps: 0,
  succeeded: false,
  collision: true,
};
const original = [...successful.slice(0, 41), failure];
const resumed = [
  ...successful.slice(0, 41),
  { ...failure, retired: true },
  ...successful.slice(41, 48),
];
describe("rehearsal ledger", () => {
  it("resumes only an evidenced contiguous prefix and keeps the failed attempt", () => {
    expect(verifiedPrefix(original, receipts, original)).toBe(41);
    expect(verifiedPrefix(resumed, receipts, original)).toBe(48);
  });
  it.each([
    ["missing attempt", successful],
    ["retirement without replacement", resumed.slice(0, 42)],
    [
      "different failure",
      resumed.map((r) => (r.succeeded ? r : { ...r, collision: false })),
    ],
    [
      "untouched row changed",
      resumed.map((r, i) => (i ? r : { ...r, fingerprint: "changed" })),
    ],
    ["unresolved attempt", resumed.map((r) => ({ ...r, retired: false }))],
    [
      "checksum drift",
      resumed.map((r, i) => (i === 45 ? { ...r, checksum: "drift" } : r)),
    ],
    ["gap", resumed.filter((_, i) => i !== 44)],
    ["duplicate success", [...resumed, successful[47]]],
    [
      "unexpected suffix",
      [...resumed, ...successful.slice(48), successful[74]],
    ],
  ] as const)("rejects %s", (_, entries) => {
    expect(() => verifiedPrefix([...entries], receipts, original)).toThrow();
  });
});
