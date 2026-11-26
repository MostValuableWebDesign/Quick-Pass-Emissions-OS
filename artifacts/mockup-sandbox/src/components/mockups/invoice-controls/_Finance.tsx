import { Field } from "./_ActionForm";
import { TextField } from "./_TextField";
const businessDate = () => "2026-11-26";
export function AmountField({
  label,
  name = "amountCents",
  value,
  min = 1,
  max = 2000000000,
}: {
  label: string;
  name?: string;
  value?: number | null;
  min?: number;
  max?: number;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        type="number"
        step="1"
        min={min}
        max={max}
        defaultValue={value ?? ""}
        required
      />
    </Field>
  );
}
export function DateField({
  label = "Business date",
  name = "date",
  value = businessDate(),
}: {
  label?: string;
  name?: string;
  value?: string;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        type="date"
        defaultValue={value}
        max={businessDate()}
        required
      />
    </Field>
  );
}
export function PaymentFields({ reversal = false }: { reversal?: boolean }) {
  return (
    <>
      {!reversal && <AmountField label="Received amount · integer USD cents" />}
      <DateField />
      <TextField
        name="reference"
        label={
          reversal ? "Unique reversal reference" : "Unique receipt reference"
        }
      />
      <TextField
        name="evidence"
        label={
          reversal
            ? "Reversal evidence / reason"
            : "External receipt evidence / reference"
        }
        area
      />
    </>
  );
}
