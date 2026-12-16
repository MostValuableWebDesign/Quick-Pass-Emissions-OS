import { Field } from "./_ActionForm";
export function TextField({
  label,
  name,
  value = "",
  required = true,
  area = false,
  wide = false,
}: {
  label: string;
  name: string;
  value?: string;
  required?: boolean;
  area?: boolean;
  wide?: boolean;
}) {
  return (
    <Field label={label} wide={wide}>
      {area ? (
        <textarea
          name={name}
          defaultValue={value}
          maxLength={2000}
          required={required}
        />
      ) : (
        <input
          name={name}
          defaultValue={value}
          maxLength={160}
          required={required}
        />
      )}
    </Field>
  );
}
