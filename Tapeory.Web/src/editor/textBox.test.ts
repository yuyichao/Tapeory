import { describe, expect, it } from "vitest";
import { createDynamicFieldObject, createRectObject, createTextObject } from "./document";
import { fitBox, followText, placeNewText, resizeBox, textSize } from "./textBox";
import type { TextObject } from "./types";

// Without a canvas, every character counts as 0.55 of the font size wide.
const text = (overrides: Partial<TextObject> = {}) => createTextObject({ text: "Pump", fontSize: 10, ...overrides });

describe("textSize", () => {
  it("holds the longest line, and all lines", () => {
    const one = textSize(text());
    const two = textSize(text({ text: "Pump\nPump 12" }));
    expect(one.width).toBeCloseTo(4 * 0.55 * 3.52778, 0);
    expect(one.height).toBeCloseTo(1.2 * 3.52778, 1);
    expect(two.width).toBeGreaterThan(one.width * 1.7);
    expect(two.height).toBeCloseTo(one.height * 2, 1);
  });

  it("holds the wrapped lines in the width the box has", () => {
    const wrapped = text({ text: "Pump room east", fit: "wrap", width: 20 });
    expect(textSize(wrapped).height).toBeCloseTo(textSize(text()).height * 2, 1);
  });

  it("holds a field's name and its default", () => {
    const name = textSize(createDynamicFieldObject({ fieldName: "n" }));
    const longer = textSize(createDynamicFieldObject({ fieldName: "n", defaultValue: "Building 12" }));
    expect(longer.width).toBeGreaterThan(name.width);
  });
});

describe("resizeBox", () => {
  it("leaves the text where it is, however it is aligned and turned", () => {
    const box = { x: 10, y: 10, width: 20, height: 10 };
    expect(resizeBox(text({ ...box }), { width: 10 })).toMatchObject({ x: 10, y: 10, width: 10, height: 10 });
    expect(resizeBox(text({ ...box, align: "center" }), { width: 10 })).toMatchObject({ x: 15, y: 10 });
    expect(resizeBox(text({ ...box, align: "right", verticalAlign: "bottom" }), { width: 10, height: 4 })).toMatchObject({ x: 20, y: 16 });
    expect(resizeBox(text({ ...box, align: "right", rotation: 90 }), { width: 10 })).toMatchObject({ x: 10, y: 20 });
  });
});

describe("followText", () => {
  it("resizes a box that was as large as the text, in the direction it was", () => {
    const before = fitBox(text(), "width", "height");
    const after = { ...before, text: "Pump 3\nspare" };
    expect(followText(before, after)).toMatchObject(textSize(after));

    const wide = { ...before, width: 40 };
    const changed = { ...wide, text: "Pump 3\nspare" };
    expect(followText(wide, changed)).toMatchObject({ width: 40, height: textSize(changed).height });
  });

  it("leaves a box alone that was given its size, or holds a fitted text", () => {
    const chosen = text({ width: 30, height: 8 });
    const after = { ...chosen, text: "Pump 3" };
    expect(followText(chosen, after)).toBe(after);

    const fixed = fitBox(text({ fit: "shrink" }), "width", "height");
    const longer = { ...fixed, text: "Pump 3" };
    expect(followText(fixed, longer)).toBe(longer);

    const rect = createRectObject();
    expect(followText(rect, rect)).toBe(rect);
  });

  it("makes a larger box as large as a text that outgrows it", () => {
    const chosen = text({ width: 30, height: 6, y: 10, verticalAlign: "middle" });
    const after = { ...chosen, text: "Pump 3\nspare\nbroken" };
    const { height } = textSize(after);
    const grown = followText(chosen, after);
    expect(grown).toMatchObject({ width: 30, height });
    // Around the same middle.
    expect((grown as TextObject).y).toBeCloseTo(13 - height / 2, 2);

    const small = { ...chosen, height: 2 };
    const more = { ...small, text: "Pump 3\nspare" };
    expect(followText(small, more)).toBe(more);
  });

  it("only makes the box of a field larger, up to the label", () => {
    const field = fitBox(createDynamicFieldObject({ fieldName: "port" }), "width", "height");
    const shorter = { ...field, fieldName: "n" };
    expect(followText(field, shorter, 60)).toBe(shorter);
    expect(followText(field, { ...field, fieldName: "port_number" }, 60).type).toBe("dynamicField");
    expect(followText(field, { ...field, fieldName: "port_number_of_the_switch_in_the_rack" }, 60)).toMatchObject({ width: 60 });
  });
});

describe("placeNewText", () => {
  it("puts a text of its own size in the middle", () => {
    const placed = placeNewText(text(), 62, 29);
    expect(placed).toMatchObject(textSize(text()));
    expect(placed.x + placed.width / 2).toBeCloseTo(31, 1);
    expect(placed.y + placed.height / 2).toBeCloseTo(14.5, 1);
  });

  it("starts smaller on a narrow tape", () => {
    const placed = placeNewText(text({ fontSize: 12 }), 60, 6);
    expect(placed.fontSize).toBe(9);
    expect(placed.y).toBeGreaterThanOrEqual(1);
    expect(placed.y + placed.height).toBeLessThanOrEqual(5.01);
  });
});
