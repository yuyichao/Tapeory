import type { Context } from "konva/lib/Context";
import type { Shape } from "konva/lib/Shape";
import { describe, expect, it, vi } from "vitest";
import { drawLines } from "./drawLines";

/** Where the lines are drawn in a box of 100 × 12, with lines 12 high and their baseline 9 below the top. */
function drawn(text: string, align = "left", verticalAlign = "top") {
  const attrs = { text, align, verticalAlign, width: 100, height: 12, fontSize: 10, lineHeight: 1.2, fontStyle: "normal", fontFamily: "Inter", fill: "#000000" };
  const node = Object.fromEntries(Object.entries(attrs).map(([name, value]) => [name, () => value]));
  const fillText = vi.fn();
  const context = { setAttr: vi.fn(), measureText: () => ({ fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 }), fillText };
  drawLines(context as unknown as Context, node as unknown as Shape);
  return fillText.mock.calls;
}

describe("drawLines", () => {
  it("draws the lines that are too many for the box, too", () => {
    expect(drawn("One\nTwo\nThree")).toEqual([["One", 0, 9], ["Two", 0, 21], ["Three", 0, 33]]);
  });

  it("lets them stick out as they are aligned", () => {
    expect(drawn("One\nTwo", "center", "middle")).toEqual([["One", 50, 3], ["Two", 50, 15]]);
    expect(drawn("One\nTwo", "right", "bottom")).toEqual([["One", 100, -3], ["Two", 100, 9]]);
  });

  it("draws a line that is too long for the box in full", () => {
    const long = "A text that is a lot wider than the box it is in";
    expect(drawn(long)).toEqual([[long, 0, 9]]);
  });
});
