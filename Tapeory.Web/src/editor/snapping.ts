import { outline, type Outline } from "./document";
import type { LabelDocument, LabelObject } from "./types";

/** How near an edge has to come to a line to jump to it, in pixels, so that it feels the same at any zoom. */
const REACH_PX = 6;
/** What makes a line further down the order as good as one that is this much nearer. */
const RANK_PX = 0.75;
/** So many objects have a say, besides the label and the one selected before. */
const NEAREST = 4;
const SAME_MM = 0.01;

type Axis = "x" | "y";

/** A line across the label that something can be brought to. */
export interface SnapLine {
  /** x for one that goes up and down. */
  axis: Axis;
  at: number;
  /** Edges go to edges and middles to middles; the middle of the label is for both. */
  kind: "edge" | "center" | "any";
  /** 0 for the label and the object selected before, from 2 on for the others, by their distance. */
  rank: number;
  /** The stretch that what it belongs to takes up along the line. */
  from: number;
  to: number;
}

/** A line to show while something is on it, in mm. */
export interface Guide {
  points: [number, number, number, number];
}

export interface Margins {
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
}

function distance(a: Outline, b: Outline): number {
  const gap = (from: number, to: number, otherFrom: number, otherTo: number) => Math.max(0, otherFrom - to, from - otherTo);
  return Math.hypot(gap(a.left, a.right, b.left, b.right), gap(a.top, a.bottom, b.top, b.bottom));
}

/** The objects to go by, best first: the one selected before, then the nearest ones. */
function references(document: LabelDocument, moving: LabelObject, focused: string[]): { object: LabelObject; box: Outline; rank: number }[] {
  const box = outline(moving);
  const others = document.objects.filter((object) => object.id !== moving.id && !object.hidden);
  const last = focused.map((id) => others.find((object) => object.id === id)).find((object) => object !== undefined);

  const nearest = others
    .filter((object) => object !== last)
    .map((object) => ({ object, box: outline(object) }))
    .sort((a, b) => distance(box, a.box) - distance(box, b.box))
    .slice(0, NEAREST)
    .map((entry, index) => ({ ...entry, rank: index + 2 }));
  return last ? [{ object: last, box: outline(last), rank: 0 }, ...nearest] : nearest;
}

function linesOf(box: Outline, rank: number, middle: "center" | "any"): SnapLine[] {
  const across = { rank, from: box.top, to: box.bottom };
  const down = { rank, from: box.left, to: box.right };
  return [
    { axis: "x", at: box.left, kind: "edge", ...across },
    { axis: "x", at: (box.left + box.right) / 2, kind: middle, ...across },
    { axis: "x", at: box.right, kind: "edge", ...across },
    { axis: "y", at: box.top, kind: "edge", ...down },
    { axis: "y", at: (box.top + box.bottom) / 2, kind: middle, ...down },
    { axis: "y", at: box.bottom, kind: "edge", ...down },
  ];
}

/**
 * What an object can be brought in line with: the label, the area the printer reaches, and other
 * objects. With many of them, only the one selected before and the nearest ones count.
 *
 * @param focused The objects by when they were selected, the last one first.
 */
export function snapLines(document: LabelDocument, moving: LabelObject, focused: string[], margins?: Margins | null): SnapLine[] {
  const { widthMm, heightMm } = document;
  const lines = linesOf({ left: 0, top: 0, right: widthMm, bottom: heightMm }, 0, "any");
  if (margins) {
    const area = { left: margins.leftMm, top: margins.topMm, right: widthMm - margins.rightMm, bottom: heightMm - margins.bottomMm };
    lines.push(...linesOf(area, 0, "any").filter((line) => line.kind === "edge"));
  }
  return [...lines, ...references(document, moving, focused).flatMap(({ box, rank }) => linesOf(box, rank, "center"))];
}

type Mark = { at: number; kind: "edge" | "center" };

const fits = (mark: Mark, line: SnapLine) => line.kind === "any" || line.kind === mark.kind;

interface Snap {
  shift: number;
  cost: number;
}

/** The best line in reach of any of the marks. */
function nearestSnap(marks: Mark[], lines: SnapLine[], axis: Axis, scale: number): Snap | null {
  let best: Snap | null = null;
  for (const line of lines) {
    if (line.axis !== axis) continue;
    for (const mark of marks) {
      const shift = line.at - mark.at;
      const pixels = Math.abs(shift) * scale;
      const cost = pixels + line.rank * RANK_PX;
      if (fits(mark, line) && pixels <= REACH_PX && (!best || cost < best.cost)) best = { shift, cost };
    }
  }
  return best;
}

/** The lines the marks are on, each as long as everything on it. */
function guidesFor(marks: Mark[], lines: SnapLine[], axis: Axis, box: Outline): Guide[] {
  const [start, end] = axis === "x" ? [box.top, box.bottom] : [box.left, box.right];
  const guides = new Map<number, Guide>();
  for (const mark of marks) {
    const on = lines.filter((line) => line.axis === axis && fits(mark, line) && Math.abs(line.at - mark.at) < SAME_MM);
    if (on.length === 0) continue;
    const from = Math.min(start, ...on.map((line) => line.from));
    const to = Math.max(end, ...on.map((line) => line.to));
    const at = on[0].at;
    guides.set(Math.round(at / SAME_MM), { points: axis === "x" ? [at, from, at, to] : [from, at, to, at] });
  }
  return [...guides.values()];
}

const marksOf = (box: Outline, axis: Axis): Mark[] => {
  const [start, end] = axis === "x" ? [box.left, box.right] : [box.top, box.bottom];
  return [
    { at: start, kind: "edge" },
    { at: (start + end) / 2, kind: "center" },
    { at: end, kind: "edge" },
  ];
};

/** How far to move something for it to be in line, and what it is in line with then.
 *  @param scale Pixels per mm. */
export function snapMove(box: Outline, lines: SnapLine[], scale: number): { x: number; y: number; guides: Guide[] } {
  const x = nearestSnap(marksOf(box, "x"), lines, "x", scale)?.shift ?? null;
  const y = nearestSnap(marksOf(box, "y"), lines, "y", scale)?.shift ?? null;
  const [dx, dy] = [x ?? 0, y ?? 0];
  const moved = { left: box.left + dx, top: box.top + dy, right: box.right + dx, bottom: box.bottom + dy };
  return {
    x: dx,
    y: dy,
    guides: [
      ...(x === null ? [] : guidesFor(marksOf(moved, "x"), lines, "x", moved)),
      ...(y === null ? [] : guidesFor(marksOf(moved, "y"), lines, "y", moved)),
    ],
  };
}

/** A box as Konva's transformer has it: from its own top left corner, turned around that, in radians. */
export interface TurnedBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/** The two directions of a box, if they are those of the label. */
function directions(rotation: number): { axis: Axis; sign: number }[] | null {
  const quarters = rotation / (Math.PI / 2);
  if (Math.abs(quarters - Math.round(quarters)) > 0.005) return null;
  const quarter = ((Math.round(quarters) % 4) + 4) % 4;
  return [
    { axis: quarter % 2 === 0 ? "x" : "y", sign: quarter < 2 ? 1 : -1 },
    { axis: quarter % 2 === 0 ? "y" : "x", sign: quarter === 0 || quarter === 3 ? 1 : -1 },
  ];
}

/**
 * Resizes a bit more or less for the edges that move to be in line. A corner keeps the proportions,
 * so there the better one of its two edges counts. An object at an angle isn't in line with anything.
 *
 * @param anchor The handle that is dragged, as Konva names it: "top-left", "middle-right".
 * @param inset How much of the width and height is outside the object's outline at each end: half a
 *   line's stroke, which is a part of its box.
 */
export function snapResize(
  box: TurnedBox,
  anchor: string,
  inset: { width: number; height: number },
  lines: SnapLine[],
  scale: number,
): { box: TurnedBox; guides: Guide[] } {
  const along = directions(box.rotation);
  if (!along || box.width <= 0 || box.height <= 0) return { box, guides: [] };

  const edges = (["width", "height"] as const).flatMap((size, index) => {
    const [back, ahead] = size === "width" ? ["left", "right"] : ["top", "bottom"];
    if (!anchor.includes(back) && !anchor.includes(ahead)) return [];
    const { axis, sign } = along[index];
    const backwards = anchor.includes(back);
    const fixed = box[axis] + (backwards ? sign * box[size] : 0);
    const direction = backwards ? -sign : sign;
    return [{ size, axis, direction, fixed, share: 1 - inset[size] }];
  });

  const at = (edge: (typeof edges)[number], length: number) => edge.fixed + edge.direction * length * edge.share;
  const resize = (from: TurnedBox, size: "width" | "height", length: number): TurnedBox => {
    const index = size === "width" ? 0 : 1;
    const backwards = anchor.includes(index === 0 ? "left" : "top");
    const { axis, sign } = along[index];
    // The other end stays where it is.
    const start = backwards ? from[axis] + sign * (from[size] - length) : from[axis];
    return { ...from, [axis]: start, [size]: length };
  };

  let snapped: TurnedBox | null = null;
  let best = Infinity;
  for (const edge of edges) {
    const snap = nearestSnap([{ at: at(edge, box[edge.size]), kind: "edge" }], lines, edge.axis, scale);
    if (!snap || snap.cost >= best) continue;
    const length = box[edge.size] + (snap.shift * edge.direction) / edge.share;
    const factor = length / box[edge.size];
    if (!(factor > 0)) continue;
    best = snap.cost;
    snapped = edges.reduce((from, { size }) => resize(from, size, box[size] * factor), box);
  }
  if (!snapped) return { box, guides: [] };

  const result = snapped;
  const ends = along.map(({ axis, sign }, index) => [result[axis], result[axis] + sign * (index === 0 ? result.width : result.height)]);
  const [xs, ys] = along[0].axis === "x" ? ends : [ends[1], ends[0]];
  const shape = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  return {
    box: result,
    guides: edges.flatMap((edge) => guidesFor([{ at: at(edge, result[edge.size]), kind: "edge" }], lines, edge.axis, shape)),
  };
}

/** Angles nearer to each other than this can't both be reached. */
const APART_DEG = 2;

/** The angles to turn an object to, in degrees: every 45°, and along or across the objects it would
 * also be brought in line with. */
export function snapAngles(document: LabelDocument, moving: LabelObject, focused: string[]): number[] {
  const angles = [0, 45, 90, 135, 180, 225, 270, 315];
  for (const { object } of references(document, moving, focused)) {
    for (const turn of [0, 90, 180, 270]) {
      const angle = (((object.rotation + turn) % 360) + 360) % 360;
      const near = angles.some((other) => {
        const apart = Math.abs(other - angle);
        return Math.min(apart, 360 - apart) < APART_DEG;
      });
      if (!near) angles.push(angle);
    }
  }
  return angles;
}
