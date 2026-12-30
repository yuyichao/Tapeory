import { beforeEach, describe, expect, it } from "vitest";
import { ExpressionError } from "../expression";
import {
  defaultNumbering,
  fillPattern,
  initialNumbering,
  numberLabels,
  NumberingError,
  rememberNumbering,
  type Numbering,
  type NumberingVariable,
  numberingForText,
  withNumbers,
} from "./numbering";

const count = (name: string, from: number, to: number, step = 1): NumberingVariable => ({ name, kind: "number", from, to, step, values: "" });
const list = (name: string, values: string): NumberingVariable => ({ name, kind: "list", from: 0, to: 0, step: 1, values });
const field = (name: string, defaultValue: string | null = null) => ({ name, label: null, defaultValue, required: false });

function texts(variables: NumberingVariable[], pattern: string, combine: Numbering["combine"] = "nested"): string[] {
  return numberLabels({ variables, combine, patterns: { a: pattern } }, [field("a")]).map((row) => row.values.a);
}

function errorOf(action: () => unknown) {
  try {
    action();
  } catch (error) {
    if (error instanceof NumberingError || error instanceof ExpressionError) return { code: error.code, ...error.params };
    throw error;
  }
  return null;
}

describe("fillPattern", () => {
  const fill = (pattern: string) => fillPattern(pattern, new Map<string, number | string>([["n", 7], ["side", "L"]]));

  it("works out what is in double braces", () => {
    expect(fill("{{side}}{{n:02}} rack {{(n-1)//4+1}} {n}")).toBe("L07 rack 2 {n}");
    expect(fill("no variables")).toBe("no variables");
  });

  it.each([
    ["{{n", "unclosed"],
    ["{{n+}}", "syntax"],
    ["{{side+1}}", "notANumber"],
    ["{{m}}", "unknown"],
    ["{{n 2}}", "unknown"],
    ["{{n=5}}", "default"],
  ])("%s is refused", (pattern, code) => expect(errorOf(() => fill(pattern))?.code).toBe(code));
});

describe("numberLabels", () => {
  it("counts up, down and in steps, with the last number included", () => {
    expect(texts([count("n", 1, 3)], "{{n}}")).toEqual(["1", "2", "3"]);
    expect(texts([count("n", 3, 1)], "{{n}}")).toEqual(["3", "2", "1"]);
    expect(texts([count("n", 0, 25, 10)], "{{n}}")).toEqual(["0", "10", "20"]);
    expect(texts([count("n", 0, 0.3, 0.1)], "{{n}}")).toEqual(["0", "0.1", "0.2", "0.3"]);
  });

  it("goes through every combination, the last variable changing fastest", () => {
    expect(texts([list("rack", "A, B"), count("n", 1, 3)], "{{rack}}{{n}}")).toEqual(["A1", "A2", "A3", "B1", "B2", "B3"]);
  });

  it("advances variables together", () => {
    expect(texts([list("name", "In\nOut, left"), count("n", 5, 6)], "{{n}} {{name}}", "parallel")).toEqual(["5 In", "6 Out, left"]);
    expect(errorOf(() => texts([count("n", 1, 3), count("m", 1, 2)], "{{n}}", "parallel"))).toEqual({
      code: "lengthsDiffer",
      counts: "n: 3, m: 2",
    });
  });

  it("fills several fields, and leaves one without a pattern to its default", () => {
    const rows = numberLabels({ variables: [count("n", 1, 2)], combine: "nested", patterns: { a: "Port {{n}}", b: "10.0.0.{{n+10}}", c: "" } }, [
      field("a"),
      field("b"),
      field("c"),
    ]);
    expect(rows.map((row) => row.values)).toEqual([
      { a: "Port 1", b: "10.0.0.11" },
      { a: "Port 2", b: "10.0.0.12" },
    ]);
  });

  it("refuses variables that don't work, before making any label", () => {
    expect(errorOf(() => texts([count("n", 1, 100), count("m", 1, 100)], "{{n}}"))).toEqual({ code: "tooMany", total: 10000, max: 5000 });
    expect(errorOf(() => texts([count("n", 1, 1e12)], "{{n}}"))?.code).toBe("tooMany");
    expect(errorOf(() => texts([count("n", 1, 3, 0)], "{{n}}"))?.code).toBe("variableNumbers");
    expect(errorOf(() => texts([count("1x", 1, 3)], "x"))?.code).toBe("variableName");
    expect(errorOf(() => texts([count("n", 1, 3), list("n", "a")], "{{n}}"))?.code).toBe("variableTwice");
    expect(errorOf(() => texts([list("side", " , ")], "{{side}}"))?.code).toBe("variableEmpty");
  });
});

describe("what the form starts with", () => {
  beforeEach(() => localStorage.clear());

  it("continues the style of the first field's default", () => {
    expect(defaultNumbering([field("a", "Port 01"), field("b", "{x}")]).patterns).toEqual({ a: "Port {{n:02}}", b: "{x}" });
    expect(defaultNumbering([field("a", "Port 1")]).patterns).toEqual({ a: "Port {{n}}" });
    expect(defaultNumbering([field("a", "Name")]).patterns).toEqual({ a: "{{n}}" });
  });

  it("counts the fields that are numbers on the label", () => {
    const text = (template: string) => ({ type: "dynamicField", template });
    const editorJson = JSON.stringify({ objects: [text("{{name}} {{rack:02}}"), text("{{port}}–{{port+23}} {{`serial-no`:04}}"), { type: "rect" }] });
    const fields = withNumbers([field("name", "Hall"), field("rack"), field("port", "25"), field("serial-no")], editorJson);
    expect(fields.map(({ isNumber }) => isNumber ?? false)).toEqual([false, true, true, true]);

    const numbering = defaultNumbering(fields);
    expect(numbering).toEqual({
      variables: [count("rack", 1, 1), count("port", 25, 25), count("n", 1, 10)],
      combine: "nested",
      patterns: { name: "Hall", rack: "{{rack}}", port: "{{port}}", "serial-no": "{{n}}" },
    });
    expect(numberLabels(numbering, fields)[1].values).toEqual({ name: "Hall", rack: "1", port: "25", "serial-no": "2" });

    expect(withNumbers([field("a")], "not a design")).toEqual([field("a")]);
    expect(withNumbers([field("a")], "{}")).toEqual([field("a")]);
  });

  it("takes the last one used, unless the template's fields are others now", () => {
    const used: Numbering = { variables: [count("k", 5, 9)], combine: "parallel", patterns: { a: "{{k}}" } };
    rememberNumbering(5, used);
    expect(initialNumbering(5, [field("a")])).toEqual(used);
    expect(initialNumbering(6, [field("a")])).toEqual(defaultNumbering([field("a")]));
    expect(initialNumbering(5, [field("other")])).toEqual(defaultNumbering([field("other")]));
  });
});

describe("numberingForText", () => {
  const first = (text: string) => {
    const numbering = numberingForText(text, "text");
    const labels = numberLabels(numbering, [{ name: "text" }]);
    return [labels.length, labels[0].values.text, labels[1].values.text];
  };

  it("goes on from the number at the end of the text", () => {
    expect(first("Port 08")).toEqual([10, "Port 08", "Port 09"]);
    expect(first("Rack {A} 12")).toEqual([10, "Rack {A} 12", "Rack {A} 13"]);
    expect(first("0")).toEqual([10, "0", "1"]);
    expect(first("Pump")).toEqual([10, "Pump 1", "Pump 2"]);
    expect(first("S/N 12345678901234")).toEqual([10, "S/N 12345678901234 1", "S/N 12345678901234 2"]);
  });
});
