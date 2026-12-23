import { setTimeout as sleep } from "node:timers/promises";
import { dispatchDigests } from "../src/modules/configuration/worker";
import { systemDb } from "../src/lib/system-db";
import { syntheticEnabled } from "../src/modules/gcaf/independent/boundary";
import { workerStep, dispatchDue } from "../src/modules/gcaf/retrieval/worker";

async function main() {
  const lane = process.argv[2];
  if (!syntheticEnabled() || !["daily", "history"].includes(lane))
    throw Error("Explicit synthetic lane required");
  let finished = false;
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => {
      finished = true;
    });
  let nextTick = 0;
  do {
    if (lane === "daily" && Date.now() >= nextTick) {
      await dispatchDue();
      await dispatchDigests().catch(() =>
        console.error(
          "Isolated digest check failed. Will retry on the next tick.",
        ),
      );
      nextTick = Date.now() + 30000;
    }
    const state = await workerStep(lane === "daily" ? "daily" : "history");
    if (process.argv.includes("--once")) return;
    await sleep(state === "IDLE" ? 1000 : 100);
  } while (!finished);
}
main()
  .catch(() => {
    console.error(
      "Isolated worker stopped. Check fixture settings and database health.",
    );
    process.exitCode = 1;
  })
  .finally(() => systemDb.$disconnect());
