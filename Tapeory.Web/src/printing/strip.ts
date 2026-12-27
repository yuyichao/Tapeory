import type { LabelStrip } from "../api/printJobs";

/** The limits of the server (LabelStrip.cs): the longest label Brother's tape printers print. */
export const MAX_STRIP_MM = 1000;
export const MAX_STRIP_LABELS = 1000;

/** How the labels of a strip are laid out, all in millimetres. */
export interface StripLayout {
  /** From the left edge of one label to that of the next. */
  pitchMm: number;
  /** Empty tape before the first and after the last label. */
  startMm: number;
  endMm: number;
}

export function stripLengthMm(layout: StripLayout, labelWidthMm: number, count: number): number {
  return layout.startMm + layout.pitchMm * (count - 1) + labelWidthMm + layout.endMm;
}

/** Why the strip can't be printed, if it can't. */
export function stripProblem(layout: StripLayout, labelWidthMm: number, count: number): "pitch" | "tooLong" | "tooMany" | null {
  if (!(layout.pitchMm > 0)) return "pitch";
  if (count > MAX_STRIP_LABELS) return "tooMany";
  // The server adds in decimals; here a hair over the limit is only binary rounding.
  return stripLengthMm(layout, labelWidthMm, count) > MAX_STRIP_MM + 1e-6 ? "tooLong" : null;
}

/** Lengths typed in inches have endless digits; a thousandth of a millimetre is plenty. */
const round = (mm: number) => Math.round(mm * 1000) / 1000;

export function toLabelStrip(layout: StripLayout, rows: Record<string, string>[]): LabelStrip {
  return { pitchMm: round(layout.pitchMm), startMm: round(layout.startMm), endMm: round(layout.endMm), rows };
}
