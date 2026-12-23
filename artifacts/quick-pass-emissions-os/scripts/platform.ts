import { bootstrap } from "@/modules/platform/accounts";
import { observe } from "@/modules/platform/monitor";
import { install } from "../review/install-platform";
import { readFileSync } from "node:fs";

async function main() {
  switch (process.argv[2]) {
    case "install":
      return install();
    case "bootstrap":
      return bootstrap(process.argv[3], process.argv[4]);
    case "observe":
      return observe(JSON.parse(readFileSync(0, "utf8")));
    default:
      throw Error();
  }
}
main().catch(() => {
  console.error(
    "Isolated platform operation declined. Check the target, role and inputs.",
  );
  process.exitCode = 1;
});
