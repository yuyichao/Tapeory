import { ExpressionError, nameInText, placeholdersIn, printExpression, replacePlaceholders } from "../expression";
import type { DynamicFieldObject, FieldDefinition, LabelObjectPatch, TextObject } from "./types";

/** A text has fields in double braces: "Port {{port}}", also in a calculation, with a number format or
 * with a default: "{{port+24:02}}", "{{port=12}}". The server's FieldText.cs reads the same. */
const inText = (name: string) => `{{${nameInText(name)}}}`;

/** The names in a text, each once, in their order. */
export function namesIn(text: string): string[] {
  return [...new Set(placeholdersIn(text).flatMap(({ expression }) => expression?.names.map(({ name }) => name) ?? []))];
}

/** The defaults that are given in a text, by name; the first one if there are several. */
function defaultsIn(text: string): Map<string, string> {
  const defaults = new Map<string, string>();
  for (const { expression } of placeholdersIn(text)) {
    if (expression?.defaultValue !== undefined && !defaults.has(expression.names[0].name)) defaults.set(expression.names[0].name, expression.defaultValue);
  }
  return defaults;
}

/** What a field object prints, with the names of its fields. */
export const fieldText = (object: DynamicFieldObject): string => object.template ?? inText(object.fieldName);

/** The fields an object prints. */
export function fieldsOf(object: DynamicFieldObject): FieldDefinition[] {
  const all = definitions(object);
  if (object.template === undefined) return all.slice(0, 1);
  const defaults = defaultsIn(object.template);
  return namesIn(object.template).map((name) => {
    const field = all.find((other) => other.name === name) ?? newField(name);
    const value = defaults.get(name);
    // The space at the end of one that is being typed isn't a difference.
    return value === undefined || value === field.defaultValue.trim() ? field : { ...field, defaultValue: value };
  });
}

/** The text with a value for each field, or its name in brackets. What can't be worked out stays as it is. */
export function sampleText(object: DynamicFieldObject): string {
  if (object.template === undefined) return object.defaultValue || `[${object.fieldName}]`;
  const values = defaultValues(object);
  return replacePlaceholders(object.template, (placeholder) => {
    const { source, expression } = placeholder;
    if (!expression) return source;
    if (expression.names.some(({ name }) => !values(name))) return `[${expression.single ? expression.names[0].name : source.slice(2, -2).trim()}]`;
    try {
      return printExpression(placeholder, values);
    } catch {
      return source;
    }
  });
}

/** What is wrong with the text of a field object, if anything: with what is in it, or with its defaults. */
export function textError(object: DynamicFieldObject): ExpressionError | null {
  const values = defaultValues(object);
  for (const placeholder of placeholdersIn(object.template ?? "")) {
    try {
      printExpression(placeholder, values);
    } catch (error) {
      if (error instanceof ExpressionError) return error;
      throw error;
    }
  }
  return null;
}

function defaultValues(object: DynamicFieldObject): (name: string) => string {
  const defaults = new Map(fieldsOf(object).map(({ name, defaultValue }) => [name, defaultValue]));
  return (name) => defaults.get(name) ?? "";
}

const newField = (name: string): FieldDefinition => ({ name, label: "", defaultValue: "", required: true });

/** Everything the object knows about fields, also about those that aren't in its text at the moment. */
function definitions({ fieldName, label, defaultValue, required, moreFields }: DynamicFieldObject): FieldDefinition[] {
  return [{ name: fieldName, label, defaultValue, required }, ...(moreFields ?? [])];
}

/** The first field is where a label with a single one has always had it. */
function store(template: string, used: FieldDefinition[], unused: FieldDefinition[]): LabelObjectPatch {
  const [first, ...others] = [...used, ...unused];
  const alone = used.length === 1 && others.length === 0 && template === inText(first.name);
  return {
    template: alone ? undefined : template,
    fieldName: first.name,
    label: first.label,
    defaultValue: first.defaultValue,
    required: first.required,
    moreFields: others.length > 0 ? others : undefined,
  };
}

/**
 * Another text for a field object. A name that takes the place of another one keeps what was set
 * for it, and what was set for a field that is taken out is kept in case it comes back. A default
 * that is given in the text goes with the text.
 */
export function withFieldText(object: DynamicFieldObject, template: string): LabelObjectPatch {
  // An old field can have a name that would be read differently in a text.
  const before = object.template === undefined ? [object.fieldName] : namesIn(object.template);
  const defaultsBefore = defaultsIn(object.template ?? "");
  const defaults = defaultsIn(template);
  const after = namesIn(template);
  const all = definitions(object).map((field) => (defaultsBefore.has(field.name) ? { ...field, defaultValue: "" } : field));
  const known = (name: string) => all.find((field) => field.name === name);

  const changed = before.length === after.length ? after.filter((name, index) => name !== before[index]) : [];
  const renamed = changed.length === 1 && !known(changed[0]) ? before[after.indexOf(changed[0])] : null;

  const used = after.map((name) => {
    const field = { ...(known(renamed !== null && name === changed[0] ? renamed : name) ?? newField(name)), name };
    return { ...field, defaultValue: defaults.get(name) ?? field.defaultValue };
  });
  const unused = all.filter(
    (field) => field.name !== renamed && !after.includes(field.name) && (after.length === 0 || field.label || field.defaultValue),
  );
  return store(template, used, unused);
}

/** Changes what is set for one of the object's fields; a new name also changes its text, and so does
 * a new default if the text gives one. */
export function withField(object: DynamicFieldObject, name: string, changes: Partial<FieldDefinition>): LabelObjectPatch {
  if (object.template === undefined) {
    const { name: fieldName, ...others } = changes;
    return fieldName === undefined ? others : { fieldName, ...others };
  }

  const template = replacePlaceholders(object.template, ({ start, source, expression }) => {
    if (!expression) return source;
    let result = source;
    const replace = (from: number, to: number, by: string) => (result = result.slice(0, from - start) + by + result.slice(to - start));

    // From the end, so that the places before stay the same.
    if (changes.defaultValue !== undefined && expression.defaultValue !== undefined && expression.names[0].name === name) {
      // Braces can't stand in a default, so such a one is only in the properties.
      replace(expression.defaultStart, start + source.length - 2, /[{}]/.test(changes.defaultValue) ? "" : `=${changes.defaultValue}`);
    }
    if (changes.name !== undefined) {
      for (const place of [...expression.names].reverse()) {
        if (place.name === name) replace(place.start, place.end, nameInText(changes.name));
      }
    }
    return result;
  });
  const used = fieldsOf(object).map((field) => (field.name === name ? { ...field, ...changes } : field));
  const unused = definitions(object).filter((field) => !namesIn(object.template!).includes(field.name));
  return store(template, used, unused);
}

/** Puts one more field at the end of a text, which makes a plain text a field object. */
export function insertField(object: TextObject | DynamicFieldObject, taken: string[]): DynamicFieldObject {
  const field = object.type === "text" ? asField(object) : object;
  const names = new Set([...taken, ...definitions(field).map(({ name }) => name)]);
  let name = "field";
  for (let number = 2; names.has(name); number++) name = `field${number}`;

  const text = fieldText(field);
  const space = text === "" || /\s$/.test(text) ? "" : " ";
  return { ...field, ...withFieldText(field, `${text}${space}${inText(name)}`) } as DynamicFieldObject;
}

function asField({ text, ...object }: TextObject): DynamicFieldObject {
  return { ...object, type: "dynamicField", template: text, fieldName: "", label: "", defaultValue: "", required: true };
}

/** Whether a name can stand in a text. */
export const isFieldName = (name: string): boolean => name !== "" && name === name.trim() && !/[`{}]/.test(name);
