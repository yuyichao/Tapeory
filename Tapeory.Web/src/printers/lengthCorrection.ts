/** The most a printer's length can be corrected by, in percent; the server has the same limit. */
export const MAX_LENGTH_CORRECTION = 10;

/**
 * The correction that makes a distance come out right, given how long it was printed with the
 * printer's current correction. Null without two lengths, or when they are further apart than a
 * printer's feed is ever off, such as centimetres typed for millimetres.
 */
export function correctionFrom(expectedMm: number | null, measuredMm: number | null, currentPercent: number): number | null {
  if (!expectedMm || !measuredMm || expectedMm <= 0 || measuredMm <= 0) return null;
  const percent = ((1 + currentPercent / 100) * (expectedMm / measuredMm) - 1) * 100;
  if (Math.abs(percent) > MAX_LENGTH_CORRECTION) return null;
  return Math.round(percent * 100) / 100 + 0;
}
