import Link from "next/link";
import { Gauge } from "lucide-react";
import { ContactLine } from "@/components/support-contact";
import {
  GCAF_MANUFACTURER_LIST,
  GCAF_STATION_OWNER_GUIDE,
  GCAF_STATION_SUPPORT,
  ANALYZER_MANUFACTURERS,
} from "@/modules/support/analyzer-catalog";

type Analyzer = {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  serial: string;
  station: { id: string; name: string } | null;
};
type Manufacturer = (typeof ANALYZER_MANUFACTURERS)[number];

export function AnalyzerSupportDirectory({
  analyzers,
  analyzerSupport,
  hasUnmatchedAnalyzer,
}: {
  analyzers: Analyzer[];
  analyzerSupport: Manufacturer[];
  hasUnmatchedAnalyzer: boolean;
}) {
  return (
    <section className="card card-body space-top" aria-labelledby="analyzer-support-title">
      <p className="eyebrow">
        <Gauge size={15} aria-hidden="true" /> Equipment support
      </p>
      <h2 id="analyzer-support-title">Analyzer service &amp; technical support</h2>
      <p className="muted">
        These public manufacturer contacts are shown because their analyzer is recorded in this
        business. The app does not call or message providers.
      </p>
      {analyzers.length ? (
        <div className="stack">
          <h3>Your station analyzers</h3>
          <ul>
            {analyzers.map((analyzer) => {
              const manufacturer = analyzerSupport.find(
                (item) => item.label === analyzer.manufacturer,
              );
              const modelNote = manufacturer?.models.find(
                (item) => item.label === analyzer.model,
              )?.note;
              return (
                <li key={analyzer.id}>
                  <strong>{analyzer.station?.name ?? "Station not assigned"}</strong>
                  {" · "}
                  {analyzer.manufacturer || "Manufacturer not recorded"}
                  {analyzer.model ? ` · ${analyzer.model}` : ""}
                  {analyzer.serial ? ` · Serial ${analyzer.serial}` : ""}
                  {modelNote && <p className="muted">{modelNote}</p>}
                </li>
              );
            })}
          </ul>
          <p>
            <Link href="/equipment">Update analyzer details in Equipment registry</Link>
          </p>
        </div>
      ) : (
        <p className="setup-notice" role="note">
          No station-assigned analyzer is recorded for this business yet. Add its manufacturer,
          model and station in the <Link href="/equipment">Equipment registry</Link> to show
          matching support details here.
        </p>
      )}
      {analyzerSupport.length ? (
        <div className="two-columns">
          {analyzerSupport.map((manufacturer) => (
            <article className="card card-body" key={manufacturer.key}>
              <h3>{manufacturer.label}</h3>
              <ContactLine
                kind="phone"
                label={manufacturer.support.phoneLabel}
                value={manufacturer.support.phone}
              />
              {"alternatePhone" in manufacturer.support && manufacturer.support.alternatePhone && (
                <ContactLine
                  kind="phone"
                  label={manufacturer.support.alternatePhoneLabel}
                  value={manufacturer.support.alternatePhone}
                />
              )}
              <ContactLine kind="email" label="Support email" value={manufacturer.support.email} />
              <ContactLine
                kind="url"
                label={manufacturer.key === "WEP" ? "Open support page" : "Request service"}
                value={manufacturer.support.serviceUrl}
              />
              <ContactLine
                kind="url"
                label="Manufacturer’s Georgia program page"
                value={manufacturer.support.website}
              />
              <p className="muted">{manufacturer.support.supportNote}</p>
              <p className="muted">
                <a href={GCAF_MANUFACTURER_LIST.url} target="_blank" rel="noopener noreferrer">
                  {GCAF_MANUFACTURER_LIST.label} ({GCAF_MANUFACTURER_LIST.updated})
                </a>
              </p>
            </article>
          ))}
        </div>
      ) : null}
      {hasUnmatchedAnalyzer && (
        <p className="setup-notice" role="note">
          No manufacturer-specific verified contact is listed for one or more saved analyzers.
          Confirm its support contact with GCAF or add a verified provider to the directory.
        </p>
      )}
      <p className="muted">
        GCAF handles program and station questions. Analyzer manufacturers handle equipment
        operation and service.{" "}
        <a href={GCAF_STATION_OWNER_GUIDE.url} target="_blank" rel="noopener noreferrer">
          Station-owner equipment guidance
        </a>
        {" · "}
        <a href={GCAF_STATION_SUPPORT.url} target="_blank" rel="noopener noreferrer">
          GCAF contact details
        </a>
      </p>
    </section>
  );
}
