import { describe, expect, it } from "vitest";
import { createLineObject, createRectObject, outline } from "./document";
import { snapAngles, snapLines, snapMove, snapResize, type SnapLine } from "./snapping";
import { createEmptyDocument, type LabelObject } from "./types";

const label = (...objects: LabelObject[]) => ({ ...createEmptyDocument(60, 24), objects });
const rect = (id: string, x: number, y: number, width: number, height: number, rotation = 0) =>
  createRectObject({ id, x, y, width, height, rotation });
/** 10 pixels to a mm, so 0.6 mm are in reach. */
const SCALE = 10;
const none = { width: 0, height: 0 };

describe("snapMove", () => {
  it("brings an object to the middle and the edges of the label", () => {
    const moving = rect("a", 24.8, 0.3, 10, 4);
    const { x, y, guides } = snapMove(outline(moving), snapLines(label(moving), moving, []), SCALE);

    expect(moving.x + x).toBeCloseTo(25);
    expect(moving.y + y).toBeCloseTo(0);
    expect(guides).toEqual([{ points: [30, 0, 30, 24] }, { points: [0, 0, 60, 0] }]);
  });

  it("leaves it alone when nothing is in reach, which is less far when zoomed in", () => {
    const moving = rect("a", 24.7, 6, 10, 4);
    const lines = snapLines(label(moving), moving, []);
    expect(snapMove(outline(moving), lines, SCALE).x).toBeCloseTo(0.3);
    expect(snapMove(outline(moving), lines, 4 * SCALE)).toEqual({ x: 0, y: 0, guides: [] });
  });

  it("goes to where the printer still prints", () => {
    const moving = rect("a", 20, 1.4, 5, 4);
    const lines = snapLines(label(moving), moving, [], { topMm: 1.1, rightMm: 0, bottomMm: 1.1, leftMm: 0 });
    expect(moving.y + snapMove(outline(moving), lines, SCALE).y).toBeCloseTo(1.1);
  });

  it("brings edges to edges and middles to middles of other objects, also of a turned one", () => {
    // Turned by 90°, it takes up 6 … 10 across and 3 … 13 down.
    const other = rect("b", 10, 3, 10, 4, 90);
    const moving = rect("a", 10.2, 16, 5, 3);
    const { x, guides } = snapMove(outline(moving), snapLines(label(other, moving), moving, []), SCALE);
    expect(moving.x + x).toBeCloseTo(10);
    expect(guides[0].points.map((value) => Math.round(value * 100) / 100)).toEqual([10, 3, 10, 19]);

    // Its left edge is on the middle of the other one, which is nothing to keep to.
    const between = rect("a", 8.1, 16, 5.5, 3);
    expect(snapMove(outline(between), snapLines(label(other, between), between, []), SCALE).x).toBe(0);
  });

  it("prefers the object selected before, then the nearest", () => {
    const moving = rect("a", 20, 10, 5, 3);
    const near = rect("near", 20.3, 14, 9, 2);
    const far = rect("far", 19.6, 1, 9, 2);
    const at = (focused: string[]) =>
      moving.x + snapMove(outline(moving), snapLines(label(far, near, moving), moving, focused), SCALE).x;

    expect(at([])).toBeCloseTo(20.3);
    expect(at(["a", "far"])).toBeCloseTo(19.6);
    expect(at(["gone", "near", "far"])).toBeCloseTo(20.3);
  });

  it("goes by a few objects only when there are many", () => {
    const moving = rect("a", 1, 1, 2, 2);
    const many = Array.from({ length: 20 }, (_, index) => rect(`b${index}`, 5 + index * 2.5, 1, 2, 2));
    const count = (focused: string[], ...hidden: LabelObject[]) =>
      snapLines(label(...many, ...hidden, moving), moving, focused).length;
    // Six of the label, and six of each object.
    expect(count([])).toBe(6 + 4 * 6);
    expect(count(["b19"], { ...rect("c", 1, 1, 2, 2), hidden: true })).toBe(6 + 5 * 6);
  });
});

describe("snapResize", () => {
  const box = (x: number, y: number, width: number, height: number, degrees = 0) => ({ x, y, width, height, rotation: (degrees * Math.PI) / 180 });
  const linesAt = (axis: "x" | "y", ...ats: number[]): SnapLine[] => ats.map((at) => ({ axis, at, kind: "edge", rank: 0, from: 0, to: 1 }));

  it("moves only the edge that is dragged", () => {
    const { box: right } = snapResize(box(10, 5, 9.8, 4), "middle-right", none, linesAt("x", 10.1, 20), SCALE);
    expect(right).toMatchObject({ x: 10, y: 5, height: 4 });
    expect(right.width).toBeCloseTo(10);
    const { box: left, guides } = snapResize(box(10.2, 5, 9.8, 4), "middle-left", none, linesAt("x", 10), SCALE);
    expect(left.x).toBeCloseTo(10);
    expect(left.x + left.width).toBeCloseTo(20);
    expect(guides).toEqual([{ points: [10, 0, 10, 9] }]);
    expect(snapResize(box(10, 5, 9.8, 4), "bottom-center", none, linesAt("x", 20), SCALE).guides).toEqual([]);
  });

  it("keeps the proportions at a corner, by the nearer edge", () => {
    const { box: snapped } = snapResize(box(10, 5, 9.8, 4.9), "bottom-right", none, [...linesAt("x", 20), ...linesAt("y", 10.4)], SCALE);
    expect(snapped.width).toBeCloseTo(10);
    expect(snapped.height).toBeCloseTo(5);
    const { box: other } = snapResize(box(10, 5, 9.8, 4.9), "top-left", none, linesAt("y", 4.9), SCALE);
    expect(other.y).toBeCloseTo(4.9);
    expect(other.y + other.height).toBeCloseTo(9.9);
    expect(other.x + other.width).toBeCloseTo(19.8);
    expect(other.width / other.height).toBeCloseTo(2);
  });

  it.each([
    // The corner it is turned around, and where its right edge, which is dragged, is on the label.
    [90, box(20, 5, 9.8, 4, 90), "y" as const, 15],
    [180, box(30, 15, 9.8, 4, 180), "x" as const, 20],
    [270, box(20, 19.8, 9.8, 4, 270), "y" as const, 9.8],
    [-90, box(20, 19.8, 9.8, 4, -90), "y" as const, 9.8],
  ])("knows which edge is where at %i°", (_, turned, axis, at) => {
    const { box: snapped, guides } = snapResize(turned, "middle-right", none, linesAt(axis, at), SCALE);
    expect(snapped).toMatchObject({ x: turned.x, y: turned.y, height: 4 });
    expect(snapped.width).toBeCloseTo(10);
    expect(guides).toHaveLength(1);
  });

  it("leaves an object at another angle alone", () => {
    const turned = box(10, 5, 9.8, 4, 30);
    expect(snapResize(turned, "middle-right", none, linesAt("x", 18.5, 18.6, 18.4), SCALE)).toEqual({ box: turned, guides: [] });
  });

  it("brings the end of a line there, not that of its stroke", () => {
    // 9.3 long with a stroke of 0.5, which grows with it until it is let go.
    const inset = { width: 0.25 / 9.8, height: 0.5 };
    const { box: snapped } = snapResize(box(10, 5, 9.8, 0.5), "middle-right", inset, linesAt("x", 20), SCALE);
    expect(snapped.x + snapped.width * (1 - inset.width)).toBeCloseTo(20);
  });
});

describe("snapAngles", () => {
  it("has every 45°, and the angles of the objects around", () => {
    const line = createLineObject({ id: "line", rotation: 0 });
    const moving = rect("a", 1, 1, 5, 5, 12);
    expect(snapAngles(label(moving, line), moving, [])).toHaveLength(8);
    expect(snapAngles(label(moving, line, rect("b", 9, 9, 5, 5, -30)), moving, []).slice(8)).toEqual([330, 60, 150, 240]);
    // Too near to another one to reach both.
    expect(snapAngles(label(moving, rect("b", 9, 9, 5, 5, 46)), moving, [])).toHaveLength(8);
  });
});
