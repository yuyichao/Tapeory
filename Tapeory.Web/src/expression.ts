import { formatNumber, parseFormat, type NumberFormat } from "./numberFormat";

export type Value = number | string;
export type ValueOf = (name: string) => Value;

export type ExpressionErrorCode = "unclosed" | "syntax" | "default" | "format" | "notANumber" | "divisionByZero" | "letters";

/** What is wrong with an expression; `code` is the message's key under "expressions" and `params` what
 * it mentions. */
export class ExpressionError extends Error {
  constructor(
    readonly code: ExpressionErrorCode,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/** A name in an expression, and where it is in the text, with its backticks. */
export interface NameInText {
  name: string;
  start: number;
  end: number;
}

export interface Expression {
  names: NameInText[];
  /** It is one name, without a calculation. */
  single: boolean;
  format: NumberFormat | null;
  /** What to print without a value; only with a single name. */
  defaultValue?: string;
  /** Where the default starts in the text with its equals sign, or would. */
  defaultStart: number;
  calculate: (valueOf: ValueOf) => Value;
}

/** Something in double braces: an expression, or why it isn't one. */
export interface Placeholder {
  start: number;
  end: number;
  source: string;
  expression?: Expression;
  error?: ExpressionError;
}

const BARE_NAME = "[\\p{L}_][\\p{L}\\p{N}_]*(?: [\\p{L}\\p{N}_]+)*";
const IS_BARE_NAME = new RegExp(`^${BARE_NAME}$`, "u");
const TOKEN = new RegExp(`\\s*(?:(\\d+(?:\\.\\d+)?|\\.\\d+)|(${BARE_NAME})|\`([^\`{}]+)\`|(//|[-+*/%()]))`, "uy");

/** More digits than this can't be calculated with exactly. */
const NUMBER = /^\s*-?(?:\d{1,15}(?:\.\d+)?|\.\d+)\s*$/;
const TOO_LARGE = 1e15;
const MAX_DEPTH = 50;

/** A name as it stands in an expression: in backticks if it isn't made of letters, digits, underscores
 * and single spaces, starting with a letter. */
export const nameInText = (name: string): string => (IS_BARE_NAME.test(name) ? name : `\`${name}\``);

/** Hides binary rounding: 0.1 + 0.2 is 0.3 on a label. */
export const tidy = (value: number): number => (Number.isInteger(value) ? value : Number(value.toPrecision(14)));

function toNumber(value: Value): number {
  const number = typeof value === "number" ? value : NUMBER.test(value) ? Number(value) : NaN;
  if (!(Math.abs(number) < TOO_LARGE)) throw new ExpressionError("notANumber", { text: String(value) });
  return number;
}

type Calculation = (valueOf: ValueOf) => Value;

/** Reads what is in double braces: an expression with + - * / // % and parentheses (// and % round down,
 * as in Python), a number format after a colon, and a default after an equals sign. The server's
 * Expression.cs reads the same. */
function parseExpression(source: string, offset: number): Expression {
  const syntax = () => new ExpressionError("syntax", { text: source.trim() });
  const names: NameInText[] = [];
  const tokens: { kind: "number" | "name" | "operator"; text: string }[] = [];

  let end = 0;
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(source); match; match = TOKEN.exec(source)) {
    end = TOKEN.lastIndex;
    const [whole, number, bare, quoted, operator] = match;
    const name = bare ?? quoted;
    if (name !== undefined) {
      const length = whole.trimStart().length;
      names.push({ name: name.trim(), start: offset + end - length, end: offset + end });
      if (name.trim() === "") throw syntax();
      tokens.push({ kind: "name", text: name.trim() });
    } else {
      tokens.push(number !== undefined ? { kind: "number", text: number } : { kind: "operator", text: operator });
    }
  }

  const rest = /^\s*(?::([^=]*))?(?:=([^]*))?$/.exec(source.slice(end));
  if (!rest || tokens.length === 0) throw syntax();

  let position = 0;
  let depth = 0;
  const next = (...operators: string[]) => {
    const token = tokens[position];
    if (token?.kind !== "operator" || !operators.includes(token.text)) return null;
    position++;
    return token.text;
  };

  function operand(): Calculation {
    if (++depth > MAX_DEPTH) throw syntax();
    try {
      if (next("-")) {
        const value = operand();
        return (valueOf) => -toNumber(value(valueOf));
      }
      if (next("+")) {
        const value = operand();
        return (valueOf) => toNumber(value(valueOf));
      }
      if (next("(")) {
        const inner = sum();
        if (!next(")")) throw syntax();
        return inner;
      }

      const token = tokens[position++];
      if (!token || token.kind === "operator") throw syntax();
      return token.kind === "number" ? () => Number(token.text) : (valueOf) => valueOf(token.text);
    } finally {
      depth--;
    }
  }

  function chain(part: () => Calculation, operators: string[], apply: (operator: string, a: number, b: number) => number): Calculation {
    const first = part();
    const others: { operator: string; value: Calculation }[] = [];
    for (let operator = next(...operators); operator; operator = next(...operators)) others.push({ operator, value: part() });
    if (others.length === 0) return first;
    return (valueOf) =>
      others.reduce((left, { operator, value }) => toNumber(tidy(apply(operator, left, toNumber(value(valueOf))))), toNumber(first(valueOf)));
  }

  const product = () =>
    chain(operand, ["*", "/", "//", "%"], (operator, a, b) => {
      if (operator === "*") return a * b;
      if (b === 0) throw new ExpressionError("divisionByZero", { text: source.trim() });
      return operator === "/" ? a / b : operator === "//" ? Math.floor(tidy(a / b)) : a - b * Math.floor(tidy(a / b));
    });
  const sum = (): Calculation => chain(product, ["+", "-"], (operator, a, b) => (operator === "+" ? a + b : a - b));

  const calculate = sum();
  if (position < tokens.length) throw syntax();

  const spec = rest[1]?.trim() ?? "";
  const format = spec === "" ? null : parseFormat(spec);
  if (spec !== "" && !format) throw new ExpressionError("format", { format: spec });

  const single = tokens.length === 1 && names.length === 1;
  const defaultValue = rest[2]?.trim();
  if (defaultValue !== undefined && !single) throw new ExpressionError("default", { text: source.trim() });
  return { names, single, format, defaultValue, defaultStart: offset + source.length - (rest[2] === undefined ? 0 : rest[2].length + 1), calculate };
}

/** Everything in double braces in a text. Single braces are only text. */
export function placeholdersIn(text: string): Placeholder[] {
  return [...text.matchAll(/\{\{(?!\{)([^{}]*)(\}\})?/g)].map((match) => {
    const place = { start: match.index, end: match.index + match[0].length, source: match[0] };
    try {
      if (match[2] === undefined) throw new ExpressionError("unclosed", { text: match[0] });
      return { ...place, expression: parseExpression(match[1], match.index + 2) };
    } catch (error) {
      if (error instanceof ExpressionError) return { ...place, error };
      throw error;
    }
  });
}

/** Puts something in the place of everything in double braces. */
export function replacePlaceholders(text: string, replacement: (placeholder: Placeholder) => string): string {
  let result = "";
  let end = 0;
  for (const placeholder of placeholdersIn(text)) {
    result += text.slice(end, placeholder.start) + replacement(placeholder);
    end = placeholder.end;
  }
  return result + text.slice(end);
}

/** What an expression prints: nothing if one of its names has no value. */
export function printExpression({ expression, error }: Placeholder, valueOf: ValueOf): string {
  if (!expression) throw error!;
  if (expression.names.some(({ name }) => valueOf(name) === "")) return "";

  const value = expression.calculate(valueOf);
  if (!expression.format && typeof value === "string") return value;
  const number = toNumber(value);
  if (!expression.format) return String(number);
  const text = formatNumber(number, expression.format);
  if (text === null) throw new ExpressionError("letters", { value: number });
  return text;
}
