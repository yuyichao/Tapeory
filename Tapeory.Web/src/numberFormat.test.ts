import { describe, expect, it } from "vitest";
import { formatNumber, parseFormat } from "./numberFormat";

describe("number formats", () => {
  // The server's NumberFormatTests.cs has the same ones.
  it.each([
    [7, "02", "07"],
    [7, "03d", "007"],
    [7, "3", "  7"],
    [-3, "03", "-03"],
    [3.14159, ".2f", "3.14"],
    [0.125, ".2f", "0.13"],
    [1.005, ".2f", "1.01"],
    [2.5, "03", "2.5"],
    [1e-7, ".2f", "0.00"],
    [7, "05.1f", "007.0"],
    [28, "04X", "001C"],
    [28, "x", "1c"],
    [28, "A", "AB"],
    [28, "a", "ab"],
    [0, "A", null],
    [1.5, "A", null],
  ])("%s:%s → %s", (value, spec, expected) => expect(formatNumber(value, parseFormat(spec)!)).toBe(expected));

  it.each(["q", ".1", "099", "0 2", "2 rooms"])("doesn't know %s", (spec) => expect(parseFormat(spec)).toBeNull());
});
