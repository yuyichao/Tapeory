import type { TemplateFieldDto } from "./templates";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api";

export type CutMode = "AutoCut" | "HalfCut" | "AutoAndHalfCut" | "CutAtEnd" | "ChainPrinting" | "CutMarks";

export const CUT_MODES: CutMode[] = [
  "AutoCut",
  "HalfCut",
  "AutoAndHalfCut",
  "CutAtEnd",
  "ChainPrinting",
  "CutMarks",
];

/** Several labels at a fixed distance on one long label. */
export interface LabelStrip {
  /** From the left edge of one label to that of the next. */
  pitchMm: number;
  /** Empty tape before the first and after the last label. */
  startMm: number;
  endMm: number;
  /** The field values of each label, in order. */
  rows: Record<string, string>[];
}

/** The cutter's settings one by one, for a job with the cut mode "Custom". */
export interface CutSettings {
  /** Cuts the tape through after every so many labels; 0 doesn't between labels. */
  cutEvery: number;
  /** Cuts through the labels between them, but not through the backing. */
  halfCut: boolean;
  /** Prints dashed lines instead of cutting between labels. */
  cutMarks: boolean;
  /** Feeds the last label out and cuts it off, only feeds it out, or keeps it in the printer. */
  afterLast: "Cut" | "Feed" | "Keep";
}

/** What each cutting option stands for, as on the server. */
export const CUT_MODE_SETTINGS: Record<CutMode, CutSettings> = {
  AutoCut: { cutEvery: 1, halfCut: false, cutMarks: false, afterLast: "Cut" },
  HalfCut: { cutEvery: 0, halfCut: true, cutMarks: false, afterLast: "Cut" },
  AutoAndHalfCut: { cutEvery: 1, halfCut: true, cutMarks: false, afterLast: "Cut" },
  CutAtEnd: { cutEvery: 0, halfCut: false, cutMarks: false, afterLast: "Cut" },
  ChainPrinting: { cutEvery: 1, halfCut: false, cutMarks: false, afterLast: "Keep" },
  CutMarks: { cutEvery: 0, halfCut: false, cutMarks: true, afterLast: "Feed" },
};

export interface PrintJobItemRequest {
  fieldValues: Record<string, string>;
  /** With `strip`, the number of strips. */
  quantity: number;
  /** Prints these labels as one long one, instead of `fieldValues`. */
  strip?: LabelStrip;
}

export interface CreatePrintJobRequest {
  source: LabelSource;
  printerId: number | null;
  printerName: string | null;
  items: PrintJobItemRequest[];
  quality?: string;
  cutMode?: CutMode | "Custom";
  /** With the cut mode "Custom". */
  cut?: CutSettings;
}

/** A designed label that isn't saved as a template. */
export interface LabelDesign {
  widthMm: number;
  heightMm: number;
  editorJson: string;
  fields: TemplateFieldDto[];
}

/** What to print: a saved template, or a label that only exists on this page. */
export type LabelSource = { templateId: number } | { design: LabelDesign };

export interface PrintJobItemResponse {
  id: number;
  fieldValues: Record<string, string>;
  quantity: number;
  status: string;
  errorMessage: string | null;
  previewUrl: string | null;
  /** Set when the item is one long label with several on it; `fieldValues` is then empty. */
  strip?: LabelStrip | null;
}

export interface PrintJobResponse {
  id: number;
  templateId: number;
  templateName: string;
  /** The template has since been deleted: show its name, but it can't be opened or printed. */
  templateDeleted?: boolean;
  /** Printed without a template: the text is the item's field "text". */
  quickPrint?: boolean;
  templateVersionNumber: number;
  printerId: number | null;
  printerName: string | null;
  /** Who submitted the job; null from before accounts existed. */
  printedBy?: string | null;
  quality?: string;
  cutMode?: string;
  cut?: CutSettings | null;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  items: PrintJobItemResponse[];
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    const detail =
      problem?.detail ??
      // Before the title, which only says that there are errors.
      (problem?.errors ? Object.values(problem.errors).flat().join(" ") : null) ??
      problem?.title ??
      `Request failed with status ${response.status}`;
    throw new Error(detail);
  }

  return (await response.json()) as T;
}

export async function createPrintJob({ source, ...request }: CreatePrintJobRequest): Promise<PrintJobResponse> {
  return parseJsonOrThrow(await postJson("templateId" in source ? "/print-jobs" : "/print-jobs/design", { ...source, ...request }));
}

/** A text to print without a template. What is left out is made to fit the text and the tape. */
export interface QuickLabelRequest {
  text: string;
  /** The width of the tape. */
  heightMm: number;
  media: string;
  /** The label's length. */
  widthMm?: number;
  fontSize?: number;
  fontFamily: string;
  bold: boolean;
}

export interface QuickPrintRequest {
  label: QuickLabelRequest;
  quantity: number;
  printerId: number | null;
  printerName: string | null;
  quality?: string;
  cutMode?: CutMode | "Custom";
  /** With the cut mode "Custom". */
  cut?: CutSettings;
}

export interface QuickPreviewResponse {
  widthMm: number;
  heightMm: number;
  fontSize: number;
  /** Characters no font on the server has; they print as boxes. */
  missingCharacters: string;
  /** A PNG image in Base64. */
  image: string;
}

function postJson(path: string, body: unknown): Promise<Response> {
  return fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function quickPrint(request: QuickPrintRequest): Promise<PrintJobResponse> {
  return parseJsonOrThrow(await postJson("/print-jobs/quick", request));
}

export async function previewQuickPrint(label: QuickLabelRequest, printerId: number | null): Promise<QuickPreviewResponse> {
  return parseJsonOrThrow(await postJson("/print-jobs/quick/preview", { label, printerId }));
}

export interface QuickLayoutResponse {
  /** The label, with one field called "text". */
  design: LabelDesign;
  fontSize: number;
  missingCharacters: string;
}

/** Lays several texts out on one label, which suits the longest of them. */
export async function layOutQuickPrint(
  label: Omit<QuickLabelRequest, "text">,
  texts: string[],
  printerId: number | null,
): Promise<QuickLayoutResponse> {
  return parseJsonOrThrow(await postJson("/print-jobs/quick/layout", { label, texts, printerId }));
}

export async function getPrintJob(id: number): Promise<PrintJobResponse> {
  const response = await fetch(`${API_BASE_URL}/print-jobs/${id}`);
  return parseJsonOrThrow(response);
}

export async function listPrintJobs(templateId?: number): Promise<PrintJobResponse[]> {
  const suffix = templateId ? `?templateId=${templateId}` : "";
  const response = await fetch(`${API_BASE_URL}/print-jobs${suffix}`);
  return parseJsonOrThrow(response);
}

/** Stops a job: a waiting one at once, a printing one after the labels already at the printer. */
export async function cancelPrintJob(id: number): Promise<PrintJobResponse> {
  const response = await fetch(`${API_BASE_URL}/print-jobs/${id}/cancel`, { method: "POST" });
  return parseJsonOrThrow(response);
}

/** Creates a new job with the rows of a finished job that weren't printed. */
export async function reprintUnprinted(id: number): Promise<PrintJobResponse> {
  const response = await fetch(`${API_BASE_URL}/print-jobs/${id}/reprint-unprinted`, { method: "POST" });
  return parseJsonOrThrow(response);
}

/** Removes a job from the print history; it keeps counting in the statistics. */
export async function deletePrintJob(id: number): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/print-jobs/${id}`, { method: "DELETE" });

  if (!response.ok) {
    await parseJsonOrThrow(response);
  }
}

export interface DeleteAllPrintJobsResult {
  deleted: number;
  /** Jobs still queued or printing, which are left in the history. */
  skippedInProgress: number;
}

export async function deleteAllPrintJobs(): Promise<DeleteAllPrintJobsResult> {
  const response = await fetch(`${API_BASE_URL}/print-jobs`, { method: "DELETE" });
  return parseJsonOrThrow(response);
}

export async function previewLabel(
  source: LabelSource,
  fieldValues: Record<string, string>,
  format: "png" | "pdf" = "png",
  strip?: LabelStrip,
): Promise<Blob> {
  const request = { fieldValues, format, strip };
  const response =
    "templateId" in source
      ? await postJson(`/templates/${source.templateId}/preview`, request)
      : await postJson("/print-jobs/design/preview", { ...source, ...request });

  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(problem?.detail ?? `Request failed with status ${response.status}`);
  }

  return response.blob();
}
