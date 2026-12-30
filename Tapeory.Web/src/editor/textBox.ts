import { ensureFontLoaded, ensureSubstitutesLoaded, textAsPrinted } from "../api/fonts";
import { PT_TO_MM } from "./constants";
import { centerOnLabel, fitIntoLabel } from "./document";
import { fieldText, sampleText } from "./fieldText";
import { createCanvasMeasure, LINE_HEIGHT, wrapParagraph } from "./fitText";
import type { DynamicFieldObject, LabelObject, TextObject } from "./types";

export type TextLikeObject = TextObject | DynamicFieldObject;
export type BoxAxis = "width" | "height";

/** The smallest box the handles make, too. */
const MIN_BOX_MM = 2;
const SMALLEST_NEW_FONT_PT = 4;
/** Two sizes closer than this are the same. */
const SAME_MM = 0.02;

export const isTextLike = (object: LabelObject): object is TextLikeObject =>
  object.type === "text" || object.type === "dynamicField";

/** What an object can show: a field its text with names in the editor, and with values on a label. */
function textsOf(object: TextLikeObject): string[] {
  return object.type === "text" ? [object.text] : [fieldText(object), sampleText(object)];
}

const roundUp = (mm: number) => Math.max(MIN_BOX_MM, Math.ceil(mm * 100 - 0.001) / 100);

/** The size of a box that just holds the text at its full font size; wrapped, with the box as wide as it is. */
export function textSize(object: TextLikeObject): { width: number; height: number } {
  const bold = object.fontWeight === "bold";
  const fontSize = object.fontSize * PT_TO_MM;
  const measure = createCanvasMeasure(object.fontFamily, bold);
  const paragraphs = textsOf(object).map((text) => textAsPrinted(text, object.fontFamily, bold).replace(/\r\n/g, "\n").split("\n"));
  const lines =
    object.fit === "wrap"
      ? paragraphs.map((text) => text.flatMap((paragraph) => wrapParagraph(paragraph, object.width, fontSize, measure)))
      : paragraphs;

  return {
    // A little more than measured: the server measures by itself, and mustn't have to shrink or wrap the text.
    width: roundUp(Math.max(...paragraphs.flat().map((line) => measure(line, fontSize))) * 1.005),
    height: roundUp(Math.max(...lines.map((text) => text.length)) * fontSize * LINE_HEIGHT),
  };
}

/** Another size for the box, with the text staying where it is: from its left, middle or right, as it is aligned. */
export function resizeBox<T extends TextLikeObject>(object: T, size: { width?: number; height?: number }): T {
  const width = size.width ?? object.width;
  const height = size.height ?? object.height;
  const across = (object.width - width) * (object.align === "center" ? 0.5 : object.align === "right" ? 1 : 0);
  const down = (object.height - height) * (object.verticalAlign === "middle" ? 0.5 : object.verticalAlign === "bottom" ? 1 : 0);

  const angle = (object.rotation * Math.PI) / 180;
  const round = (mm: number) => Math.round(mm * 1000) / 1000;
  return {
    ...object,
    x: round(object.x + across * Math.cos(angle) - down * Math.sin(angle)),
    y: round(object.y + across * Math.sin(angle) + down * Math.cos(angle)),
    width,
    height,
  };
}

/** Makes the box as wide or as high as its text. */
export function fitBox<T extends TextLikeObject>(object: T, ...axes: BoxAxis[]): T {
  // The width first: with it, wrapped lines change.
  const wide = axes.includes("width") ? resizeBox(object, { width: textSize(object).width }) : object;
  return axes.includes("height") ? resizeBox(wide, { height: textSize(wide).height }) : wide;
}

/**
 * A changed text, with a box that was as large as the text before still as large as it. A box of any
 * other size was chosen, and stays, unless it is larger and the text outgrows it. A text that is
 * fitted into its box keeps it, but a field, which starts out that way, gets a larger one up to the
 * width of the label.
 */
export function followText(before: LabelObject, after: LabelObject, labelWidthMm = Infinity): LabelObject {
  if (!isTextLike(before) || !isTextLike(after)) return after;
  if (before.width !== after.width || before.height !== after.height) return after;

  const fit = after.fit ?? "none";
  const growsOnly = after.type === "dynamicField" && fit === "shrink";
  if (fit !== (before.fit ?? "none") || (fit !== "none" && !growsOnly)) return after;

  const old = textSize(before);
  const now = textSize(after);
  const next = (axis: BoxAxis) => {
    if (Math.abs(before[axis] - old[axis]) > SAME_MM) {
      // A box that held the text goes on holding it.
      return fit === "none" && before[axis] > old[axis] ? Math.max(before[axis], now[axis]) : before[axis];
    }
    if (!growsOnly) return now[axis];
    return Math.max(before[axis], axis === "width" ? Math.min(now.width, labelWidthMm) : now.height);
  };
  const size = { width: next("width"), height: next("height") };
  return size.width === after.width && size.height === after.height ? after : resizeBox(after, size);
}

/** A new text in the middle of the label, in a box of its size, and no higher than the label. */
export function placeNewText<T extends TextLikeObject>(object: T, labelWidthMm: number, labelHeightMm: number): T {
  const highest = Math.floor(((labelHeightMm - 2) / LINE_HEIGHT / PT_TO_MM) * 2) / 2;
  const fontSize = Math.min(object.fontSize, Math.max(SMALLEST_NEW_FONT_PT, highest));
  const placed = fitIntoLabel(fitBox({ ...object, fontSize }, "width", "height"), labelWidthMm, labelHeightMm);
  return {
    ...placed,
    ...centerOnLabel(placed, labelWidthMm, labelHeightMm, "horizontal"),
    ...centerOnLabel(placed, labelWidthMm, labelHeightMm, "vertical"),
  };
}

/** Resolves once the text can be measured with the fonts it is printed in. */
export async function loadFontsOf(object: TextLikeObject): Promise<void> {
  const bold = object.fontWeight === "bold";
  await ensureFontLoaded(object.fontFamily, bold);
  await ensureSubstitutesLoaded(object.fontFamily, bold, textsOf(object).join(""));
}
