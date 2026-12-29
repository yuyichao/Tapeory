import { describe, expect, it } from "vitest";
import { correctionFrom } from "./lengthCorrection";

describe("correctionFrom", () => {
  it("makes up for a print that came out too short or too long", () => {
    expect(correctionFrom(80, 79.2, 0)).toBe(1.01);
    expect(correctionFrom(80, 80.8, 0)).toBe(-0.99);
    expect(correctionFrom(80, 80, 0)).toBe(0);
  });

  it("adds to the correction the measured label was printed with", () => {
    expect(correctionFrom(80, 80, 1.01)).toBe(1.01);
    expect(correctionFrom(200, 199, 1)).toBe(1.51);
  });

  it("ignores lengths that are missing or can't be right", () => {
    expect(correctionFrom(80, null, 0)).toBeNull();
    expect(correctionFrom(80, 0, 0)).toBeNull();
    expect(correctionFrom(80, 7.9, 0)).toBeNull();
  });
});
