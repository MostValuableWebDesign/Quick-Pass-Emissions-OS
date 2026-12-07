import type { dashboardSnapshot } from "../dashboard/service";
import { retiredWashPath } from "@/lib/product-scope";
export type DailySnapshot = Awaited<ReturnType<typeof dashboardSnapshot>>;
const usd = (n: number | null) =>
  n === null
    ? "Unavailable — incomplete inputs"
    : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n / 100);
export const escapeEmail = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

const emailPalette = {
  navy: "#00345b",
  blue: "#0078bd",
  link: "#005a8d",
  background: "#f8fafc",
  surface: "#ffffff",
  text: "#343b3f",
  muted: "#586166",
  line: "#d8e2eb",
  soft: "#f5f8fb",
};

export function renderOwnerEmail(snapshot: DailySnapshot, generatedAt: Date, reportUrl?: string) {
  const businessName =
    typeof snapshot.businessName === "string" && snapshot.businessName.trim()
      ? snapshot.businessName.trim()
      : "Emissions OS";
  const features = snapshot.features ?? {
    employeeManagement: false,
    staffScheduling: false,
    payrollTracking: false,
    commissions: false,
    staffingAlerts: false,
    inspectorCertification: false,
    dealershipBilling: false,
    tagRenewal: false,
    cameraViewing: false,
    doorAccess: false,
    marketing: false,
    inbox: false,
    dailyOwnerEmail: false,
  };
  // Queued historical snapshots can predate retirement. Suppress wash notices on
  // future deliveries without rewriting saved reports or inventing split receipts.
  const s = {
    ...snapshot,
    businessName,
    features,
    attention: snapshot.attention.filter((item) => {
      const path = item.href.split("?")[0];
      if (
        !features.dealershipBilling &&
        (path === "/invoices" ||
          path.startsWith("/invoices/") ||
          path === "/dealerships" ||
          path.startsWith("/dealerships/") ||
          /dealer|invoice/i.test(`${item.id} ${item.title}`))
      )
        return false;
      if (
        !features.payrollTracking &&
        (path === "/payroll" || path.startsWith("/payroll/") || item.id.startsWith("payroll:"))
      )
        return false;
      if (!features.commissions && /commission/i.test(`${item.id} ${item.title}`)) return false;
      return (
        !retiredWashPath(item.href) &&
        !item.id.startsWith("rental:") &&
        (!item.id.startsWith("stock:") || item.id === "stock:certificates")
      );
    }),
  };
  const subject = `${s.businessName} — Daily owner summary · ${s.today}`;
  const forecast = s.attention.find(
    (item) => item.id.startsWith("certificate-stock:") && item.title === "May run out soon",
  );
  const otherAttention = s.attention.filter((item) => item !== forecast);
  const certificateUrl = reportUrl
    ? new URL("/certificates#portal", reportUrl).href
    : "/certificates#portal";
  const sections: { title: string; lines: string[] }[] = [
    {
      title: "Business snapshot",
      lines: [
        `Business: ${s.businessName}`,
        ...(s.demo ? ["DEMO DATA PRESENT — do not treat sample records as business facts."] : []),
        `Tests performed: ${s.tests.performed ?? "Unavailable — no imported station coverage"}`,
        ...(s.features.commissions
          ? [
              `Commission-eligible tests: ${s.tests.performed === null ? "Unavailable" : s.tests.eligible}; awaiting review: ${s.tests.performed === null ? "Unavailable" : s.tests.awaitingReview}`,
            ]
          : []),
        ...(s.features.employeeManagement
          ? [
              `Approved employee test counts: ${s.tests.approvedEmployeeCounts} (separate approved source)`,
            ]
          : []),
        ...(s.features.dealershipBilling
          ? [
              `Dealer invoices billed: ${usd(s.revenue.billed)}`,
              s.productScope === "EMISSIONS"
                ? `Dealership receipts recorded: ${usd(s.revenue.received)} (not all business receipts)`
                : "Dealership-only receipts are unavailable in this older saved snapshot.",
            ]
          : []),
        `Retail revenue estimate: ${usd(s.revenue.retailEstimate)}; unpriced retail tests: ${s.tests.performed === null ? "Unavailable" : s.revenue.unpricedRetail}`,
        `Other revenue estimates: ${usd(s.revenue.otherEstimates)}`,
        `Verified manual revenue: ${usd(s.revenue.verifiedManual)}; unverified manual revenue: ${usd(s.revenue.unverifiedManual)}`,
      ],
    },
    ...(s.features.payrollTracking && s.pay
      ? [
          {
            title: "Employee gross pay so far",
            lines: [
              `Base pay: ${usd(s.pay.baseCents)}${s.features.commissions ? `; commissions: ${usd(s.pay.commissionCents)}` : ""}`,
              `Gross pay: ${usd(s.pay.grossCents)}`,
              `Known base pay: ${usd(s.pay.knownBaseCents)}${s.features.commissions ? `; known commissions: ${usd(s.pay.knownCommissionCents)}` : ""} (partial when inputs are missing)`,
              ...s.pay.missing
                .slice(0, 15)
                .map((p) => `${p.name}: missing ${p.missing.join(", ")}`),
              ...(s.pay.missing.length > 15
                ? [`${s.pay.missing.length - 15} additional employees need payroll review.`]
                : []),
              ...(s.pay.employees === 0 ? ["No employee payroll records available."] : []),
            ],
          },
        ]
      : []),
    {
      title: "Needs attention — unresolved at generation",
      lines: [
        ...otherAttention
          .slice(0, 15)
          .map((a) => `${a.severity.toUpperCase()}: ${a.title} — ${a.detail}`),
        ...(otherAttention.length === 0 ? ["No configured attention items found."] : []),
        ...(otherAttention.length > 15
          ? [`${otherAttention.length - 15} additional items in the app.`]
          : []),
        ...(s.unknownInventory
          ? [`${s.unknownInventory} inventory balances or reorder settings are unavailable.`]
          : []),
      ],
    },
  ];
  if (forecast)
    sections.push({
      title: "Certificate forecast — May run out soon",
      lines: [forecast.detail, `Certificates: ${certificateUrl}`],
    });
  const captured = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(generatedAt);
  const note = `Report snapshot captured ${captured} Eastern. Later entries are not included. Missing inputs stay unavailable. Estimates, billing and receipts are separate measures; do not add them together. This is not profit or frozen accounting books.`;
  const text = [
    subject,
    note,
    ...sections.flatMap((s) => ["", s.title, ...s.lines]),
    ...(reportUrl ? ["", `Open saved report: ${reportUrl}`] : []),
  ].join("\n");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeEmail(subject)}</title></head><body style="margin:0;padding:1px;background:${emailPalette.background};color:${emailPalette.text};font-family:Arial,sans-serif"><main style="max-width:640px;margin:24px auto;padding:28px;background:${emailPalette.surface};border:1px solid ${emailPalette.line};border-top:5px solid ${emailPalette.navy}"><p style="margin:0 0 8px;color:${emailPalette.blue};font-size:12px;font-weight:bold;letter-spacing:1px">${escapeEmail(s.businessName.toUpperCase())}</p><h1 style="margin:0;color:${emailPalette.navy};font-size:25px">Daily owner summary · ${escapeEmail(s.today)}</h1><p style="margin:16px 0;color:${emailPalette.muted};font-size:13px;line-height:1.55">${escapeEmail(note)}</p>${sections.map((s) => `<h2 style="margin:28px 0 10px;padding-bottom:8px;border-bottom:1px solid ${emailPalette.line};color:${emailPalette.navy};font-size:19px">${escapeEmail(s.title)}</h2><ul style="margin:0;padding-left:22px">${s.lines.map((line) => `<li style="margin:10px 0;color:${emailPalette.text};line-height:1.5">${escapeEmail(line)}</li>`).join("")}</ul>`).join("")}${reportUrl ? `<p style="margin-top:24px;padding:14px;background:${emailPalette.soft}"><a style="color:${emailPalette.link};font-weight:bold" href="${escapeEmail(reportUrl)}">Open saved report in ${escapeEmail(s.businessName)}</a></p>` : ""}</main></body></html>`;
  return {
    subject,
    text,
    html: forecast
      ? html.replace(
          "</main>",
          `<p><a href="${escapeEmail(certificateUrl)}">Review Certificates</a></p></main>`,
        )
      : html,
  };
}
