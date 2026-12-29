import { describe, expect, it } from "vitest";
import { presetForLoadedTape } from "./brotherMedia";

describe("presetForLoadedTape", () => {
  it.each([
    [3.5, "tze-3.5"],
    [12, "tze-12"],
    [36, "tze-36"],
    // 9 mm is also a heat-shrink tube, but far more often a tape.
    [9, "tze-9"],
    [11.7, "HSe-231"],
  ])("finds the tape for %s mm in a P-touch", (mm, id) => {
    expect(presetForLoadedTape(mm, false)?.id).toBe(id);
  });

  it("finds the continuous roll in a QL printer", () => {
    expect(presetForLoadedTape(62, true)?.id).toBe("DK-22205");
    expect(presetForLoadedTape(12, true)?.id).toBe("DK-22214");
  });

  it.each([
    [24, "2:1", "HSe-251"],
    [9, "2:1", "HSe-221"],
    [9, "3:1", "HSe-221E"],
    [18, "2:1", "HSe-241"],
    [18, "3:1", "HSe-241E"],
    [31, "3:1", "HSe-261E"],
  ] as const)("finds the %s mm heat-shrink tube that shrinks %s", (mm, tube, id) => {
    expect(presetForLoadedTape(mm, false, tube)?.id).toBe(id);
  });

  it("finds nothing for a width Brother doesn't make", () => {
    expect(presetForLoadedTape(15, false)).toBeUndefined();
    expect(presetForLoadedTape(36, true)).toBeUndefined();
    expect(presetForLoadedTape(36, false, "2:1")).toBeUndefined();
  });
});
