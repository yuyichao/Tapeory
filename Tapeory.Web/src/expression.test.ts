import { describe, expect, it } from "vitest";
import { ExpressionError, nameInText, placeholdersIn, printExpression, replacePlaceholders } from "./expression";

const VALUES: Record<string, string | number> = {
  n: 7, side: "L", big: 28, low: -3, port: "07", "the room": "4", "serial-no": "12", "1": "9", none: "", long: "1234567890123456789", id: "123456789012345",
};
const print = (text: string) => replacePlaceholders(text, (placeholder) => printExpression(placeholder, (name) => VALUES[name]));

function codeOf(text: string) {
  try {
    print(text);
  } catch (error) {
    if (error instanceof ExpressionError) return error.code;
    throw error;
  }
  return null;
}

// The server's ExpressionTests.cs has the same ones.
describe("expressions", () => {
  it.each([
    ["Port {{n}}", "Port 7"],
    ["{{n:02}}/{{big:03}}", "07/028"],
    ["{{ n : 02 }}", "07"],
    ["{{n:}}", "7"],
    ["{{low:03}}", "-03"],
    ["{{n/2:.2f}}", "3.50"],
    ["{{n/3}}", "2.3333333333333"],
    ["{{side}}{{n:A}}", "LG"],
    ["{{(n-1)//4+1}}.{{(n-1)%4+1}}", "2.3"],
    ["{{-n+2*(big-n)}}", "35"],
    ["{{low//2}} {{low%2}}", "-2 1"],
    ["{{0.1+0.2}} {{.5*n}}", "0.3 3.5"],
    ["{{port}} {{port+1}} {{port+24:03}}", "07 8 031"],
    ["{{the room}} {{the room*2}}", "4 8"],
    ["{{`serial-no`}} {{`serial-no`+1:03}} {{`1`}} {{1}}", "12 013 9 1"],
    ["{{none}}{{none+1}}{{none:02}}|", "|"],
    ["{{long}} {{id+1}}", "1234567890123456789 123456789012346"],
    ["{n} {{{n}}} {{{{n}}}}", "{n} {7} {{7}}"],
    ["no names }}", "no names }}"],
  ])("%s → %s", (text, expected) => expect(print(text)).toBe(expected));

  it.each([
    ["{{n", "unclosed"],
    ["{{n}", "unclosed"],
    ["{{a{n}b}}", "unclosed"],
    ["{{}}", "syntax"],
    ["{{n+}}", "syntax"],
    ["{{2 n}}", "syntax"],
    ["{{(n}}", "syntax"],
    ["{{n!}}", "syntax"],
    ["{{n.x}}", "syntax"],
    ["{{:02}}", "syntax"],
    ["{{` `}}", "syntax"],
    [`{{${"(".repeat(60)}n${")".repeat(60)}}}`, "syntax"],
    ["{{n+1=5}}", "default"],
    ["{{n:q}}", "format"],
    ["{{n:.1}}", "format"],
    ["{{n:B 204}}", "format"],
    ["{{side+1}}", "notANumber"],
    ["{{side:02}}", "notANumber"],
    ["{{long:020}}", "notANumber"],
    ["{{id*10}}", "notANumber"],
    ["{{12345678901234567}}", "notANumber"],
    ["{{n/0}}", "divisionByZero"],
    ["{{n-7:A}}", "letters"],
  ])("%s is refused", (text, code) => expect(codeOf(text)).toBe(code));

  it("says where names and defaults are", () => {
    const text = "A {{ `a b-c` : 02 = x: y }}{{n*n}}";
    const [first, second] = placeholdersIn(text);
    expect(first.expression).toMatchObject({ single: true, defaultValue: "x: y" });
    expect(text.slice(first.expression!.names[0].start, first.expression!.names[0].end)).toBe("`a b-c`");
    expect(text.slice(first.expression!.defaultStart, first.end)).toBe("= x: y }}");
    expect(second.expression!.names.map(({ start, end }) => text.slice(start, end))).toEqual(["n", "n"]);
    expect(second.expression!.single).toBe(false);
  });

  it("puts names in backticks that need them", () => {
    expect(["port", "the room", "Größe 2", "serial-no", "2nd", "a  b"].map(nameInText)).toEqual(["port", "the room", "Größe 2", "`serial-no`", "`2nd`", "`a  b`"]);
  });
});
