import { systemDb } from "../src/lib/system-db";
import {
  projectAttribution,
  verifyAttribution,
  compareProjection,
  projectMemberships,
  highWaterMark,
} from "../src/modules/identity/backfill";

async function main() {
  const through = process.env.IDENTITY_THROUGH_ID ?? (await highWaterMark());
  let cursor: string | null = process.env.IDENTITY_AFTER_ID ?? "",
    unresolved = 0,
    inserted = 0;
  do {
    const batch = await projectMemberships(cursor, 100, through);
    inserted += batch.inserted;
    unresolved += batch.unresolved;
    cursor = batch.next;
    console.info({ through, cursor });
  } while (cursor);
  if (process.env.QP_OPERATIONS === "1") {
    let added = 0;
    for (
      let n = await projectAttribution();
      n > 0;
      n = await projectAttribution()
    )
      added += n;
    const unlinked = await verifyAttribution();
    console.info({ added, unlinked });
    if (unlinked) process.exitCode = 2;
  }
  const { profiles, stations, review } = await compareProjection();
  console.info({ inserted, unresolved, profiles, stations, review });
  if (unresolved || profiles || stations || review) process.exitCode = 2;
}
main()
  .catch(() => {
    console.error(
      "Isolated membership comparison failed. Check the test target and privileges.",
    );
    process.exitCode = 1;
  })
  .finally(() => systemDb.$disconnect());
