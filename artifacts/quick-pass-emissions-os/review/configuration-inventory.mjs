// Run from the application root. Only tracked paths and line numbers leave this process.
// Stable scope excludes this review, tests, historical copies and dependency files.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const prefix = "artifacts/quick-pass-emissions-os/";
const rules = {
  identity:
    /quick[_ -]?pass|isQuickPass|isManaged|managedBusiness|environmentIntegrations|ownsConnections|GA_STATION_ID|SINGLETON_IDS|singletonId\(|(?:id|entityId)\s*:\s*["\x27](?:business|certificates|monthly|certificate-alerts|daily|personal)["\x27]|\b(?:GA|HT)\d{5,}\b|CERTIFICATE_(?:STATION|ANALYZER)|(?:businessId|stationId|stationHash)\s*[:=]+\s*["']/i,
  brand:
    /quick.?pass|qpemissions|\bQP\b|invoice[- ]dealerships|brandTheme|wordmark|issuerProfile|masthead|invoiceBrand|companyLogo|\bConyers\b/i,
  contact:
    /[\w.+-]+@[\w-]+\.[a-z]{2,}|(?:\+1[-. ]?)?\(?\d{3}\)?[. -]\d{3}[. -]\d{4}|defaultRecipient|recipientEmail|replyTo|fromAddress/i,
  exceptions:
    /(?:name|inspector|employeeId|assignee)(?:\.trim\(\))?(?:\.toLowerCase\(\))?\s*(?:[!=]==?|:)\s*["'][^"']+["']|legacyEmployee|pay guide|mondayCents|grass.?cut|staffingPolicy|aliases:/i,
  money:
    /\$\s*\d+(?:\.\d+)?|\b(?:1_?500|2_?000)\b|TEST_PRICE_CENTS|defaultRateCents|dealerRateCents|(?:price|daily|rate|fee|amount|cost|commission|wage)\w*Cents\s*(?:[=?:]|\?\?)\s*\d/i,
  pay: /COMMISSION_(?:THRESHOLD|RATE)|commissionCents\(|volumeIncreaseCents|(?:commission|payday|payroll|wage|compensation|per car|paid tests|daily rate).{0,58}\d|\d.{0,36}(?:per test|per car|commission|payday)|LOW_VOLUME_PAID_TEST_THRESHOLD/i,
  billing:
    /INVOICE_DUE|invoicePrefix|invoiceNumber\(|\bQP[-"']|net[ -]?\d+|termsDays|termsReference|STANDARD_DEALERSHIP|dealerTaxBps|taxBps:\s*\d|dueDate:\s*addDays|lateFee|paymentTerms/i,
  stock:
    /CERTIFICATE_(?:THRESHOLD|WARNING|BALANCE|MONITOR|PORTAL_SCOPE)|DEFAULT_CERTIFICATE|reorder(?:Point|Level|Threshold)|lowBalance|certificateThreshold|lowStock/i,
  clock:
    /(?:^|[^\dT:])(?:[01]?\d|2[0-3]):[0-5]\d\b|\b\d{1,2}\s?(?:AM|PM)\b|America\/New_York|cron:|federalHolidays|monthlyBillingPeriod|operating(Days|Hours)|(?:scheduled|weekday|dayOfWeek|hour|intervalMinutes|holiday|closingTime).{0,32}\d|first business day/i,
  provider:
    /(?:process\.env|env\.|secret\(|getenv\(|requireEnv\(|setting\(|configured\().{0,12}(?:GA_|GCAF|GEORGIA_|COLLECTIONS_|GEOAPIFY|AI_INTEGRATIONS_|INVITE_|BUSINESS_|BOOTSTRAP_|RECOVERY_|STRIPE|GOOGLE|GMAIL|RESEND|SEAM|TWILIO|STATION|CERTIFICATE|OWNER_|SMTP|INVOICE|PAYROLL|CAMERA|DOOR|EMAIL|ANALYZER|META_|OPENAI)|https?:\/\/(?!localhost|127\.0\.0\.1|www\.w3\.org)[a-z0-9.-]+|SharedGcafCredential|managedConnection|requireManaged/i,
  retired: /car.?wash|bay.?rental|detailing|chemical.?monitor/i,
  feature:
    /featureRevision|BUSINESS_FEATURE_KEYS|features?\.(?:payrollTracking|employeeManagement|staffScheduling|commissions|staffingAlerts|inspectorCertification|dealershipBilling|marketing|dailyOwnerEmail|inbox|cameraViewing|doorAccess|tagRenewal)|featureFor\(|selectedOptionalFeatures|setupRequired|featureDefaults|optionalFeatures/i,
};
function bucket(path) {
  if (
    /^(?:\.migration-backup|\.agents)\//.test(path) ||
    (path.startsWith(prefix) &&
      /^(?:tests|review|__tests__)\//.test(path.slice(prefix.length)))
  )
    return;
  if (!path.startsWith(prefix)) {
    if (path.startsWith("artifacts/mockup-sandbox/")) return "mockup";
    if (
      /^(?:\.replit|lib\/|scripts\/|artifacts\/api-server\/|package\.json)/.test(
        path,
      )
    )
      return "platform";
    return;
  }
  const relative = path.slice(prefix.length);
  if (relative.startsWith("public/")) return "asset";
  if (relative.startsWith("prisma/migrations/")) return "history";
  if (relative.startsWith("prisma/")) return "schema";
  if (relative.startsWith("src/")) return "runtime";
  if (relative.startsWith("scripts/"))
    return /fixture|browser|e2e|seed|rehearsal|identity-preview|\.test\./.test(
      relative,
    )
      ? "support"
      : "script";
  if (
    /^\.env\.example$|^\.replit-artifact\/|^[^/]*\.(?:[cm]?[jt]s|json)$/.test(
      relative,
    )
  )
    return "platform";
}
const files = execFileSync("git", ["ls-files", "-z"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean)
  .sort();
const counts = {};
const output = ["scope\tpath\tcategory and matching lines"];
for (const file of files) {
  const scope = bucket(file);
  if (!scope) continue;
  const stat = (counts[scope] ??= { files: 0, matched: 0 });
  stat.files++;
  const bytes = readFileSync(resolve(root, file));
  const lines = bytes.includes(0) ? [] : bytes.toString("utf8").split(/\r?\n/);
  const hits = [];
  for (const [key, rule] of Object.entries(rules)) {
    const lineNumbers = [];
    for (let i = 0; i < lines.length; i++)
      if (rule.test(lines[i])) lineNumbers.push(i + 1);
    if (lineNumbers.length) hits.push(key + "=" + lineNumbers.join(","));
  }
  if (scope === "asset") hits.push("asset-review");
  if (!hits.length) continue;
  stat.matched++;
  output.push(
    [
      scope,
      file.startsWith(prefix) ? file.slice(prefix.length) : "../../" + file,
      hits.join(" "),
    ].join("\t"),
  );
}
const target = new URL("./configuration-hits.tsv", import.meta.url);
const report = output.join("\n") + "\n";
console.log(counts);
if (process.argv[2] === "--write") writeFileSync(target, report);
else if (report !== readFileSync(target, "utf8"))
  throw Error("Re-run with --write and review changed candidates");
