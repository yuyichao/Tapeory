import type { BulkRow, FieldInfo, LabelKey } from "./bulkPrint";

/** The most labels one numbering makes, like the rows of a file. */
export const MAX_NUMBERED_LABELS = 5000;

/** Counts from one number to another, or goes through a list of texts. */
export interface NumberingVariable {
  name: string;
  kind: "number" | "list";
  from: number;
  /** Included; smaller than `from` to count down. */
  to: number;
  /** The distance between two numbers, always positive. */
  step: number;
  /** The list, separated by commas, or one per line. */
  values: string;
}

/** How to fill the fields of a series of labels. */
export interface Numbering {
  variables: NumberingVariable[];
  /** "nested": every combination, the last variable changing fastest. "parallel": all advance together. */
  combine: "nested" | "parallel";
  /** Field name → its text, with variables and calculations in braces: "Port {n:02}". */
  patterns: Record<string, string>;
}

export type NumberingErrorCode =
  | "variableName"
  | "variableTwice"
  | "variableNumbers"
  | "variableEmpty"
  | "lengthsDiffer"
  | "tooMany"
  | "unclosed"
  | "syntax"
  | "unknown"
  | "notANumber"
  | "divisionByZero"
  | "format"
  | "letters";

/** Why no labels can be made; `code` is the message's key and `params` what it mentions. */
export class NumberingError extends Error {
  constructor(
    readonly code: NumberingErrorCode,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

type Value = number | string;
type Values = ReadonlyMap<string, Value>;

const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([\p{L}_][\p{L}\p{N}_]*)|(\/\/|[-+*/%()]))/uy;

/** Hides binary rounding: 0.1 + 0.2 is 0.3 on a label. */
const tidy = (value: number) => Number(value.toPrecision(12));

/** Works out an expression: + - * / // % and parentheses; // and % round down, as in Python. */
function evaluate(source: string, values: Values): Value {
  const tokens: { kind: "number" | "name" | "operator"; text: string }[] = [];
  TOKEN.lastIndex = 0;

  while (TOKEN.lastIndex < source.trimEnd().length) {
    const match = TOKEN.exec(source);
    if (!match) throw new NumberingError("syntax", { text: source.trim() });
    tokens.push(
      match[1] !== undefined
        ? { kind: "number", text: match[1] }
        : match[2] !== undefined
          ? { kind: "name", text: match[2] }
          : { kind: "operator", text: match[3] },
    );
  }

  let position = 0;
  const next = (...operators: string[]) => {
    const token = tokens[position];
    if (token?.kind !== "operator" || !operators.includes(token.text)) return null;
    position++;
    return token.text;
  };

  const number = (value: Value): number => {
    const result = typeof value === "number" ? value : value.trim() === "" ? NaN : Number(value);
    if (!Number.isFinite(result)) throw new NumberingError("notANumber", { text: String(value) });
    return result;
  };

  function operand(): Value {
    if (next("-")) return -number(operand());
    if (next("+")) return number(operand());

    if (next("(")) {
      const inner = sum();
      if (!next(")")) throw new NumberingError("syntax", { text: source.trim() });
      return inner;
    }

    const token = tokens[position++];
    if (token?.kind === "number") return Number(token.text);
    if (token?.kind !== "name") throw new NumberingError("syntax", { text: source.trim() });
    const value = values.get(token.text);
    if (value === undefined) throw new NumberingError("unknown", { name: token.text });
    return value;
  }

  function product(): Value {
    let left = operand();
    for (let operator = next("*", "/", "//", "%"); operator; operator = next("*", "/", "//", "%")) {
      const a = number(left);
      const b = number(operand());
      if (operator !== "*" && b === 0) throw new NumberingError("divisionByZero", { text: source.trim() });
      left = tidy(operator === "*" ? a * b : operator === "/" ? a / b : operator === "//" ? Math.floor(tidy(a / b)) : a - b * Math.floor(tidy(a / b)));
    }
    return left;
  }

  function sum(): Value {
    let left = product();
    for (let operator = next("+", "-"); operator; operator = next("+", "-")) {
      const a = number(left);
      const b = number(product());
      left = tidy(operator === "+" ? a + b : a - b);
    }
    return left;
  }

  const result = sum();
  if (position < tokens.length) throw new NumberingError("syntax", { text: source.trim() });
  return result;
}

/** 1 → A, 26 → Z, 27 → AA. */
function letters(value: number): string {
  if (!Number.isInteger(value) || value < 1) throw new NumberingError("letters", { value });
  let result = "";
  for (let n = value; n > 0; n = Math.floor((n - 1) / 26)) result = String.fromCharCode(65 + ((n - 1) % 26)) + result;
  return result;
}

/** ":02" two digits, ":.1" one decimal, ":A" or ":a" letters, ":X" or ":x" hexadecimal (":04X"). */
function format(value: Value, spec: string): string {
  if (spec === "") return String(value);

  const match = /^(0+$|0?)(\d*)(?:\.(\d))?([AaXx]?)$/.exec(spec);
  if (!match) throw new NumberingError("format", { format: spec });
  const [, zeros, digits, decimals, type] = match;
  const width = digits ? Number(digits) : zeros.length;
  if (width > 50) throw new NumberingError("format", { format: spec });

  const number = typeof value === "number" ? value : value.trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(number)) throw new NumberingError("notANumber", { text: String(value) });

  let text: string;
  if (type === "A") text = letters(number);
  else if (type === "a") text = letters(number).toLowerCase();
  else if (type) text = type === "X" ? Math.abs(Math.trunc(number)).toString(16).toUpperCase() : Math.abs(Math.trunc(number)).toString(16);
  else text = decimals ? Math.abs(number).toFixed(Number(decimals)) : String(Math.abs(number));

  const sign = number < 0 ? "-" : "";
  return zeros ? sign + text.padStart(width - sign.length, "0") : (sign + text).padStart(width, " ");
}

/** Fills a pattern in: everything in braces is worked out, "{{" and "}}" stand for the braces themselves. */
export function fillPattern(pattern: string, values: Values): string {
  return pattern.replace(/\{\{|\}\}|\{([^{}]*)(\}?)/g, (match, inside: string | undefined, end: string) => {
    if (match === "{{" || match === "}}") return match[0];
    if (!end) throw new NumberingError("unclosed", { text: match });
    const colon = inside!.indexOf(":");
    const expression = colon < 0 ? inside! : inside!.slice(0, colon);
    if (expression.trim() === "") throw new NumberingError("syntax", { text: match });
    return format(evaluate(expression, values), colon < 0 ? "" : inside!.slice(colon + 1).trim());
  });
}

/** How many values a variable has, and the one at an index. */
function valuesOf(variable: NumberingVariable): { count: number; at: (index: number) => Value } {
  if (variable.kind === "list") {
    const items = variable.values
      .split(variable.values.trim().includes("\n") ? "\n" : ",")
      .map((item) => item.trim())
      .filter((item) => item !== "");
    if (items.length === 0) throw new NumberingError("variableEmpty", { name: variable.name });
    return { count: items.length, at: (index) => items[index] };
  }

  const { from, to, step } = variable;
  if (![from, to, step].every(Number.isFinite) || step <= 0) throw new NumberingError("variableNumbers", { name: variable.name });
  const direction = to < from ? -step : step;
  return { count: Math.floor(tidy((to - from) / direction)) + 1, at: (index) => tidy(from + index * direction) };
}

/** The labels of a numbering. A field without a pattern isn't set, so its default is printed. */
export function numberLabels(numbering: Numbering, fields: Pick<FieldInfo, "name">[]): BulkRow[] {
  const names = new Set<string>();
  for (const { name } of numbering.variables) {
    if (!NAME.test(name)) throw new NumberingError("variableName", { name });
    if (names.has(name)) throw new NumberingError("variableTwice", { name });
    names.add(name);
  }

  const variables = numbering.variables.map((variable) => ({ name: variable.name, ...valuesOf(variable) }));
  const nested = numbering.combine === "nested";
  if (!nested && variables.some(({ count }) => count !== variables[0].count)) {
    throw new NumberingError("lengthsDiffer", { counts: variables.map(({ name, count }) => `${name}: ${count}`).join(", ") });
  }

  const total = nested ? variables.reduce((product, { count }) => product * count, 1) : (variables[0]?.count ?? 1);
  if (total > MAX_NUMBERED_LABELS) throw new NumberingError("tooMany", { total, max: MAX_NUMBERED_LABELS });

  return Array.from({ length: total }, (_, index) => {
    const values = new Map<string, Value>();
    let rest = index;
    for (const { name, count, at } of [...variables].reverse()) {
      values.set(name, at(nested ? rest % count : index));
      rest = Math.floor(rest / count);
    }

    const filled = fields
      .filter(({ name }) => numbering.patterns[name])
      .map(({ name }) => [name, fillPattern(numbering.patterns[name], values)]);
    return { fileRow: index + 1, values: Object.fromEntries(filled), quantity: 1, quantityError: false };
  });
}

export function newVariable(taken: string[]): NumberingVariable {
  const name = [..."nmkabcdefghijlopqrstuvwxyz"].find((letter) => !taken.includes(letter)) ?? `n${taken.length + 1}`;
  return { name, kind: "number", from: 1, to: 10, step: 1, values: "" };
}

const escapeBraces = (text: string) => text.replace(/[{}]/g, "$&$&");

/** Something to start with: the first field counts from 1 to 10, in the style of its default ("Port 01"). */
export function defaultNumbering(fields: FieldInfo[]): Numbering {
  const patterns = Object.fromEntries(fields.map((field) => [field.name, escapeBraces(field.defaultValue ?? "")]));
  const first = fields[0];

  if (first) {
    const digits = /\d+$/.exec(first.defaultValue ?? "")?.[0];
    const number = digits?.startsWith("0") ? `{n:0${digits.length}}` : "{n}";
    patterns[first.name] = digits ? patterns[first.name].slice(0, -digits.length) + number : number;
  }

  return { variables: [newVariable([])], combine: "nested", patterns };
}

/** A numbering that goes on from a text: "Port 01" counts from 01, "Pump" gets a number at its end. */
export function numberingForText(text: string, field: string): Numbering {
  const digits = /\d+$/.exec(text)?.[0] ?? "";
  const from = digits === "" || digits.length > 9 ? 1 : Number(digits);
  const number = digits.startsWith("0") && digits.length > 1 ? `{n:0${digits.length}}` : "{n}";
  const pattern =
    digits.length > 9 || digits === "" ? `${escapeBraces(text)} {n}` : escapeBraces(text.slice(0, -digits.length)) + number;

  return { variables: [{ ...newVariable([]), from, to: from + 9 }], combine: "nested", patterns: { [field]: pattern } };
}

const storageKey = (label: LabelKey) => `tapeory.bulkPrint.numbering.${label}`;

/** Remembers the numbering per template, to go on from it next time. */
export function rememberNumbering(label: LabelKey, numbering: Numbering) {
  try {
    localStorage.setItem(storageKey(label), JSON.stringify(numbering));
  } catch {
    // Remembering is a convenience.
  }
}

/** The numbering used last for this template, or one to start with. */
export function initialNumbering(label: LabelKey, fields: FieldInfo[]): Numbering {
  const start = defaultNumbering(fields);
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(label)) ?? "null") as Numbering | null;
    if (saved && Array.isArray(saved.variables) && fields.some((field) => saved.patterns?.[field.name])) return saved;
  } catch {
    // Unreadable: start afresh.
  }
  return start;
}
