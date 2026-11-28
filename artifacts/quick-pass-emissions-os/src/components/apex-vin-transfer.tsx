"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  applyApexVinTransferAction,
  previewApexVinTransferAction,
} from "@/app/apex-vin-transfer-actions";
import type {
  ApexVinTransferPreview,
  ApexVinTransferResult,
} from "@/modules/finance/apex-vin-transfer";
import "./apex-vin-transfer.css";

function money(cents: number) {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function ApexVinTransfer() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [manifest, setManifest] = useState("");
  const [preview, setPreview] = useState<ApexVinTransferPreview | null>(null);
  const [result, setResult] = useState<ApexVinTransferResult | null>(null);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, startTransition] = useTransition();

  function loadFile(file?: File) {
    setPreview(null);
    setResult(null);
    setConfirmed(false);
    setError("");
    setManifest("");
    if (!file) return;
    if (file.size > 20_000) {
      setError("The transfer file is too large.");
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    startTransition(async () => {
      try {
        const text = await file.text();
        setManifest(text);
        const response = await previewApexVinTransferAction({ manifest: text });
        if (!response.ok) throw new Error(response.message);
        setPreview(response.data);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Unable to read the transfer file.");
      }
    });
  }

  function apply() {
    if (!preview || !manifest || !confirmed) return;
    setError("");
    startTransition(async () => {
      const response = await applyApexVinTransferAction({
        manifest,
        expectedVersion: preview.invoiceVersion,
      });
      if (!response.ok) {
        setError(response.message);
        return;
      }
      setResult(response.data);
      setPreview(null);
      setManifest("");
      setConfirmed(false);
      if (inputRef.current) inputRef.current.value = "";
      router.refresh();
    });
  }

  return (
    <section className="card card-body apex-vin-transfer">
      <h2>Apex VIN transfer</h2>
      <p className="muted">
        Import the supplied transfer file to add the three verified VINs to draft invoice
        QP-2026-0006. This changes no invoice amounts, payment records, Stripe data, or email
        delivery.
      </p>
      <label className="apex-vin-transfer__file">
        <span>Select the Apex VIN transfer file</span>
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          onChange={(event) => loadFile(event.currentTarget.files?.[0])}
          disabled={pending || !!result}
        />
      </label>
      {pending && <p role="status">Checking the transfer against production records…</p>}
      {error && (
        <p className="notice warning" role="alert">
          {error}
        </p>
      )}
      {preview && (
        <div className="apex-vin-transfer__review">
          <p>
            <strong>{preview.invoiceNumber}</strong> · Draft total {money(preview.totalCents)}
          </p>
          <ul>
            {preview.rows.map((row) => (
              <li key={`${row.date}-${row.certificate}`}>
                <span className="apex-vin-transfer__match">
                  {row.date} · Certificate {row.certificate}
                  <small>Test ID {row.testNumber}</small>
                </span>
                <code>{row.vin}</code>
                <strong>{row.status === "READY" ? "Ready to add" : "Already present"}</strong>
              </li>
            ))}
          </ul>
          <label className="check-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.currentTarget.checked)}
              disabled={pending}
            />
            <span>I reviewed these three VINs and want to add them to the draft.</span>
          </label>
          <button
            type="button"
            className="button button-primary"
            onClick={apply}
            disabled={
              pending || !confirmed || preview.rows.every((row) => row.status === "ALREADY_PRESENT")
            }
          >
            Apply VINs to draft
          </button>
        </div>
      )}
      {result && (
        <p className="notice" role="status">
          {result.updated
            ? `Added ${result.updated} VIN detail${result.updated === 1 ? "" : "s"} to ${result.invoiceNumber}. No amounts changed and no email was sent.`
            : `All VINs are already present on ${result.invoiceNumber}. No changes were made.`}
        </p>
      )}
    </section>
  );
}
