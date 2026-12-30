import { describe, expect, it } from "vitest";
import { fittingView, keepInSight, moveIntoSight, openingView, openingZoom, wheelFactor, wheelPixels, zoomAt } from "./zoom";

describe("openingZoom", () => {
  it("keeps the usual zoom when the label fits, or the width isn't known", () => {
    expect(openingZoom(62, 900)).toBe(2);
    expect(openingZoom(10, 300)).toBe(2);
    expect(openingZoom(62, 0)).toBe(2);
  });

  it("leaves a long label alone on a wide screen", () => {
    expect(openingZoom(400, 900)).toBe(2);
  });

  it("shows the whole label on a phone, down to the smallest zoom", () => {
    expect(openingZoom(62, 311)).toBe(1.25);
    expect(openingZoom(400, 311)).toBe(0.5);
  });
});

describe("the wheel", () => {
  it("zooms by the distance, whatever the browser counts in", () => {
    const pixels = wheelPixels({ deltaX: 0, deltaY: 100, deltaMode: 0 });
    expect(wheelPixels({ deltaX: 0, deltaY: 3, deltaMode: 1 }).y).toBeCloseTo(pixels.y);

    // A touchpad's many small steps come to the same as one large one.
    expect(wheelFactor(4, false) ** 25).toBeCloseTo(wheelFactor(100, false));
    expect(wheelFactor(-4, false)).toBeLessThan(1.01);
    // A pinch comes in much smaller numbers.
    expect(wheelFactor(-4, true)).toBeCloseTo(1.04, 2);
    expect(wheelFactor(-5000, false)).toBeLessThan(1.3);
  });
});

describe("views", () => {
  const area = { width: 800, height: 400 };
  const label = { width: 50, height: 25 };

  it("keeps the point under the pointer when zooming", () => {
    const point = { x: 300, y: 120 };
    const before = { zoom: 2, x: 100, y: 50 };
    const after = zoomAt(before, 3, point);

    expect((point.x - after.x) / after.zoom).toBeCloseTo((point.x - before.x) / before.zoom);
    expect((point.y - after.y) / after.zoom).toBeCloseTo((point.y - before.y) / before.zoom);
    expect(zoomAt(before, 100, point).zoom).toBe(4);
  });

  it("opens and fits a label in the middle, and a long one from its start", () => {
    expect(openingView(area, label)).toEqual({ zoom: 2, x: 200, y: 100 });
    expect(fittingView(area, label)).toEqual({ zoom: 3.52, x: 48, y: 24 });
    expect(openingView(area, { width: 300, height: 12 })).toEqual({ zoom: 2, x: 24, y: 152 });
  });

  it("keeps a part of the label in sight", () => {
    expect(keepInSight({ zoom: 2, x: 5000, y: -5000 }, area, label)).toEqual({ zoom: 2, x: 752, y: -152 });
    expect(keepInSight({ zoom: 2, x: -100, y: 300 }, area, label)).toEqual({ zoom: 2, x: -100, y: 300 });
  });

  it("moves a box into sight, and only as far as needed", () => {
    const view = { zoom: 2, x: 200, y: 100 };
    expect(moveIntoSight(view, area, { x: 210, y: 110, width: 50, height: 20 })).toEqual(view);
    expect(moveIntoSight(view, area, { x: -10, y: 390, width: 50, height: 20 })).toEqual({ zoom: 2, x: 234, y: 66 });
    expect(moveIntoSight(view, area, { x: 100, y: 110, width: 2000, height: 20 })).toEqual({ zoom: 2, x: 124, y: 100 });
  });
});
