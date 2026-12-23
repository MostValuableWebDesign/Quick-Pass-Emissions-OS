import { tick } from "../src/modules/subscription/worker";
import { systemDb } from "../src/lib/system-db";
async function run() {
  let cursor: string | null = "";
  do {
    const result = await tick(cursor);
    cursor = result.next;
    console.info("Subscription pass", {
      events: result.events,
      checked: result.checked,
      changed: result.changed,
      failed: result.failed,
    });
    if (result.failed) process.exitCode = 1;
  } while (cursor);
}
run()
  .catch(() => {
    console.error("Isolated subscription worker unavailable.");
    process.exitCode = 1;
  })
  .finally(() => systemDb.$disconnect());
