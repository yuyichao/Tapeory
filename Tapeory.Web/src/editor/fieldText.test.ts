import { describe, expect, it } from "vitest";
import { createDynamicFieldObject, createTextObject, extractFields } from "./document";
import { fieldsOf, fieldText, insertField, isFieldName, namesIn, sampleText, textError, withField, withFieldText } from "./fieldText";
import { createEmptyDocument, type DynamicFieldObject, type LabelObjectPatch } from "./types";

const port = createDynamicFieldObject({ fieldName: "port", label: "Port", defaultValue: "7" });
const change = (object: DynamicFieldObject, changes: LabelObjectPatch) => ({ ...object, ...changes }) as DynamicFieldObject;
const both = change(port, withFieldText(port, "Port {{port}} / {{room}}"));

describe("the text of a field", () => {
  it("is its name alone until it gets more", () => {
    expect(fieldText(port)).toBe("{{port}}");
    expect(sampleText(port)).toBe("7");
    expect(sampleText({ ...port, defaultValue: "" })).toBe("[port]");
    expect(withFieldText(both, "{{port}}")).toMatchObject({ template: undefined, moreFields: undefined, fieldName: "port", label: "Port" });
  });

  it("finds the names in double braces", () => {
    expect(namesIn("{{a}} {{ the room }}{{a}} {b} {{}} {{ }} {{c")).toEqual(["a", "the room"]);
  });

  it("shows defaults, or the names of fields without one", () => {
    expect(sampleText(both)).toBe("Port 7 / [room]");
  });
});

describe("withFieldText", () => {
  it("keeps the settings of a field that is renamed, or taken out and put back", () => {
    let object = change(both, withField(both, "room", { defaultValue: "12", label: "Room" }));
    // As typed, letter by letter.
    for (const name of ["roo", "hroo", "hall"]) object = change(object, withFieldText(object, `Port {{port}} / {{${name}}}`));
    expect(fieldsOf(object)[1]).toEqual({ name: "hall", label: "Room", defaultValue: "12", required: true });

    object = change(object, withFieldText(object, "Port {{port}} / {{hall}"));
    expect(fieldsOf(object).map((field) => field.name)).toEqual(["port"]);
    object = change(object, withFieldText(object, "Port {{port}} / {{hall}}"));
    expect(fieldsOf(object)[1].defaultValue).toBe("12");
  });

  it("lets the fields change places", () => {
    const object = change(both, withFieldText(both, "{{room}}: {{port}}"));
    expect(object.fieldName).toBe("room");
    expect(fieldsOf(object)[1]).toMatchObject({ name: "port", defaultValue: "7" });
  });

  it("prints a text without fields as it is", () => {
    const object = change(port, withFieldText(port, "Port"));
    expect(fieldsOf(object)).toEqual([]);
    expect(sampleText(object)).toBe("Port");
    expect(fieldsOf(change(object, withFieldText(object, "Port {{port}}")))[0].defaultValue).toBe("7");
  });
});

describe("withField and insertField", () => {
  it("renames a field everywhere in the text", () => {
    const twice = change(port, withFieldText(port, "{{port}}-{{room}}-{{ port }}"));
    expect(withField(twice, "port", { name: "socket" })).toMatchObject({ template: "{{socket}}-{{room}}-{{ socket }}", fieldName: "socket", label: "Port" });
  });

  it("puts in a field with a free name", () => {
    expect(insertField(port, ["field", "field2"])).toMatchObject({ template: "{{port}} {{field3}}" });
  });

  it("makes a field of a plain text", () => {
    const { id, x, fontSize } = createTextObject();
    const field = insertField(createTextObject({ id, text: "Port" }), []);
    expect(field).toMatchObject({ id, x, fontSize, type: "dynamicField", template: "Port {{field}}", fieldName: "field" });
    expect(field).not.toHaveProperty("text");
    expect(field.moreFields).toBeUndefined();
  });
});

describe("a default in the text", () => {
  const typed = change(port, withFieldText(port, "Port {{port=12}} / {{ room = B 204 }}"));

  it("is the default of the field", () => {
    expect(fieldsOf(typed)).toEqual([
      { name: "port", label: "Port", defaultValue: "12", required: true },
      { name: "room", label: "", defaultValue: "B 204", required: true },
    ]);
    expect(typed).toMatchObject({ fieldName: "port", defaultValue: "12" });
    expect(sampleText(typed)).toBe("Port 12 / B 204");
    // Also in a design that doesn't say more about its fields.
    expect(fieldsOf({ ...port, template: "{{a=1:2}}{{a=3}}" })).toMatchObject([{ name: "a", defaultValue: "1:2" }]);
  });

  it("goes with the text", () => {
    expect(fieldsOf(change(typed, withFieldText(typed, "Port {{port}} / {{room=}}"))).map((field) => field.defaultValue)).toEqual(["", ""]);
    const without = change(typed, withFieldText(typed, "Port {{port=1"));
    expect(fieldsOf(change(without, withFieldText(without, "Port {{port}}")))[0]).toMatchObject({ label: "Port", defaultValue: "" });
  });

  it("changes in the text when it is changed in the properties", () => {
    expect(withField(typed, "port", { defaultValue: "9" })).toMatchObject({ template: "Port {{port=9}} / {{ room = B 204 }}", defaultValue: "9" });
    expect(withField(typed, "port", { name: "socket" }).template).toBe("Port {{socket=12}} / {{ room = B 204 }}");
    // A space in the middle of a value is typed at its end first.
    expect(fieldsOf(change(typed, withField(typed, "port", { defaultValue: "9 " })))[0].defaultValue).toBe("9 ");
    const braces = change(typed, withField(typed, "port", { defaultValue: "{9}" }));
    expect(braces.template).toBe("Port {{port}} / {{ room = B 204 }}");
    expect(fieldsOf(braces)[0].defaultValue).toBe("{9}");
    // One that isn't in the text stays out of it.
    expect(withField(both, "port", { defaultValue: "9" })).toMatchObject({ template: "Port {{port}} / {{room}}", defaultValue: "9" });
  });

  it("keeps an old field whose name has a colon as it is until its text is changed", () => {
    const old = { ...port, fieldName: "rack:port" };
    expect(fieldsOf(old)).toMatchObject([{ name: "rack:port", defaultValue: "7" }]);
    expect(fieldsOf(change(old, withFieldText(old, "{{socket}}")))).toMatchObject([{ name: "socket", label: "Port", defaultValue: "7" }]);
  });
});

describe("a number format in the text", () => {
  const typed = change(port, withFieldText(port, "Port {{port:02}} / {{ room : 03 = 4 }}"));

  it("is how a number prints", () => {
    expect(fieldsOf(typed)).toMatchObject([{ name: "port", defaultValue: "7" }, { name: "room", defaultValue: "4" }]);
    expect(sampleText(typed)).toBe("Port 07 / 004");
    expect(sampleText({ ...port, template: "{{port}} {{port:03}} {{port:.1f}} {{port:}}" })).toBe("7 007 7.0 7");
  });

  it("needs a number", () => {
    const sample = (defaultValue: string) => {
      const object = { ...port, defaultValue, template: "{{port:03}}" };
      return [sampleText(object), textError(object)?.code];
    };
    expect(["5", "", "B"].map(sample)).toEqual([["005", undefined], ["[port]", undefined], ["{{port:03}}", "notANumber"]]);
  });

  it("stays when the rest changes", () => {
    expect(withField(typed, "room", { defaultValue: "5" }).template).toBe("Port {{port:02}} / {{ room : 03 =5}}");
    expect(withField(typed, "port", { name: "socket" }).template).toBe("Port {{socket:02}} / {{ room : 03 = 4 }}");
  });

  it("is refused if it is unknown", () => {
    expect(namesIn("{{port:B 204}} {{port:.1}}")).toEqual([]);
    expect(sampleText({ ...port, template: "{{port:B 204}}" })).toBe("{{port:B 204}}");
    expect(textError({ ...port, template: "{{port:B 204}}" })).toMatchObject({ code: "format", params: { format: "B 204" } });
  });
});

describe("a calculation in the text", () => {
  const typed = change(port, withFieldText(port, "{{port}}–{{port+23:03}} {{port*room}}"));

  it("prints what comes out, with the names of its fields", () => {
    expect(fieldsOf(typed).map(({ name }) => name)).toEqual(["port", "room"]);
    expect(sampleText(typed)).toBe("7–030 [port*room]");
    expect(textError(typed)).toBeNull();
    expect(textError(change(typed, withFieldText(typed, "{{port+}}")))).toMatchObject({ code: "syntax" });
  });

  it("is renamed with its fields, in backticks if need be", () => {
    expect(withField(typed, "port", { name: "socket" }).template).toBe("{{socket}}–{{socket+23:03}} {{socket*room}}");
    expect(withField(typed, "port", { name: "port-no" }).template).toBe("{{`port-no`}}–{{`port-no`+23:03}} {{`port-no`*room}}");
    expect(["port-no", "the room", "1"].map(isFieldName)).toEqual([true, true, true]);
    expect(["", " a", "a`b", "a}b"].map(isFieldName)).toEqual([false, false, false, false]);
    expect(fieldText({ ...port, fieldName: "port-no" })).toBe("{{`port-no`}}");
  });
});

describe("extractFields", () => {
  it("has every field in the texts once, with what is set for it anywhere", () => {
    const document = { ...createEmptyDocument(60, 12), objects: [both, { ...port, id: "other", fieldName: "room", label: "Room", defaultValue: "9" }] };
    expect(extractFields(document)).toEqual([
      { name: "port", label: "Port", defaultValue: "7", required: true },
      { name: "room", label: "Room", defaultValue: "9", required: true },
    ]);
  });
});
