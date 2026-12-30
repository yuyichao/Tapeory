import { DEFAULT_ZOOM, MAX_ZOOM, MIN_ZOOM, PIXELS_PER_MM, ZOOM_STEP } from "./constants";

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** Wider than this, the editor has room to scroll a long label at the usual zoom. */
const NARROW_PX = 640;

/** The zoom to open a label with: the usual one, or on a narrow screen the largest step at which
 * the label's whole width shows. */
export function openingZoom(widthMm: number, availablePx: number): number {
  if (availablePx <= 0 || availablePx > NARROW_PX || widthMm <= 0) return DEFAULT_ZOOM;
  const fitting = Math.floor(availablePx / (widthMm * PIXELS_PER_MM) / ZOOM_STEP) * ZOOM_STEP;
  return clampZoom(Math.min(DEFAULT_ZOOM, fitting));
}

/** The next step of the − and + buttons, also from a zoom in between that the wheel left. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const steps = zoom / ZOOM_STEP;
  return clampZoom((direction > 0 ? Math.floor(steps + 1.001) : Math.ceil(steps - 1.001)) * ZOOM_STEP);
}

/** A mouse wheel turns in notches of about this many pixels, a touchpad sends a few at a time. */
const NOTCH_PX = 100;
const LINE_PX = NOTCH_PX / 3;

/** How far a wheel event scrolls, in pixels, whatever unit the browser counts in. */
export function wheelPixels(event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode">): { x: number; y: number } {
  const unit = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? 4 * NOTCH_PX : 1;
  return { x: event.deltaX * unit, y: event.deltaY * unit };
}

/**
 * What a wheel event multiplies the zoom by: a notch of a mouse makes about 15 %, and a touchpad
 * zooms as smoothly as it scrolls. Browsers report a touchpad's pinch as a wheel with Ctrl, in much
 * smaller numbers, so that one counts for more; one event never does more than a notch or so.
 */
export function wheelFactor(pixels: number, pinch: boolean): number {
  const limited = Math.max(-1.5 * NOTCH_PX, Math.min(1.5 * NOTCH_PX, pixels));
  return Math.exp(-(pinch ? Math.max(-20, Math.min(20, limited)) * 0.01 : limited * 0.0014));
}

/** Where the label is shown: its zoom, and its top left corner in pixels of the canvas area. */
export interface CanvasView {
  zoom: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Space around a label that is shown as a whole. */
export const VIEW_MARGIN_PX = 24;
/** How much of the label always stays in sight. */
const KEEP_PX = 48;

const sizeAt = (labelMm: Size, zoom: number): Size => ({
  width: labelMm.width * PIXELS_PER_MM * zoom,
  height: labelMm.height * PIXELS_PER_MM * zoom,
});

/** In the middle, or from the edge if the label is longer than the area. */
function placed(area: Size, labelMm: Size, zoom: number): CanvasView {
  const label = sizeAt(labelMm, zoom);
  const start = (room: number, needed: number) => Math.max((room - needed) / 2, Math.min(VIEW_MARGIN_PX, room / 4));
  return { zoom, x: start(area.width, label.width), y: start(area.height, label.height) };
}

/** How a label is shown when it is opened. */
export const openingView = (area: Size, labelMm: Size): CanvasView =>
  placed(area, labelMm, openingZoom(labelMm.width, area.width - 2 * VIEW_MARGIN_PX));

/** The whole label, as large as it can be. */
export function fittingView(area: Size, labelMm: Size): CanvasView {
  const zoom = Math.min(
    (area.width - 2 * VIEW_MARGIN_PX) / (labelMm.width * PIXELS_PER_MM),
    (area.height - 2 * VIEW_MARGIN_PX) / (labelMm.height * PIXELS_PER_MM),
  );
  return placed(area, labelMm, zoom > 0 && Number.isFinite(zoom) ? clampZoom(zoom) : DEFAULT_ZOOM);
}

/** Zooms so that what is at a point of the area stays there. */
export function zoomAt(view: CanvasView, zoom: number, point: Point): CanvasView {
  const next = clampZoom(zoom);
  const ratio = next / view.zoom;
  return { zoom: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio };
}

/** Moves the label back as far as needed for a part of it to stay in sight. */
export function keepInSight(view: CanvasView, area: Size, labelMm: Size): CanvasView {
  const label = sizeAt(labelMm, view.zoom);
  const limit = (at: number, room: number, length: number) => {
    const kept = Math.min(KEEP_PX, length, room);
    return Math.max(kept - length, Math.min(room - kept, at));
  };
  return { ...view, x: limit(view.x, area.width, label.width), y: limit(view.y, area.height, label.height) };
}

/** Moves a box, given in pixels of the area, into sight; one that is too large shows from its start. */
export function moveIntoSight(view: CanvasView, area: Size, box: Point & Size): CanvasView {
  const shift = (at: number, length: number, room: number) =>
    at < VIEW_MARGIN_PX || length > room - 2 * VIEW_MARGIN_PX
      ? VIEW_MARGIN_PX - at
      : Math.min(0, room - VIEW_MARGIN_PX - (at + length));
  return { ...view, x: view.x + shift(box.x, box.width, area.width), y: view.y + shift(box.y, box.height, area.height) };
}

/** In which directions a part of the label is out of sight. */
export function hiddenDirections(view: CanvasView, area: Size, labelMm: Size): { x: boolean; y: boolean } {
  const label = sizeAt(labelMm, view.zoom);
  return {
    x: view.x < 0 || view.x + label.width > area.width,
    y: view.y < 0 || view.y + label.height > area.height,
  };
}
