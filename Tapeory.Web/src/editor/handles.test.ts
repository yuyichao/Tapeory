import { describe, expect, it } from "vitest";
import { createLineObject, createTextObject } from "./document";
import { handlesFor } from "./handles";

describe("handlesFor", () => {
  const text = createTextObject({ width: 12, height: 5 });

  it("has all of them for a mouse, and for a finger when there is room", () => {
    expect(handlesFor(text, 4, false)).toHaveLength(8);
    expect(handlesFor(text, 10, true)).toHaveLength(8);
  });

  it("leaves the middle of a small object free for a finger", () => {
    expect(handlesFor(text, 4, true)).toEqual(["top-left", "top-right", "bottom-left", "bottom-right", "middle-left", "middle-right"]);
    expect(handlesFor(text, 3, true)).toEqual(["bottom-right"]);
    expect(handlesFor(createLineObject({ points: [0, 20, 0, 0] }), 4, true)).toContain("top-center");
    expect(handlesFor(createLineObject({ points: [0, 20, 0, 0] }), 4, true)).not.toContain("middle-left");
  });
});
