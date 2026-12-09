"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  ANALYZER_MANUFACTURER_OTHER,
  ANALYZER_MANUFACTURER_UNKNOWN,
  ANALYZER_MODEL_OTHER,
  ANALYZER_MODEL_UNKNOWN,
  ANALYZER_MANUFACTURERS,
  GCAF_MANUFACTURER_LIST,
  GCAF_STATION_OWNER_GUIDE,
  analyzerManufacturerByKey,
} from "@/modules/support/analyzer-catalog";

type Station = { id: string; name: string };
type SavedAnalyzer = {
  id: string;
  stationId: string | null;
  manufacturer: string;
  model: string;
  serial: string;
};
type AnalyzerRow = {
  key: string;
  id: string;
  manufacturerKey: string;
  manufacturerOther: string;
  modelKey: string;
  modelOther: string;
  serial: string;
};

let rowCounter = 0;
const newRow = (): AnalyzerRow => ({
  key: `analyzer-${++rowCounter}`,
  id: "",
  manufacturerKey: "",
  manufacturerOther: "",
  modelKey: "",
  modelOther: "",
  serial: "",
});

function manufacturerKey(value: string) {
  const known = ANALYZER_MANUFACTURERS.find((item) => item.label === value);
  if (known) return known.key;
  if (value === "Not sure") return ANALYZER_MANUFACTURER_UNKNOWN;
  return value ? ANALYZER_MANUFACTURER_OTHER : "";
}

function modelKey(manufacturer: string, value: string) {
  const known = analyzerManufacturerByKey(manufacturer)?.models.find(
    (item) => item.label === value,
  );
  if (known) return known.key;
  if (value === "Not sure") return ANALYZER_MODEL_UNKNOWN;
  return value ? ANALYZER_MODEL_OTHER : "";
}

function initialRows(station: Station, saved: SavedAnalyzer[]): AnalyzerRow[] {
  const existing = saved.filter((analyzer) => analyzer.stationId === station.id);
  if (!existing.length) return [newRow()];
  return existing.map((analyzer) => {
    const selectedManufacturer = manufacturerKey(analyzer.manufacturer);
    const selectedModel = modelKey(selectedManufacturer, analyzer.model);
    return {
      key: analyzer.id,
      id: analyzer.id,
      manufacturerKey: selectedManufacturer,
      manufacturerOther:
        selectedManufacturer === ANALYZER_MANUFACTURER_OTHER ? analyzer.manufacturer : "",
      modelKey: selectedModel,
      modelOther:
        selectedManufacturer === ANALYZER_MANUFACTURER_OTHER ||
        selectedModel === ANALYZER_MODEL_OTHER
          ? analyzer.model
          : "",
      serial: analyzer.serial,
    };
  });
}

export function AnalyzerSetup({
  stations,
  initial,
}: {
  stations: Station[];
  initial: SavedAnalyzer[];
}) {
  const [rows, setRows] = useState<Record<string, AnalyzerRow[]>>(() =>
    Object.fromEntries(stations.map((station) => [station.id, initialRows(station, initial)])),
  );

  function update(stationId: string, index: number, patch: Partial<AnalyzerRow>) {
    setRows((previous) => ({
      ...previous,
      [stationId]: previous[stationId].map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    }));
  }

  return (
    <>
      <p className="setup-notice" role="note">
        Select the manufacturer, then the model from the analyzer’s equipment label. GCAF says
        station applications need the manufacturer, model and serial number; enter the serial if
        available. “Not sure” is allowed so you can continue without guessing.
      </p>
      <p className="muted">
        Model notes are limited to the available documentation.{" "}
        <a href={GCAF_MANUFACTURER_LIST.url} target="_blank" rel="noopener noreferrer">
          {GCAF_MANUFACTURER_LIST.label} ({GCAF_MANUFACTURER_LIST.updated})
        </a>
        {" · "}
        <a href={GCAF_STATION_OWNER_GUIDE.url} target="_blank" rel="noopener noreferrer">
          GCAF station-owner equipment guidance
        </a>
      </p>
      {stations.map((station) => {
        const stationRows = rows[station.id] ?? [];
        return (
          <section
            className="setup-station"
            key={station.id}
            aria-labelledby={`analyzers-${station.id}`}
          >
            <h2 id={`analyzers-${station.id}`}>{station.name}</h2>
            <input type="hidden" name={`analyzer-${station.id}-count`} value={stationRows.length} />
            {stationRows.map((row, index) => {
              const manufacturer = analyzerManufacturerByKey(row.manufacturerKey);
              const customManufacturer = row.manufacturerKey === ANALYZER_MANUFACTURER_OTHER;
              const unsureManufacturer = row.manufacturerKey === ANALYZER_MANUFACTURER_UNKNOWN;
              const customModel = row.modelKey === ANALYZER_MODEL_OTHER;
              const prefix = `analyzer-${station.id}-${index}`;
              return (
                <fieldset className="setup-choice-group" key={row.key}>
                  <legend>Analyzer {index + 1}</legend>
                  <input type="hidden" name={`${prefix}-id`} value={row.id} />
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor={`${prefix}-manufacturer`}>Manufacturer</label>
                      <select
                        id={`${prefix}-manufacturer`}
                        name={`${prefix}-manufacturer`}
                        value={row.manufacturerKey}
                        onChange={(event) =>
                          update(station.id, index, {
                            manufacturerKey: event.target.value,
                            manufacturerOther: "",
                            modelKey: "",
                            modelOther: "",
                          })
                        }
                        required
                      >
                        <option value="">Choose manufacturer</option>
                        {ANALYZER_MANUFACTURERS.map((item) => (
                          <option value={item.key} key={item.key}>
                            {item.label}
                          </option>
                        ))}
                        <option value={ANALYZER_MANUFACTURER_OTHER}>Other / not listed</option>
                        <option value={ANALYZER_MANUFACTURER_UNKNOWN}>I’m not sure</option>
                      </select>
                    </div>
                    {customManufacturer && (
                      <div className="field">
                        <label htmlFor={`${prefix}-manufacturer-other`}>Manufacturer name</label>
                        <input
                          id={`${prefix}-manufacturer-other`}
                          name={`${prefix}-manufacturer-other`}
                          value={row.manufacturerOther}
                          onChange={(event) =>
                            update(station.id, index, { manufacturerOther: event.target.value })
                          }
                          maxLength={160}
                          required
                        />
                      </div>
                    )}
                    {customManufacturer && (
                      <input type="hidden" name={`${prefix}-model`} value={ANALYZER_MODEL_OTHER} />
                    )}
                    {!customManufacturer && (
                      <div className="field">
                        <label htmlFor={`${prefix}-model`}>Model</label>
                        <select
                          id={`${prefix}-model`}
                          name={`${prefix}-model`}
                          value={row.modelKey}
                          onChange={(event) =>
                            update(station.id, index, {
                              modelKey: event.target.value,
                              modelOther: "",
                            })
                          }
                          required
                        >
                          <option value="">Choose model</option>
                          {manufacturer?.models.map((item) => (
                            <option value={item.key} key={item.key}>
                              {item.label}
                            </option>
                          ))}
                          <option value={ANALYZER_MODEL_OTHER}>Enter model from label</option>
                          <option value={ANALYZER_MODEL_UNKNOWN}>I’m not sure</option>
                        </select>
                      </div>
                    )}
                    {(customModel ||
                      (unsureManufacturer && row.modelKey === ANALYZER_MODEL_OTHER)) && (
                      <div className="field">
                        <label htmlFor={`${prefix}-model-other`}>
                          {unsureManufacturer ? "Model, if known" : "Model from equipment label"}
                        </label>
                        <input
                          id={`${prefix}-model-other`}
                          name={`${prefix}-model-other`}
                          value={row.modelOther}
                          onChange={(event) =>
                            update(station.id, index, { modelOther: event.target.value })
                          }
                          placeholder="Enter the model name"
                          maxLength={160}
                          required={customModel || customManufacturer}
                        />
                      </div>
                    )}
                    <div className="field">
                      <label htmlFor={`${prefix}-serial`}>Serial number (optional)</label>
                      <input
                        id={`${prefix}-serial`}
                        name={`${prefix}-serial`}
                        value={row.serial}
                        onChange={(event) =>
                          update(station.id, index, { serial: event.target.value })
                        }
                        maxLength={160}
                      />
                    </div>
                  </div>
                  {manufacturer?.models.map(
                    (item) =>
                      row.modelKey === item.key && (
                        <p className="muted" role="note" key={item.key}>
                          {item.note}
                        </p>
                      ),
                  )}
                  {stationRows.length > 1 && (
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      onClick={() =>
                        setRows((previous) => ({
                          ...previous,
                          [station.id]: previous[station.id].filter(
                            (_, rowIndex) => rowIndex !== index,
                          ),
                        }))
                      }
                    >
                      <Trash2 size={15} aria-hidden="true" /> Remove analyzer
                    </button>
                  )}
                </fieldset>
              );
            })}
            <button
              type="button"
              className="button button-outline button-sm"
              onClick={() =>
                setRows((previous) => ({
                  ...previous,
                  [station.id]: [...previous[station.id], newRow()],
                }))
              }
              disabled={stationRows.length >= 10}
            >
              <Plus size={15} aria-hidden="true" /> Add another analyzer
            </button>
          </section>
        );
      })}
    </>
  );
}
