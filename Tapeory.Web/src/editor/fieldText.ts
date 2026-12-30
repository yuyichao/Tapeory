import type { DynamicFieldObject, FieldDefinition, LabelObjectPatch, TextObject } from "./types";

/** A field in a text: its name in double braces, and its default after a colon if it is given right
 * there. The server's FieldText.cs reads the same. */
const PLACEHOLDER = /\{\{\s*([^{}\s:](?:[^{}:]*[^{}\s:])?)\s*(?::([^{}]*))?\}\}/g;

const placeholder = (name: string, value?: string) => (value === undefined ? `{{${name}}}` : `{{${name}:${value}}}`);

/** The names in a text, each once, in their order. */
export function namesIn(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1]))];
}

/** The defaults that are given in a text, by name; the first one if there are several. */
function defaultsIn(text: string): Map<string, string> {
  const defaults = new Map<string, string>();
  for (const [, name, value] of text.matchAll(PLACEHOLDER)) {
    if (value !== undefined && !defaults.has(name)) defaults.set(name, value.trim());
  }
  return defaults;
}

/** What a field object prints, with the names of its fields. */
export const fieldText = (object: DynamicFieldObject): string => object.template ?? placeholder(object.fieldName);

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
  return object.template === undefined ? value(object.fieldName) : object.template.replace(PLACEHOLDER, (_, name: string) => value(name));
}

const newField = (name: string): FieldDefinition => ({ name, label: "", defaultValue: "", required: true });

/** Everything the object knows about fields, also about those that aren't in its text at the moment. */
function definitions({ fieldName, label, defaultValue, required, moreFields }: DynamicFieldObject): FieldDefinition[] {
  return [{ name: fieldName, label, defaultValue, required }, ...(moreFields ?? [])];
}

/** The first field is where a label with a single one has always had it. */
function store(template: string, used: FieldDefinition[], unused: FieldDefinition[]): LabelObjectPatch {
  const [first, ...others] = [...used, ...unused];
  const alone = used.length === 1 && others.length === 0 && template === placeholder(first.name);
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

  const template = object.template.replace(PLACEHOLDER, (match, other: string, inText?: string) => {
    if (other !== name || (changes.name === undefined && changes.defaultValue === undefined)) return match;
    const value = inText === undefined ? undefined : (changes.defaultValue ?? inText);
    // Braces can't stand in the text, so such a default is only in the properties.
    return placeholder(changes.name ?? name, value && /[{}]/.test(value) ? undefined : value);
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
  return { ...field, ...withFieldText(field, `${text}${space}${placeholder(name)}`) } as DynamicFieldObject;
}

function asField({ text, ...object }: TextObject): DynamicFieldObject {
  return { ...object, type: "dynamicField", template: text, fieldName: "", label: "", defaultValue: "", required: true };
}

/** Whether a name can stand in a text. */
export const isFieldName = (name: string): boolean => namesIn(placeholder(name))[0] === name;
