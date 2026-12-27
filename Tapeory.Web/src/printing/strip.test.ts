import { describe, expect, it } from "vitest";
import { stripLengthMm, stripProblem, toLabelStrip } from "./strip";

const layout = (pitchMm: number, startMm = 0, endMm = 0) => ({ pitchMm, startMm, endMm });

describe("strip", () => {
  it("measures from edge to edge, with the space at both ends", () => {
    expect(stripLengthMm(layout(14, 3, 5), 10, 8)).toBe(3 + 7 * 14 + 10 + 5);
    expect(stripLengthMm(layout(14), 10, 1)).toBe(10);
  });

  it("knows what the server refuses", () => {
    expect(stripProblem(layout(100), 100, 10)).toBeNull();
    expect(stripProblem(layout(33.3), 33.4, 30)).toBeNull();
    expect(stripProblem(layout(100.1), 100, 10)).toBe("tooLong");
    expect(stripProblem(layout(0), 10, 2)).toBe("pitch");
    expect(stripProblem(layout(0.1), 10, 1001)).toBe("tooMany");
  });

  it("sends an inch pitch without its endless digits", () => {
    expect(toLabelStrip(layout(0.6 * 25.4 + 1e-12), []).pitchMm).toBe(15.24);
  });
});
