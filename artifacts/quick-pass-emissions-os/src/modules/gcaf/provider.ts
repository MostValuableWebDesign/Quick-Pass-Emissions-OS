import { BusinessError, requireRule } from "../phase2";
import {
  PortalSession,
  portalAttributes,
  portalElements,
  portalForm,
  portalLogin,
  portalText,
} from "../station/portal-client";
import {
  createGcafTestProviderTransport,
  isGcafTestScenario,
  type GcafTestScenario,
} from "./test-provider";
import type { GcafProviderKind } from "./client-contract";
export type { GcafProviderKind } from "./client-contract";

const PURCHASING_PATH = "/Purchasing/Purchasing.aspx";

export type VerifiedGcafStation = {
  stationNumber: string;
  stationLabel: string;
  analyzer: string;
};

export type GcafVerificationFailure = {
  code: "INVALID_CREDENTIALS" | "WRONG_STATION" | "WRONG_ANALYZER" | "PORTAL_UNAVAILABLE";
  message: string;
  nextAction: string;
};

export function gcafTransportFor(options: {
  providerKind: GcafProviderKind;
  stationNumber: string;
  stationName: string;
  analyzer: string;
  testScenario?: string;
  attemptScopeKey: string;
}): typeof fetch {
  if (options.providerKind === "TEST_PROVIDER") {
    const scenario: GcafTestScenario = isGcafTestScenario(options.testScenario)
      ? options.testScenario
      : "success";
    return createGcafTestProviderTransport({
      stationNumber: options.stationNumber,
      stationName: options.stationName,
      analyzer: options.analyzer,
      scenario,
      attemptScopeKey: options.attemptScopeKey,
    });
  }
  return fetch;
}

function stationOptionMatches(optionText: string, expectedStationNumber: string) {
  const normalizedOption = optionText.trim().toUpperCase();
  const expected = expectedStationNumber.trim().toUpperCase();
  return (
    normalizedOption === expected ||
    normalizedOption.startsWith(`${expected} -`) ||
    normalizedOption.startsWith(`${expected} `)
  );
}

/**
 * Verifies that the supplied GCAF login belongs to the exact intended station and analyzer
 * before any certificate or inspection data is imported. Never substitutes another station.
 */
export async function verifyGcafStationConnection(input: {
  username: string;
  password: string;
  stationNumber: string;
  analyzer: string;
  transport?: typeof fetch;
}): Promise<
  { ok: true; verified: VerifiedGcafStation } | { ok: false; failure: GcafVerificationFailure }
> {
  const stationNumber = input.stationNumber.trim().toUpperCase();
  const analyzer = input.analyzer.trim().toUpperCase();
  const session = new PortalSession(input.transport ?? fetch, true, false);
  try {
    try {
      await portalLogin(
        { username: input.username, password: input.password, station: stationNumber },
        session,
      );
    } catch (error) {
      const msg =
        error instanceof BusinessError
          ? error.message
          : "Unable to sign in to the GCAF portal right now.";
      const isAuth = /sign in|credentials|secrets|login/i.test(msg);
      return {
        ok: false,
        failure: {
          code: isAuth ? "INVALID_CREDENTIALS" : "PORTAL_UNAVAILABLE",
          message: msg,
          nextAction: isAuth
            ? "Check your GCAF username and password, then retry station verification."
            : "Wait a moment and retry station verification.",
        },
      };
    }

    const page = await session.request(PURCHASING_PATH);
    const form = portalForm(page.html);
    const stationSelects = portalElements(form.document, "select").filter(
      (n) => portalAttributes(n).id === "ddlStations",
    );
    requireRule(
      stationSelects.length === 1,
      "GCAF station selector changed. Contact support or retry later.",
    );
    const stationOptions = portalElements(stationSelects[0], "option")
      .map((n) => ({
        value: portalAttributes(n).value ?? "",
        label: portalText(n).trim(),
      }))
      .filter((o) => o.value && /^[0-9,]{1,40}$/.test(o.value));

    const matchingStations = stationOptions.filter((o) =>
      stationOptionMatches(o.label, stationNumber),
    );
    if (matchingStations.length !== 1) {
      const foundLabels = stationOptions
        .slice(0, 2)
        .map((o) => o.label)
        .join(", ");
      return {
        ok: false,
        failure: {
          code: "WRONG_STATION",
          message: foundLabels
            ? `This GCAF login does not match station ${stationNumber} (the portal returned ${foundLabels}). No data was imported.`
            : `Station ${stationNumber} was not found on this GCAF account. No data was imported.`,
          nextAction:
            "Confirm you entered the right state station number and are signing in with that station’s GCAF account, then retry verification.",
        },
      };
    }

    const chosenStation = matchingStations[0];
    const stationFieldName = portalAttributes(stationSelects[0]).name;
    requireRule(stationFieldName === "ctl00$MainContent$ddlStations", "Station selector changed.");

    const body = new URLSearchParams();
    for (const [key, value] of form.body)
      if (/^__VIEWSTATE(?:\d+|GENERATOR|FIELDCOUNT)?$/.test(key) || key === "__EVENTVALIDATION")
        body.set(key, value);
    body.set(stationFieldName, chosenStation.value);
    body.set("__EVENTTARGET", stationFieldName);
    body.set("__EVENTARGUMENT", "");

    const selected = await session.request(new URL(form.action, page.url).href, body);
    const selectedForm = portalForm(selected.html);
    const analyzerSelects = portalElements(selectedForm.document, "select").filter(
      (n) => portalAttributes(n).id === "ddlAnalyzers",
    );
    requireRule(
      analyzerSelects.length === 1,
      "GCAF analyzer selector changed. Contact support or retry later.",
    );
    const analyzerOptions = portalElements(analyzerSelects[0], "option")
      .map((n) => ({
        value: portalAttributes(n).value ?? "",
        label: portalText(n).trim(),
      }))
      .filter((o) => o.value && /^[0-9,]{1,40}$/.test(o.value));

    const matchingAnalyzers = analyzerOptions.filter(
      (o) => o.label.trim().toUpperCase() === analyzer,
    );
    if (matchingAnalyzers.length !== 1) {
      return {
        ok: false,
        failure: {
          code: "WRONG_ANALYZER",
          message: `Analyzer ${analyzer} was not found for station ${chosenStation.label}. No data was imported.`,
          nextAction:
            "Verify the analyzer ID printed on your GCAF portal purchasing page, update it below, and retry verification.",
        },
      };
    }

    return {
      ok: true,
      verified: {
        stationNumber,
        stationLabel: chosenStation.label,
        analyzer: matchingAnalyzers[0].label,
      },
    };
  } catch (error) {
    return {
      ok: false,
      failure: {
        code: "PORTAL_UNAVAILABLE",
        message:
          error instanceof BusinessError
            ? error.message
            : "GCAF verification could not be completed right now.",
        nextAction: "Wait a moment and retry station verification.",
      },
    };
  } finally {
    session.dispose();
  }
}
