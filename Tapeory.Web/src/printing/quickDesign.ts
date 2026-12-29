import type { LabelDesign } from "../api/printJobs";
import { createTextObject, extractFields, normalizeDocument } from "../editor/document";
import { createEmptyDocument, type LabelDocument } from "../editor/types";

/** The design stays in this browser tab until it is closed, and is saved nowhere else. */
const STORAGE_KEY = "tapeory.quickPrint.design";

const EMPTY_WIDTH_MM = 60;

export function loadDesign(): LabelDocument | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null") as LabelDocument | null;
    return saved && Array.isArray(saved.objects) ? normalizeDocument(saved) : null;
  } catch {
    return null;
  }
}

export function keepDesign(document: LabelDocument | null) {
  try {
    if (document) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(document));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Without storage, the design is gone after leaving the page.
  }
}

export function emptyDesign(tape: { heightMm: number; id: string }): LabelDocument {
  return { ...createEmptyDocument(EMPTY_WIDTH_MM, tape.heightMm), media: tape.id };
}

/** The layout of a text as a design to go on from: the text is on it as it was typed. */
export function designFromLayout(layout: LabelDesign, text: string): LabelDocument {
  const document = JSON.parse(layout.editorJson) as LabelDocument;

  return {
    ...document,
    objects: document.objects.map((object) => {
      if (object.type !== "dynamicField") return object;
      const { x, y, width, height, fontSize, fontFamily, fontWeight, align, verticalAlign, fit } = object;
      return createTextObject({ x, y, width, height, fontSize, fontFamily, fontWeight, align, verticalAlign, fit, text });
    }),
  };
}

export function toLabelDesign(document: LabelDocument): LabelDesign {
  return {
    widthMm: document.widthMm,
    heightMm: document.heightMm,
    editorJson: JSON.stringify(document),
    fields: extractFields(document),
  };
}
