// Run offline. Arguments are scenario inputs, never URLs or credentials.
// Published list rates and workload assumptions are documented in REPLIT_SAAS.md.
const supplied = process.argv.slice(2);
const options = {
  requestsPerBusiness: 52000,
  cpuSecondsPerRequest: 0.05,
  gbSecondsPerRequest: 1,
  baseGiB: 1,
  dataMultiplier: 3,
  pitrFraction: 0.25,
  snapshots: 7,
  cuHours: null,
  dollarsPerCuHour: null,
  otherMonthly: null,
};
for (const argument of supplied) {
  const [name, raw, ...extra] = argument.split("=");
  if (
    !Object.hasOwn(options, name) ||
    extra.length ||
    !raw ||
    !/^\d+(\.\d+)?$/.test(raw) ||
    !Number.isFinite(Number(raw))
  )
    throw Error("Expected a known nonnegative numeric scenario option");
  options[name] = Number(raw);
}
if ((options.cuHours === null) !== (options.dollarsPerCuHour === null))
  throw Error("Supply both database compute inputs");
const money = (n) => n.toFixed(2);
const scenarios = [
  // Replit release gate rerun on local PG16.16. Total businesses, measured incremental MiB, dedicated web alternative, worker VMs
  [1, 3.92, 35, 15],
  [10, 38.6, 35, 35],
  [50, 196.16, 50, 35],
  [100, 393.61, 50, 70],
  [500, 1968.92, 130, 150],
];
console.log(
  "Businesses | DB GiB | Web | Workers | Data + PITR | Optional snapshots | Autoscale subtotal | Dedicated subtotal | With supplied extras (Autoscale)",
);
for (const [n, mib, dedicated, workers] of scenarios) {
  const gib = options.baseGiB + (mib / 1024) * options.dataMultiplier;
  const data = gib * (0.35 + 0.2 * options.pitrFraction);
  const daily = gib * options.snapshots * 0.09;
  const units =
    18 * options.cpuSecondsPerRequest + 2 * options.gbSecondsPerRequest;
  const web = 2 + (n * options.requestsPerBusiness * (0.4 + 0.6 * units)) / 1e6;
  const metered = web + workers + data + daily;
  const fixed = dedicated + workers + data + daily;
  if (!Number.isFinite(metered + fixed))
    throw Error("Scenario exceeds numeric limits");
  const total =
    options.cuHours === null || options.otherMonthly === null
      ? "unpriced"
      : money(
          metered +
            options.cuHours * options.dollarsPerCuHour +
            options.otherMonthly,
        );
  console.log(
    [
      n,
      ...[gib, web, workers, data, daily, metered, fixed].map(money),
      total,
    ].join(" | "),
  );
}
