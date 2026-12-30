/** How to write a number: a format as in Python's f-strings, and letters. */
export interface NumberFormat {
  zeros: boolean;
  width: number;
  decimals?: number;
  type: string;
}

/** Reads ":02" (two digits), ":.1f" (one decimal), ":X" or ":x" (hexadecimal, also ":04X"), and ":A"
 * or ":a" (letters), without the colon. Null if it is none of these. */
export function parseFormat(spec: string): NumberFormat | null {
  const match = /^(0+$|0?)(\d*)(?:\.(\d)f|([dAaXx]))?$/.exec(spec);
  if (!match) return null;
  const [, zeros, digits, decimals, type] = match;
  const width = digits ? Number(digits) : zeros.length;
  if (width > 50) return null;
  return { zeros: zeros !== "", width, decimals: decimals === undefined ? undefined : Number(decimals), type: type ?? "" };
}

/** 1 → A, 26 → Z, 27 → AA. */
function letters(value: number): string {
  let result = "";
  for (let n = value; n > 0; n = Math.floor((n - 1) / 26)) result = String.fromCharCode(65 + ((n - 1) % 26)) + result;
  return result;
}

/** Rounds the decimal number as it is written, so that 1.005 is 1.01, which toFixed makes 1.00. */
function fixed(size: number, decimals: number): string {
  const rounded = Number(`${Math.round(Number(`${size}e${decimals}`))}e-${decimals}`);
  return (Number.isFinite(rounded) ? rounded : size).toFixed(decimals);
}

/** Null for a number that can't be letters. */
export function formatNumber(value: number, { zeros, width, decimals, type }: NumberFormat): string | null {
  const size = Math.abs(value);
  let text: string;
  if (type === "A" || type === "a") {
    if (!Number.isInteger(value) || value < 1) return null;
    text = letters(value);
  } else if (type === "X" || type === "x") {
    text = Math.trunc(size).toString(16);
  } else {
    text = decimals === undefined ? String(size) : fixed(size, decimals);
  }
  if (type === "X") text = text.toUpperCase();
  if (type === "a") text = text.toLowerCase();

  const sign = value < 0 ? "-" : "";
  return zeros ? sign + text.padStart(width - sign.length, "0") : (sign + text).padStart(width, " ");
}
