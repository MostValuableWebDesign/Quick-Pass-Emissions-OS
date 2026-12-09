import "dotenv/config";
import { Client } from "pg";
import { db, systemDb } from "../src/lib/db";
import { dispatchDueJobs } from "../src/modules/schedules/dispatcher";
import { briefCollectionTiming } from "../src/modules/georgia-brief/service";
import { dueEdition } from "../src/modules/georgia-brief/rules";
import { nextLocalRun } from "../src/modules/schedules/calendar";

const channel = "emissions_schedule_changed";
let wake: (() => void) | undefined;
let signalVersion = 0;
let stopping = false;
let connected = false;
const signal = () => {
  signalVersion++;
  wake?.();
};
const client = new Client({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
});
client.on("notification", signal);
client.on("error", () => {
  connected = false;
  signal();
});
for (const event of ["SIGINT", "SIGTERM"] as const)
  process.on(event, () => {
    stopping = true;
    signal();
  });

async function nextWake(now: Date) {
  const pending = { status: "PENDING" };
  const [
    workspace,
    summary,
    personal,
    owner,
    cert,
    queue,
    email,
    certificateEmail,
    payrollEmail,
    google,
    door,
    collection,
  ] = await Promise.all([
    systemDb.workspaceJobSchedule.aggregate({
      where: { enabled: true },
      _min: { nextDueAt: true },
    }),
    systemDb.summarySchedule.aggregate({ where: { active: true }, _min: { nextDueAt: true } }),
    systemDb.personalSummarySchedule.aggregate({
      where: { enabled: true },
      _min: { nextDueAt: true },
    }),
    systemDb.ownerEmailSetting.aggregate({ where: { active: true }, _min: { nextDueAt: true } }),
    systemDb.certificateAlertSchedule.aggregate({
      where: { enabled: true },
      _min: { nextDueAt: true },
    }),
    systemDb.automationJob.aggregate({ where: pending, _min: { nextAttemptAt: true } }),
    systemDb.ownerSummaryEmail.aggregate({ where: pending, _min: { nextAttemptAt: true } }),
    systemDb.certificateAlertEmail.aggregate({ where: pending, _min: { nextAttemptAt: true } }),
    systemDb.payrollWeeklyReportDelivery.aggregate({
      where: pending,
      _min: { nextAttemptAt: true },
    }),
    systemDb.googleBusinessSync.aggregate({
      where: { status: { in: ["QUEUED", "RETRY"] } },
      _min: { nextAttemptAt: true },
    }),
    systemDb.doorLock.aggregate({ _min: { nextCheckAt: true } }),
    briefCollectionTiming(),
  ]);
  const wakeAt = [
    workspace._min.nextDueAt,
    summary._min.nextDueAt,
    personal._min.nextDueAt,
    owner._min.nextDueAt,
    cert._min.nextDueAt,
    queue._min.nextAttemptAt,
    email._min.nextAttemptAt,
    certificateEmail._min.nextAttemptAt,
    payrollEmail._min.nextAttemptAt,
    google._min.nextAttemptAt,
    door._min.nextCheckAt,
  ];
  if (collection.enabled) {
    wakeAt.push(nextLocalRun(now, collection.time, [collection.weekday]));
    const edition = dueEdition(now, collection);
    if (
      edition &&
      !(
        await systemDb.georgiaBriefIssue.findUnique({
          where: { week: edition },
          select: { publishedAt: true },
        })
      )?.publishedAt
    )
      wakeAt.push(new Date(now.getTime() + 15 * 60_000));
  }
  // Fallback also discovers work after missed notifications or a pooled connection disconnect.
  const fallback = connected ? 5 * 60_000 : 30_000;
  const delays = wakeAt.flatMap((date) => (date ? [date.getTime() - now.getTime()] : []));
  const timing = Math.min(fallback, ...delays);
  return timing <= 0 ? 30_000 : timing;
}

async function main() {
  try {
    await client.connect();
    await client.query(`LISTEN ${channel}`);
    connected = true;
  } catch {
    console.warn(
      "Schedule-change notifications unavailable. The worker will recheck lightweight due indexes.",
    );
  }
  while (!stopping) {
    try {
      const result = await dispatchDueJobs();
      if (result.results.length || result.weeklyBrief.status === "published") console.log(result);
    } catch {
      console.error("Scheduled dispatch could not finish. It will recheck shortly.");
    }
    const version = signalVersion;
    const delay = await nextWake(new Date()).catch(() => 30_000);
    if (stopping || signalVersion !== version) continue;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        wake = undefined;
        resolve();
      }, delay);
      wake = () => {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      };
    });
  }
}

void main().finally(async () => {
  await Promise.allSettled([client.end(), db.$disconnect(), systemDb.$disconnect()]);
});
