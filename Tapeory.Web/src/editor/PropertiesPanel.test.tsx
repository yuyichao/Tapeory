import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  createBarcodeObject,
  createDynamicFieldObject,
  createImageObject,
  createLineObject,
  createRectObject,
  createTextObject,
} from "./document";
import { PropertiesPanel } from "./PropertiesPanel";

// The font picker lists the server's installed fonts.
vi.mock("../api/fonts", async (original) => ({
  ...(await original<object>()),
  listFonts: vi.fn().mockResolvedValue(["Arial", "Helvetica"]),
  ensureFontLoaded: vi.fn().mockResolvedValue(true),
}));

describe("PropertiesPanel", () => {
  it("shows a placeholder when nothing is selected", () => {
    render(
      <PropertiesPanel
        object={null}
        onChange={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    expect(screen.getByText(/select an object/i)).toBeInTheDocument();
  });

  it("edits a text object's content", () => {
    const onChange = vi.fn();
    const object = createTextObject({ text: "Hello" });

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Updated" } });

    expect(onChange).toHaveBeenCalledWith({ text: "Updated" });
  });

  it("groups a text object's settings into labelled sections", () => {
    render(
      <PropertiesPanel
        object={createTextObject({ text: "Hello" })}
        onChange={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    const sections = screen.getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent);
    expect(sections).toEqual(["Content", "Font", "Size and position", "Text fitting and options"]);
  });

  it.each(["shrink", "wrap"] as const)("calls the font size the largest one when the text may get smaller (%s)", (fit) => {
    render(
      <PropertiesPanel
        object={createTextObject({ text: "Hello", fit })}
        onChange={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Largest font size (pt)")).toBeInTheDocument();
  });

  it("edits a dynamic field's name, label, default value, and required flag", () => {
    const onChange = vi.fn();
    const object = createDynamicFieldObject({ fieldName: "sku", label: "SKU", required: true });

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Field name"), { target: { value: "orderNumber" } });
    expect(onChange).toHaveBeenCalledWith({ fieldName: "orderNumber" });

    fireEvent.click(screen.getByLabelText("Required"));
    expect(onChange).toHaveBeenCalledWith({ required: false });
  });

  it("edits rectangle dimensions and appearance", () => {
    const onChange = vi.fn();
    const object = createRectObject({ width: 20, height: 10 });

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Width (mm)"), { target: { value: "30" } });

    expect(onChange).toHaveBeenCalledWith({ width: 30 });
  });

  it("edits text font, alignment, color, and bold", async () => {
    const onChange = vi.fn();
    const object = createTextObject({ fontFamily: "Arial", fontWeight: "normal", align: "left" });

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Font size (pt)"), { target: { value: "14" } });
    expect(onChange).toHaveBeenCalledWith({ fontSize: 14 });

    // The label also holds a font preview line, so match its name by prefix; the select stays
    // disabled until the font list has loaded.
    const fontFamily = screen.getByRole("combobox", { name: /^Font family/ });
    await waitFor(() => expect(fontFamily).toBeEnabled());
    fireEvent.change(fontFamily, { target: { value: "Helvetica" } });
    expect(onChange).toHaveBeenCalledWith({ fontFamily: "Helvetica" });

    fireEvent.click(screen.getByLabelText("Bold"));
    expect(onChange).toHaveBeenCalledWith({ fontWeight: "bold" });

    fireEvent.change(screen.getByLabelText("Align"), { target: { value: "center" } });
    expect(onChange).toHaveBeenCalledWith({ align: "center" });

    fireEvent.change(screen.getByLabelText("Color"), { target: { value: "#ff0000" } });
    expect(onChange).toHaveBeenCalledWith({ fill: "#ff0000" });
  });

  it("edits rectangle fill, stroke, stroke width, and corner radius", () => {
    const onChange = vi.fn();
    const object = createRectObject();

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Fill"), { target: { value: "#00ff00" } });
    expect(onChange).toHaveBeenCalledWith({ fill: "#00ff00" });

    fireEvent.change(screen.getByLabelText("Stroke"), { target: { value: "#0000ff" } });
    expect(onChange).toHaveBeenCalledWith({ stroke: "#0000ff" });

    fireEvent.change(screen.getByLabelText("Stroke width (mm)"), { target: { value: "2" } });
    expect(onChange).toHaveBeenCalledWith({ strokeWidth: 2 });

    fireEvent.change(screen.getByLabelText("Corner radius (mm)"), { target: { value: "3" } });
    expect(onChange).toHaveBeenCalledWith({ cornerRadius: 3 });
  });

  it("edits a line's stroke and stroke width", () => {
    const onChange = vi.fn();
    const object = createLineObject();

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Line" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Stroke width (mm)"), { target: { value: "1.5" } });
    expect(onChange).toHaveBeenCalledWith({ strokeWidth: 1.5 });

    fireEvent.change(screen.getByLabelText("Stroke"), { target: { value: "#123456" } });
    expect(onChange).toHaveBeenCalledWith({ stroke: "#123456" });
  });

  it("edits an image's width and height", () => {
    const onChange = vi.fn();
    const object = createImageObject(1, "/api/uploads/images/1");

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Image" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Height (mm)"), { target: { value: "40" } });
    expect(onChange).toHaveBeenCalledWith({ height: 40 });
  });

  it("toggles locked and hidden", () => {
    const onChange = vi.fn();
    const object = createTextObject({ locked: false, hidden: false });

    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText("Locked"));
    expect(onChange).toHaveBeenCalledWith({ locked: true });

    fireEvent.click(screen.getByLabelText("Hidden"));
    expect(onChange).toHaveBeenCalledWith({ hidden: true });
  });

  it("wires up duplicate, delete, and reorder actions", () => {
    const onDelete = vi.fn();
    const onDuplicate = vi.fn();
    const onReorder = vi.fn();
    const object = createTextObject();

    render(
      <PropertiesPanel
        object={object}
        onChange={vi.fn()}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
        onReorder={onReorder}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Bring to Front" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    fireEvent.click(screen.getByRole("button", { name: "Backward" }));

    expect(onDuplicate).toHaveBeenCalledOnce();
    expect(onDelete).toHaveBeenCalledOnce();
    expect(onReorder).toHaveBeenNthCalledWith(1, "front");
    expect(onReorder).toHaveBeenNthCalledWith(2, "back");
    expect(onReorder).toHaveBeenNthCalledWith(3, "forward");
    expect(onReorder).toHaveBeenNthCalledWith(4, "backward");
  });
  it("binds a barcode to a field and shows why a value can't be encoded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ detail: "Requested contents should be 12 or 13 digits long" }),
      } as Response),
    );
    const onChange = vi.fn();

    render(
      <PropertiesPanel
        object={createBarcodeObject({ symbology: "ean13", data: "12" })}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
        fieldNames={["sku"]}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("12 or 13 digits");

    fireEvent.change(screen.getByLabelText("Content"), { target: { value: "field" } });
    expect(onChange).toHaveBeenCalledWith({ fieldName: "sku" });

    vi.unstubAllGlobals();
  });

  it("sets where a text's lines sit in its box", () => {
    const onChange = vi.fn();
    render(
      <PropertiesPanel
        object={createTextObject()}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    const vertical = screen.getByLabelText("Vertical");
    expect(vertical).toHaveValue("top");
    fireEvent.change(vertical, { target: { value: "middle" } });

    expect(onChange).toHaveBeenCalledWith({ verticalAlign: "middle" });
  });

  it.each([
    ["text", createTextObject({ x: 0, y: 0, width: 30, height: 8, rotation: 0 })],
    ["barcode", createBarcodeObject({ x: 0, y: 0, width: 30, height: 8, rotation: 0 })],
    ["rectangle", createRectObject({ x: 0, y: 0, width: 30, height: 8, rotation: 0 })],
  ])("centres a %s on the label", (_, object) => {
    const onChange = vi.fn();
    render(
      <PropertiesPanel
        object={object}
        onChange={onChange}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onReorder={vi.fn()}
        labelSize={{ widthMm: 62, heightMm: 12 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Horizontally" }));
    fireEvent.click(screen.getByRole("button", { name: "Vertically" }));

    expect(onChange).toHaveBeenCalledWith({ x: 16 });
    expect(onChange).toHaveBeenCalledWith({ y: 2 });
  });

  it("sizes the box of a text to it, in one direction", () => {
    const onChange = vi.fn();
    const object = createTextObject({ x: 5, y: 5, width: 30, height: 20, align: "right", text: "Pump" });
    render(<PropertiesPanel object={object} onChange={onChange} onDelete={vi.fn()} onDuplicate={vi.fn()} onReorder={vi.fn()} />);

    const group = screen.getByText("Size the box to the text").parentElement!;
    fireEvent.click(within(group).getByRole("button", { name: "Width" }));

    const { x, width, height } = onChange.mock.calls[0][0];
    expect(height).toBe(20);
    expect(width).toBeLessThan(15);
    expect(x + width).toBeCloseTo(35);
  });

  it("shows the settings of every field in a text, and puts another one in", () => {
    const onChange = vi.fn();
    const onInsertField = vi.fn();
    const object = createDynamicFieldObject({
      template: "Port {{port}} / {{room}}",
      fieldName: "port",
      moreFields: [{ name: "room", label: "Room", defaultValue: "12", required: false }],
    });
    render(
      <PropertiesPanel object={object} onInsertField={onInsertField} onChange={onChange} onDelete={vi.fn()} onDuplicate={vi.fn()} onReorder={vi.fn()} />,
    );

    expect(screen.getByLabelText("Text")).toHaveValue("Port {{port}} / {{room}}");
    expect(screen.getByText("{{name}} is filled in when printing; {{name=12}} prints 12 unless something else is given, and {{name:03}} prints 7 as 007.")).toBeInTheDocument();
    const room = within(screen.getByRole("group", { name: "room" }));
    expect(room.getByLabelText("Default value")).toHaveValue("12");

    fireEvent.change(room.getByLabelText("Field name"), { target: { value: "hall" } });
    expect(onChange.mock.lastCall![0]).toMatchObject({ template: "Port {{port}} / {{hall}}", moreFields: [{ name: "hall", label: "Room" }] });

    // Not one that can't be told apart, or that would end the braces.
    onChange.mockClear();
    for (const value of ["port", "", "a}b"]) {
      fireEvent.change(room.getByLabelText("Field name"), { target: { value } });
      expect(room.getByLabelText("Field name")).toHaveValue(value);
    }
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Insert a field" }));
    expect(onInsertField).toHaveBeenCalledTimes(1);
  });
});
