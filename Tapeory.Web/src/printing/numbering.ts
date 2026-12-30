import { ExpressionError, placeholdersIn, printExpression, replacePlaceholders, tidy, type Value } from "../expression";
import type { DynamicFieldObject, LabelDocument } from "../editor/types";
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
  /** Field name → its text, with variables and calculations in double braces: "Port {{n:02}}". */
  patterns: Record<string, string>;
}

export type NumberingErrorCode =
  | "variableName"
  | "variableTwice"
  | "variableNumbers"
  | "variableEmpty"
  | "lengthsDiffer"
  | "tooMany"
  | "unknown";

/** Why no labels can be made; `code` is the message's key and `params` what it mentions. */
export class NumberingError extends Error {
  constructor(
    readonly code: NumberingErrorCode,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

/** Fills a pattern in: everything in double braces is worked out. */
export function fillPattern(pattern: string, values: ReadonlyMap<string, Value>): string {
  return replacePlaceholders(pattern, (placeholder) => {
    // A variable always has a value.
    if (placeholder.expression?.defaultValue !== undefined) throw new ExpressionError("default", { text: placeholder.source });
    return printExpression(placeholder, (name) => {
      const value = values.get(name);
      if (value === undefined) throw new NumberingError("unknown", { name });
      return value;
    });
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

/** Marks the fields that the texts of a label use as numbers. */
export function withNumbers(fields: FieldInfo[], editorJson: string): FieldInfo[] {
  let texts: string[];
  try {
    const { objects } = JSON.parse(editorJson) as LabelDocument;
    texts = objects.filter((object): object is DynamicFieldObject => object.type === "dynamicField" && !object.hidden).map(({ template }) => template ?? "");
  } catch {
    return fields;
  }

  const numbers = new Set(
    texts
      .flatMap(placeholdersIn)
      .flatMap(({ expression }) => (expression && (!expression.single || expression.format) ? expression.names.map(({ name }) => name) : [])),
  );
  return fields.map((field) => (numbers.has(field.name) ? { ...field, isNumber: true } : field));
}

/** Something to start with for fields that are numbers: each counts by itself, in a variable of its own
 * name if that can be one. The last one makes ten labels, the others wait for how far they go. */
function countFields(fields: FieldInfo[], numbers: FieldInfo[]): Numbering {
  const patterns = Object.fromEntries(fields.map((field) => [field.name, field.defaultValue ?? ""]));
  const taken = fields.map(({ name }) => name);

  const variables = numbers.map((field, index) => {
    const free = newVariable(taken);
    const name = NAME.test(field.name) ? field.name : free.name;
    taken.push(name);
    patterns[field.name] = `{{${name}}}`;
    const from = /^\d{1,9}$/.test(field.defaultValue ?? "") ? Number(field.defaultValue) : 1;
    return { ...free, name, from, to: index === numbers.length - 1 ? from + 9 : from };
  });
  return { variables, combine: "nested", patterns };
}

/** Something to start with: the first field counts from 1 to 10, in the style of its default ("Port 01"), or
 * those do that are numbers on the label. */
export function defaultNumbering(fields: FieldInfo[]): Numbering {
  const numbers = fields.filter((field) => field.isNumber);
  if (numbers.length > 0) return countFields(fields, numbers);

  const patterns = Object.fromEntries(fields.map((field) => [field.name, field.defaultValue ?? ""]));
  const first = fields[0];

  if (first) {
    const digits = /\d+$/.exec(first.defaultValue ?? "")?.[0];
    const number = digits?.startsWith("0") ? `{{n:0${digits.length}}}` : "{{n}}";
    patterns[first.name] = digits ? patterns[first.name].slice(0, -digits.length) + number : number;
  }

  return { variables: [newVariable([])], combine: "nested", patterns };
}

/** A numbering that goes on from a text: "Port 01" counts from 01, "Pump" gets a number at its end. */
export function numberingForText(text: string, field: string): Numbering {
  const digits = /\d+$/.exec(text)?.[0] ?? "";
  const from = digits === "" || digits.length > 9 ? 1 : Number(digits);
  const number = digits.startsWith("0") && digits.length > 1 ? `{{n:0${digits.length}}}` : "{{n}}";
  const pattern =
    digits.length > 9 || digits === "" ? `${text} {{n}}` : text.slice(0, -digits.length) + number;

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
    if (saved && Array.isArray(saved.variables) && fields.some((field) => saved.patterns?.[field.name]?.includes("{{"))) return saved;
  } catch {
    // Unreadable: start afresh.
  }
  return start;
}
