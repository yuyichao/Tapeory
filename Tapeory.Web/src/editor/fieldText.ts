import { formatNumber, parseFormat } from "../numberFormat";
import type { DynamicFieldObject, FieldDefinition, LabelObjectPatch, TextObject } from "./types";

/** A field in a text: its name in double braces, with a number format after a colon and a default
 * after an equals sign if they are given right there, like a type and a default in Python:
 * "{{port:02=12}}". The server's FieldText.cs reads the same. */
const PLACEHOLDER = /\{\{\s*([^{}\s:=](?:[^{}:=]*[^{}\s:=])?)\s*(?::\s*([^{}=]*?)\s*)?(?:=([^{}]*))?\}\}/g;

/** Not one with more digits than a number here can hold: that is printed as it is. */
const NUMBER = /^\s*-?\d{1,15}(\.\d+)?\s*$/;

interface Placeholder {
  name: string;
  format?: string;
  value?: string;
}

const placeholder = ({ name, format, value }: Placeholder) =>
  `{{${name}${format === undefined ? "" : `:${format}`}${value === undefined ? "" : `=${value}`}}}`;

/** Replaces the fields in a text. One with an unknown format isn't any: it stays as it is, for
 * everyone to see. */
function replaceFields(text: string, field: (found: Placeholder, match: string) => string): string {
  return text.replace(PLACEHOLDER, (match: string, name: string, format?: string, value?: string) =>
    parseFormat(format ?? "") ? field({ name, format, value }, match) : match,
  );
}

function fieldsIn(text: string): Placeholder[] {
  const found: Placeholder[] = [];
  replaceFields(text, (field, match) => {
    found.push(field);
    return match;
  });
  return found;
}

/** The names in a text, each once, in their order. */
export function namesIn(text: string): string[] {
  return [...new Set(fieldsIn(text).map(({ name }) => name))];
}

/** The defaults that are given in a text, by name; the first one if there are several. */
function defaultsIn(text: string): Map<string, string> {
  const defaults = new Map<string, string>();
  for (const { name, value } of fieldsIn(text)) {
    if (value !== undefined && !defaults.has(name)) defaults.set(name, value.trim());
  }
  return defaults;
}

/** A format is for numbers; anything else is printed as it is. */
function formatted(value: string, format = ""): string {
  const parsed = format === "" || !NUMBER.test(value) ? null : parseFormat(format);
  return (parsed && formatNumber(Number(value), parsed)) ?? value;
}

/** What a field object prints, with the names of its fields. */
export const fieldText = (object: DynamicFieldObject): string => object.template ?? placeholder({ name: object.fieldName });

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

/** The text with a value for each field, or its name in brackets. */
export function sampleText(object: DynamicFieldObject): string {
  const fields = fieldsOf(object);
  const value = (name: string) => fields.find((field) => field.name === name)?.defaultValue || `[${name}]`;
  // Not from its placeholder: an old field can have a name that isn't valid in one.
  if (object.template === undefined) return value(object.fieldName);
  return replaceFields(object.template, ({ name, format }) => formatted(value(name), format));
}

const newField = (name: string): FieldDefinition => ({ name, label: "", defaultValue: "", required: true });

/** Everything the object knows about fields, also about those that aren't in its text at the moment. */
function definitions({ fieldName, label, defaultValue, required, moreFields }: DynamicFieldObject): FieldDefinition[] {
  return [{ name: fieldName, label, defaultValue, required }, ...(moreFields ?? [])];
}

/** The first field is where a label with a single one has always had it. */
function store(template: string, used: FieldDefinition[], unused: FieldDefinition[]): LabelObjectPatch {
  const [first, ...others] = [...used, ...unused];
  const alone = used.length === 1 && others.length === 0 && template === placeholder({ name: first.name });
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

  const template = replaceFields(object.template, (found, match) => {
    if (found.name !== name || (changes.name === undefined && changes.defaultValue === undefined)) return match;
    const value = found.value === undefined ? undefined : (changes.defaultValue ?? found.value);
    // Braces can't stand in a default, so such a one is only in the properties.
    return placeholder({ ...found, name: changes.name ?? name, value: value && /[{}]/.test(value) ? undefined : value });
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
  return { ...field, ...withFieldText(field, `${text}${space}${placeholder({ name })}`) } as DynamicFieldObject;
}

function asField({ text, ...object }: TextObject): DynamicFieldObject {
  return { ...object, type: "dynamicField", template: text, fieldName: "", label: "", defaultValue: "", required: true };
}

/** Whether a name can stand in a text. */
export const isFieldName = (name: string): boolean => namesIn(placeholder({ name }))[0] === name;
