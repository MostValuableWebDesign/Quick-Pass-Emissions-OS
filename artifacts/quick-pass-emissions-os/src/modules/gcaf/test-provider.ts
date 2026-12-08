import { previewProvisioningEnabled } from "@/modules/setup/provisioning-access";
import { BusinessError } from "../phase2";

export const GCAF_TEST_SCENARIOS = [
  {
    value: "success",
    label: "Successful verification & sample data",
    detail: "Verifies station + analyzer, imports 42 certificates and sample inspections.",
  },
  {
    value: "empty_report",
    label: "Verified zero balance & empty report",
    detail: "Verifies station + analyzer, imports 0 certificates and a verified empty report.",
  },
  {
    value: "wrong_station",
    label: "Wrong station on GCAF account",
    detail: "Login succeeds, but the portal lists a different station than the one entered.",
  },
  {
    value: "failed_verification",
    label: "Invalid GCAF credentials",
    detail: "Portal login is rejected before any data import runs.",
  },
  {
    value: "failed_certificate_import",
    label: "Certificate balance import fails",
    detail: "Station verifies and inspections import, but certificate balance lookup fails.",
  },
  {
    value: "failed_inspection_import",
    label: "Inspection period import fails",
    detail: "Station verifies and certificate balance imports, but inspection report lookup fails.",
  },
  {
    value: "fail_cert_once",
    label: "Certificate import fails once, then succeeds on retry",
    detail: "First certificate check fails; retrying the failed part succeeds without duplicates.",
  },
  {
    value: "fail_insp_once",
    label: "Inspection import fails once, then succeeds on retry",
    detail: "First inspection import fails; retrying the failed part succeeds without duplicates.",
  },
] as const;

export type GcafTestScenario = (typeof GCAF_TEST_SCENARIOS)[number]["value"];

export function isGcafTestScenario(value: unknown): value is GcafTestScenario {
  return (
    typeof value === "string" && GCAF_TEST_SCENARIOS.some((scenario) => scenario.value === value)
  );
}

// Track one-shot failure attempts per stationHash in preview/test memory.
const globalAttempts = globalThis as unknown as {
  gcafTestProviderAttempts?: Map<string, number>;
};
const attempts =
  globalAttempts.gcafTestProviderAttempts ??
  (globalAttempts.gcafTestProviderAttempts = new Map<string, number>());

export function resetGcafTestProviderAttempts(key?: string) {
  if (key) {
    for (const k of attempts.keys()) if (k.startsWith(key)) attempts.delete(k);
  } else {
    attempts.clear();
  }
}

function nextAttempt(key: string) {
  const count = (attempts.get(key) ?? 0) + 1;
  attempts.set(key, count);
  return count;
}

function formatPortalDate(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
}

function parsePortalDate(mdy: string) {
  const [m, d, y] = mdy.split("/");
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

const REPORT_FIELDS = [
  "txtWaiverDateStart",
  "txtWaiverDateEnd",
  "txtStationId",
  "txtVin",
  "txtCertNumber",
  "txtLicNo",
  "txtWaiverRecordNumber",
];

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Preview-only deterministic transport implementing the same gadashboard.com HTTP endpoints
 * consumed by PortalSession, portalLogin, fetchCertificateBalance, portalRangeDays, and
 * fetchCertificateOrderHistory. Never enabled in production.
 */
export function createGcafTestProviderTransport(options: {
  stationNumber: string;
  stationName: string;
  analyzer: string;
  scenario: GcafTestScenario;
  attemptScopeKey: string;
}): typeof fetch {
  if (!previewProvisioningEnabled()) {
    throw new BusinessError("Preview test provider is not available in production.");
  }
  const stationNumber = options.stationNumber.trim().toUpperCase();
  const analyzer = options.analyzer.trim().toUpperCase();
  const stationLabel = `${stationNumber} - ${options.stationName.trim().toUpperCase()}`;
  const wrongStationLabel = "GA999999 - OTHER EMISSIONS STATION LLC";
  const stationValue = "88101";
  const analyzerValue = "99202";
  const scenario = options.scenario;

  const sessionState = {
    loggedIn: false,
    lastSearchStart: "",
    lastSearchEnd: "",
    lastSearchStation: "",
  };

  const loginHtml = `<form action="./Login.aspx"><input name="__VIEWSTATE" type="hidden" value="+preview/">
    <input name="Login1$UserName"><input type="password" name="Login1$Password"></form>`;

  function purchasingHtml(selectedStationValue: string) {
    const stationOption =
      scenario === "wrong_station"
        ? `<option value="77001">${escapeHtml(wrongStationLabel)}</option>`
        : `<option value="${stationValue}"${selectedStationValue === stationValue ? " selected" : ""}>${escapeHtml(stationLabel)}</option>`;
    const analyzerOption =
      selectedStationValue === stationValue && scenario !== "wrong_station"
        ? `<option value="${analyzerValue}" selected>${escapeHtml(analyzer)}</option>`
        : `<option value="00000">SELECT ANALYZER</option>`;
    return `<form action="./Purchasing.aspx">
      <input name="__VIEWSTATE" type="hidden" value="+preview/">
      <input name="__EVENTVALIDATION" type="hidden" value="+preview-val/">
      <select id="ddlStations" name="ctl00$MainContent$ddlStations">
        <option value="">-- Select Station --</option>
        ${stationOption}
      </select>
      <select id="ddlAnalyzers" name="ctl00$MainContent$ddlAnalyzers">
        ${analyzerOption}
      </select>
    </form>`;
  }

  function reportControls(values: Record<string, string> = {}) {
    return REPORT_FIELDS.map(
      (f) =>
        `<input name="ctl00$MainContent$${f}" value="${escapeHtml(values[`ctl00$MainContent$${f}`] ?? "")}">`,
    ).join("");
  }

  function buildSampleRows(startIso: string, endIso: string) {
    const endDate = formatPortalDate(endIso);
    const startDate = formatPortalDate(startIso);
    const sameDay = startIso === endIso;
    const rows = [
      {
        vin: "1HGCM82633A100001",
        plate: "GAX1001",
        date: `${endDate} 09:15 AM`,
        inspector: "Jordan Ellis",
        cert: "PREVIEW101",
        result: "Pass",
      },
      {
        vin: "1HGCM82633A100002",
        plate: "GAX1002",
        date: `${endDate} 10:20 AM`,
        inspector: "Jordan Ellis",
        cert: "PREVIEW102",
        result: "Pass",
      },
      {
        vin: "1HGCM82633A100003",
        plate: "GAX1003",
        date: `${endDate} 11:05 AM`,
        inspector: "Taylor Brooks",
        cert: "PREVIEW103",
        result: "Fail",
      },
      {
        vin: "1HGCM82633A100004",
        plate: "GAX1004",
        date: `${sameDay ? endDate : startDate} 01:30 PM`,
        inspector: "Taylor Brooks",
        cert: "PREVIEW104",
        result: "Pass",
      },
      {
        vin: "1HGCM82633A100005",
        plate: "GAX1005",
        date: `${sameDay ? endDate : startDate} 02:45 PM`,
        inspector: "Jordan Ellis",
        cert: "PREVIEW105",
        result: "Pass",
      },
    ];
    return `<table>
      <tr><td>Station ID</td><td>${escapeHtml(stationNumber)}</td></tr>
      <tr><td>Waiver Date</td><td>${escapeHtml(startDate)} - ${escapeHtml(endDate)}</td></tr>
    </table>
    <table id="MainContent_gvMain">
      <tr><th>VIN</th><th>License Plate</th><th>Test Date</th><th>Issued By</th><th>Cert Number</th><th>Result</th><th>Print</th></tr>
      ${rows
        .map(
          (r) =>
            `<tr><td>${r.vin}</td><td>${r.plate}</td><td>${r.date}</td><td>${r.inspector}</td><td>${r.cert}</td><td>${r.result}</td><td>Print</td></tr>`,
        )
        .join("")}
    </table>`;
  }

  function orderHistoryHtml(saleDateIso: string) {
    const saleDate = formatPortalDate(saleDateIso);
    const stationDigits = stationNumber.replace(/\D/g, "") || "100001";
    return `<form action="./TAReport.aspx">
      <input name="__VIEWSTATE" type="hidden" value="+preview/">
      <select name="ctl00$MainContent$ddlStationId">
        <option value="${stationDigits}" selected>${escapeHtml(stationLabel)}</option>
      </select>
      <input name="ctl00$MainContent$txtCertNumberStart" value="">
      <input name="ctl00$MainContent$txtCertNumberEnd" value="">
      <input name="ctl00$MainContent$txtAnalyzerId" value="">
      <input name="ctl00$MainContent$txtPurchaseStartDate" value="">
      <input name="ctl00$MainContent$txtPurchaseEndDate" value="">
      <span id="MainContent_gvMain_pgrApplus">Page 1 of 1 (1 items)</span>
      <table id="MainContent_gvMain">
        <tr>
          <th>Transaction ID</th><th>Analyzer ID</th><th>Start E-Cert Number</th>
          <th>End E-Cert Number</th><th>Quantity</th><th>Unit Price</th><th>Amount</th>
          <th>Sale Date</th><th>Payment Type</th><th>Purchased By</th><th>IP Address</th>
          <th>Analyzer Flag</th>
        </tr>
        <tr>
          <td>900101</td><td>${escapeHtml(analyzer)}</td><td>100001</td><td>100050</td>
          <td>50</td><td>$1.00</td><td>$50.00</td><td>${saleDate} 09:00 AM</td>
          <td>Card</td><td>Owner</td><td>127.0.0.1</td><td>Yes</td>
        </tr>
      </table>
    </form>`;
  }

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const rawBody = typeof init?.body === "string" ? init.body : "";

    if (url.pathname === "/Login.aspx") {
      if (method === "GET") return new Response(loginHtml, { status: 200 });
      const params = new URLSearchParams(rawBody);
      const password = params.get("Login1$Password") ?? "";
      if (scenario === "failed_verification" || password === "invalid") {
        return new Response(loginHtml, { status: 200 });
      }
      sessionState.loggedIn = true;
      return new Response(null, {
        status: 303,
        headers: {
          location: "/",
          "set-cookie": "preview_gcaf_session=verified; Secure; HttpOnly",
        },
      });
    }

    if (url.pathname === "/" || url.pathname === "/Default.aspx") {
      return new Response("<form></form>", { status: 200 });
    }

    if (url.pathname === "/Purchasing/Purchasing.aspx") {
      if (method === "GET") {
        return new Response(purchasingHtml(""), { status: 200 });
      }
      const params = new URLSearchParams(rawBody);
      const chosen = params.get("ctl00$MainContent$ddlStations") ?? "";
      return new Response(purchasingHtml(chosen), { status: 200 });
    }

    if (url.pathname === "/Purchasing/Purchasing.aspx/GetUnusedCertsForAnalyzer") {
      if (scenario === "failed_certificate_import") {
        return new Response("Service unavailable", { status: 503 });
      }
      if (scenario === "fail_cert_once") {
        const count = nextAttempt(`${options.attemptScopeKey}:cert`);
        if (count === 1) return new Response("Temporary portal error", { status: 503 });
      }
      const balance = scenario === "empty_report" ? 0 : 42;
      return new Response(JSON.stringify({ d: balance }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    if (url.pathname === "/Purchasing/TAReport.aspx") {
      const today = new Date().toISOString().slice(0, 10);
      return new Response(orderHistoryHtml(today), { status: 200 });
    }

    if (url.pathname === "/Applications/TestHistoryVirReprint.aspx") {
      if (method === "GET") {
        return new Response(
          `<form action="./TestHistoryVirReprint.aspx">${reportControls()}</form>`,
          { status: 200 },
        );
      }
      if (scenario === "failed_inspection_import") {
        return new Response("Inspection report temporarily unavailable", { status: 503 });
      }
      if (scenario === "fail_insp_once") {
        const count = nextAttempt(`${options.attemptScopeKey}:insp`);
        if (count === 1) return new Response("Temporary report timeout", { status: 503 });
      }
      const params = new URLSearchParams(rawBody);
      const isExport = [...params.keys()].some((k) => k.endsWith("$btnExport.x"));
      if (isExport) {
        return new Response(
          buildSampleRows(sessionState.lastSearchStart, sessionState.lastSearchEnd),
          { status: 200, headers: { "content-type": "application/ms-excel" } },
        );
      }
      const startMdy = params.get("ctl00$MainContent$txtWaiverDateStart") ?? "";
      const endMdy = params.get("ctl00$MainContent$txtWaiverDateEnd") ?? "";
      const st = params.get("ctl00$MainContent$txtStationId") ?? "";
      sessionState.lastSearchStart = parsePortalDate(startMdy);
      sessionState.lastSearchEnd = parsePortalDate(endMdy);
      sessionState.lastSearchStation = st;

      if (scenario === "empty_report") {
        return new Response(
          `<form action="./TestHistoryVirReprint.aspx">${reportControls({
            "ctl00$MainContent$txtWaiverDateStart": startMdy,
            "ctl00$MainContent$txtWaiverDateEnd": endMdy,
            "ctl00$MainContent$txtStationId": st,
          })}
          <table id="MainContent_gvMain">
            <tr><th>VIN</th><th>License Plate</th><th>Test Date</th><th>Issued By</th><th>Cert Number</th><th>Result</th><th>Print</th></tr>
            <tr><td colspan="7">No data was found. Clear Search</td></tr>
          </table></form>`,
          { status: 200 },
        );
      }

      return new Response(
        `<form action="./TestHistoryVirReprint.aspx">${reportControls({
          "ctl00$MainContent$txtWaiverDateStart": startMdy,
          "ctl00$MainContent$txtWaiverDateEnd": endMdy,
          "ctl00$MainContent$txtStationId": st,
        })}
        <input name="__VIEWSTATE" type="hidden" value="+preview/">
        <input type="image" alt="Export" name="ctl00$MainContent$gvMain$ctl01$pgrApplus$btnExport">
        <span id="MainContent_gvMain_pgrApplus">Page 1 of 1 (5 items)</span></form>`,
        { status: 200 },
      );
    }

    return new Response("Not found", { status: 404 });
  }) as typeof fetch;
}
