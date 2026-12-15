"use client";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { CERTIFICATE_LIMITATION } from "@/modules/setup/catalog";

type Row = {
  id: string;
  name: string;
  address: string;
  number: string;
  emissionsProgram?: "GEORGIA" | "UNCONFIRMED";
};
let counter = 0;
const key = () => `new-${++counter}`;

/**
 * Station list. A single-location owner sees one station; the multi-location follow-up
 * reveals more rows and the choice of the one GCAF certificate station.
 */
export function StationsEditor({
  initial,
  initialMultiple,
  initialCertificate,
}: {
  initial: Row[];
  initialMultiple: boolean;
  initialCertificate: number;
}) {
  const [multiple, setMultiple] = useState(initialMultiple);
  const [rows, setRows] = useState<(Row & { key: string })[]>(
    (
      initial.length
        ? initial
        : [{ id: "", name: "", address: "", number: "", emissionsProgram: "GEORGIA" as const }]
    ).map((r) => ({
      ...r,
      emissionsProgram: r.emissionsProgram ?? "GEORGIA",
      key: r.id || key(),
    })),
  );
  const [certificate, setCertificate] = useState(initialCertificate);
  const shown = multiple ? rows : rows.slice(0, 1);
  const firstGeorgiaStation = shown.findIndex((row) => row.emissionsProgram === "GEORGIA");
  const certificateChoice =
    firstGeorgiaStation >= 0 &&
    shown[certificate]?.emissionsProgram !== "GEORGIA"
      ? firstGeorgiaStation
      : certificate;

  function update(index: number, field: keyof Row, value: string) {
    setRows((previous) => previous.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
  }
  function remove(index: number) {
    setRows((previous) => previous.filter((_, i) => i !== index));
    setCertificate((c) => (c === index ? 0 : c > index ? c - 1 : c));
  }
  function chooseMultiple(value: boolean) {
    setMultiple(value);
    if (value && rows.length < 2)
      setRows((previous) => [
        ...previous,
        { id: "", name: "", address: "", number: "", key: key() },
      ]);
    if (!value) setCertificate(0);
  }

  return (
    <>
      <fieldset className="setup-choice-group">
        <legend>How many locations do you operate?</legend>
        <div className="setup-segmented">
          <label>
            <input
              type="radio"
              name="multiple"
              value="no"
              checked={!multiple}
              onChange={() => chooseMultiple(false)}
            />
            <span>One station</span>
          </label>
          <label>
            <input
              type="radio"
              name="multiple"
              value="yes"
              checked={multiple}
              onChange={() => chooseMultiple(true)}
            />
            <span>More than one</span>
          </label>
        </div>
      </fieldset>
      <input type="hidden" name="count" value={shown.length} />
      <ol className="setup-station-list">
        {shown.map((row, index) => (
          <li className="setup-station" key={row.key} data-testid={`station-${index}`}>
            <div className="setup-station-heading">
              <strong>{multiple ? `Station ${index + 1}` : "Your station"}</strong>
              {multiple && shown.length > 1 && (
                <button
                  type="button"
                  className="button button-ghost button-sm"
                  onClick={() => remove(index)}
                  aria-label={`Remove station ${index + 1}`}
                >
                  <Trash2 size={15} aria-hidden="true" /> Remove
                </button>
              )}
            </div>
            <input type="hidden" name={`station${index}.id`} value={row.id} />
            <div className="form-grid">
              <div className="field">
                <label>
                  <span>Station name</span>
                  <input
                    name={`station${index}.name`}
                    value={row.name}
                    onChange={(e) => update(index, "name", e.target.value)}
                    placeholder="Main Street"
                    maxLength={120}
                    required
                  />
                </label>
              </div>
              <div className="field">
                <label>
                  <span>State station number (optional)</span>
                  <input
                    name={`station${index}.number`}
                    value={row.number}
                    onChange={(e) => update(index, "number", e.target.value)}
                    placeholder="GA123456"
                    maxLength={40}
                    autoCapitalize="characters"
                    inputMode="text"
                  />
                </label>
                <small className="muted">
                  {row.id && !row.number
                    ? "Saved privately. Enter it again only to change it."
                    : "Stored only as a private fingerprint; used to match state station data later."}
                </small>
              </div>
              <div className="field">
                <label>
                  <span>Emissions program</span>
                  <select
                    name={`station${index}.emissionsProgram`}
                    value={row.emissionsProgram ?? "GEORGIA"}
                    onChange={(e) =>
                      update(
                        index,
                        "emissionsProgram",
                        e.target.value === "UNCONFIRMED" ? "UNCONFIRMED" : "GEORGIA",
                      )
                    }
                    data-testid={`station-${index}-program`}
                  >
                    <option value="GEORGIA">Georgia emissions program (GCAF)</option>
                    <option value="UNCONFIRMED">Other / not confirmed yet</option>
                  </select>
                </label>
                <small className="muted">
                  Georgia stations include a required Connect GCAF step next.
                </small>
              </div>
              <div className="field wide">
                <label>
                  <span>Address</span>
                  <input
                    name={`station${index}.address`}
                    value={row.address}
                    onChange={(e) => update(index, "address", e.target.value)}
                    autoComplete="street-address"
                    maxLength={500}
                  />
                </label>
              </div>
            </div>
            {multiple && (
              <label className="checkbox-row setup-cert-choice">
                <input
                  type="radio"
                  name="certificateStation"
                  value={index}
                  checked={certificateChoice === index}
                  onChange={() => setCertificate(index)}
                  disabled={
                    firstGeorgiaStation >= 0 && row.emissionsProgram !== "GEORGIA"
                  }
                />
                GCAF certificate station
                {certificateChoice === index ? (
                  <span className="setup-pill setup-pill-info">Certificate monitoring</span>
                ) : (
                  <span className="setup-pill">No certificate monitoring</span>
                )}
              </label>
            )}
          </li>
        ))}
      </ol>
      {!multiple && <input type="hidden" name="certificateStation" value={0} />}
      {multiple && (
        <>
          <button
            type="button"
            className="button button-outline button-sm"
            onClick={() =>
              setRows((previous) => [
                ...previous,
                { id: "", name: "", address: "", number: "", key: key() },
              ])
            }
            disabled={rows.length >= 20}
          >
            <Plus size={15} aria-hidden="true" /> Add another station
          </button>
          <div className="setup-notice" role="note" data-testid="certificate-limitation">
            <strong>One certificate station per business</strong>
            <p>{CERTIFICATE_LIMITATION}</p>
          </div>
        </>
      )}
    </>
  );
}
