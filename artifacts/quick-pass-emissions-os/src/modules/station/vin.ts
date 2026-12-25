/** Validate standard 17-character VINs locally; no VIN is sent to a lookup service. */
export function normalizeVin(raw: string) {
  const vin = raw.trim().toUpperCase();
  if (
    !/^[A-HJ-NPR-Z1-9][A-HJ-NPR-Z0-9]{16}$/.test(vin) ||
    /^([A-Z0-9])\1{16}$/.test(vin)
  )
    return null;
  const alphabet = "ABCDEFGHJKLMNPRSTUVWXYZ";
  const values = [
    1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 7, 9, 2, 3, 4, 5, 6, 7, 8, 9,
  ];
  const weights = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  const sum = [...vin].reduce(
    (n, c, i) =>
      n +
      (/[0-9]/.test(c) ? Number(c) : values[alphabet.indexOf(c)]) * weights[i],
    0,
  );
  return vin[8] === (sum % 11 === 10 ? "X" : String(sum % 11)) ? vin : null;
}
