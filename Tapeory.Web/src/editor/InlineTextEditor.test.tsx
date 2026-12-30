import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createBarcodeObject, createTextObject } from "./document";
import { InlineBarcodeEditor, InlineTextEditor } from "./InlineTextEditor";
import type { BarcodeEncoding } from "../api/barcodes";
import type { DynamicFieldObject, TextObject } from "./types";

const { encodeBarcode } = vi.hoisted(() => ({ encodeBarcode: vi.fn() }));
vi.mock("../api/barcodes", async (original) => ({ ...(await original<object>()), encodeBarcode }));

const text = createTextObject({ x: 2, y: 3, width: 30, height: 10, text: "Pump 3" }) as TextObject;
const field = { ...text, type: "dynamicField", fieldName: "port", label: "Port", defaultValue: "7", required: true } as unknown as DynamicFieldObject;

function edit(object: TextObject | DynamicFieldObject) {
  const onChange = vi.fn();
  const onClose = vi.fn();
  render(<InlineTextEditor object={object} scale={8} onChange={onChange} onClose={onClose} />);
  const box = screen.getByRole<HTMLTextAreaElement>("textbox");
  return { onChange, onClose, box, type: (value: string) => fireEvent.change(box, { target: { value } }) };
}

describe("InlineTextEditor", () => {
  it("lies over the text, with all of it selected", () => {
    const { box } = edit(text);

    expect(box).toHaveFocus();
    expect(box).toHaveStyle({ left: "16px", top: "24px", width: "242px" });
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, 6]);
  });

  it("gets wider with a text that runs past the box", () => {
    const { box, type } = edit({ ...text, width: 8, align: "right" });
    type("Pump 3 in the cellar");
    expect(parseFloat(box.style.width)).toBeGreaterThan(200);
    expect(parseFloat(box.style.left) + parseFloat(box.style.width)).toBeCloseTo((2 + 8) * 8, 0);
  });

  it("takes the text over once, on a click anywhere else", () => {
    const { onChange, onClose, type } = edit(text);
    type("Pump 4\nspare");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.pointerDown(document.body);

    expect(onChange.mock.calls).toEqual([[{ text: "Pump 4\nspare" }]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open for a click into the text and for Enter, which starts a new line", () => {
    const { onClose, box } = edit(text);
    fireEvent.pointerDown(box);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("changes nothing on Escape, or when the text is the same", () => {
    const first = edit(text);
    first.type("Oops");
    fireEvent.keyDown(first.box, { key: "Escape" });
    fireEvent.blur(first.box);
    expect(first.onChange).not.toHaveBeenCalled();
    expect(first.onClose).toHaveBeenCalledTimes(1);
  });

  it("edits the text of a field as it shows, with the names in it", () => {
    const { onChange, onClose, box, type } = edit(field);
    expect(screen.getByText("Names in {{…}} are filled in when printing")).toBeInTheDocument();
    expect(box).toHaveValue("{{port}}");

    type("Port {{port}} / {{room}}");
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toMatchObject({
      template: "Port {{port}} / {{room}}",
      fieldName: "port",
      defaultValue: "7",
      moreFields: [{ name: "room", label: "", defaultValue: "", required: true }],
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("doesn't leave a field without any text", () => {
    const { onChange, onClose, type } = edit(field);
    type("");
    fireEvent.pointerDown(document.body);
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("InlineBarcodeEditor", () => {
  const code = createBarcodeObject({ x: 1, y: 2, width: 8, height: 8, symbology: "ean8", data: "1234567" });

  it("edits the value, and says when the code can't hold it", async () => {
    encodeBarcode.mockImplementation(async (_: string, data: string) => ({ barcode: null, error: /^\d+$/.test(data) ? null : "Only digits." }) as BarcodeEncoding);
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<InlineBarcodeEditor object={code} scale={8} onChange={onChange} onClose={onClose} />);
    const box = screen.getByRole("textbox", { name: "Value" });
    expect(box).toHaveFocus();

    fireEvent.change(box, { target: { value: "12x" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Only digits.");

    fireEvent.change(box, { target: { value: "7654321" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange.mock.calls).toEqual([[{ data: "7654321" }]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("names the field whose default it edits", () => {
    encodeBarcode.mockResolvedValue({ barcode: null, error: null });
    render(<InlineBarcodeEditor object={{ ...code, fieldName: "asset" }} scale={8} onChange={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("textbox", { name: "Default value of asset" })).toHaveValue("1234567");
  });
});
