import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { resetFontCache } from "../api/fonts";
import { QuickPrintPage } from "./QuickPrintPage";

const mockNavigate = vi.fn();

// jsdom has no canvas to draw the editor's label on.
vi.mock("../editor/LabelCanvas", () => ({ LabelCanvas: () => <div /> }));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

const printer = (id: number, name: string, model: string, isDefault = false) => ({
  id,
  name,
  model,
  isDefault,
  enabled: true,
  onThisComputer: true,
  resolutions: [{ quality: "Standard", horizontalDpi: 180, verticalDpi: 180 }],
  cutModes: ["AutoCut", "CutAtEnd"],
});

const office = printer(1, "Office", "PT-P950NW", true);

/** What the server makes of a text. */
const laidOut = {
  widthMm: 31,
  heightMm: 24,
  editorJson: JSON.stringify({
    formatVersion: 1, widthMm: 31, heightMm: 24, media: "tze-24",
    objects: [{ id: "text", type: "dynamicField", fieldName: "text", label: "Text", defaultValue: "", required: true, x: 1, y: 3, rotation: 0,
      locked: false, hidden: false, width: 29, height: 18, fontSize: 20, fontFamily: "Inter", fontWeight: "normal", align: "center", fill: "#000000", fit: "shrink" }],
  }),
  fields: [{ name: "text", label: null, defaultValue: null, required: true }],
};

/** A server whose printers hold `tapes`; a promise there keeps the answer back. */
function stubServer({
  printers = [office] as object[],
  tapes = { 1: 24 } as Record<number, number | null | Promise<number>>,
  tube = null as string | null,
  preview = {} as object,
  refuse = null as string | null,
} = {}) {
  const sent: Record<string, unknown[]> = { preview: [], print: [], layout: [], check: [], design: [] };
  const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/printers")) return answer(printers);
      if (url.endsWith("/api/fonts")) return answer(["Inter", "Roboto"]);
      const status = /printers\/(\d+)\/status/.exec(url);
      if (status) {
        const loadedTapeMm = await tapes[Number(status[1])];
        return answer({ available: loadedTapeMm !== null, loadedTapeMm, loadedTube: tube, display: "READY", problem: null });
      }
      if (url.endsWith("/quick/preview")) {
        sent.preview.push(JSON.parse(String(init?.body)));
        return refuse
          ? answer({ title: "Bad Request", detail: refuse }, 400)
          : answer({ widthMm: 43.5, heightMm: 24, fontSize: 42.7, missingCharacters: "", image: "AAAA", ...preview });
      }
      if (url.endsWith("/print-jobs/quick")) {
        sent.print.push(JSON.parse(String(init?.body)));
        return refuse ? answer({ title: "Errors.", errors: { items: [refuse] } }, 400) : answer({ id: 77 }, 201);
      }
      if (url.endsWith("/quick/layout")) {
        sent.layout.push(JSON.parse(String(init?.body)));
        return refuse ? answer({ title: "Bad Request", detail: refuse }, 400) : answer({ design: laidOut, fontSize: 20, missingCharacters: "" });
      }
      if (url.endsWith("/design/check-rows")) {
        const body = JSON.parse(String(init?.body)) as { rows: object[] };
        sent.check.push(body);
        return answer({ rows: body.rows.map(() => ({ errors: [], warnings: [] })) });
      }
      if (url.endsWith("/design/preview")) return { ok: true, status: 200, blob: async () => new Blob(["png"]) } as Response;
      if (url.endsWith("/print-jobs/design")) {
        sent.design.push(JSON.parse(String(init?.body)));
        return answer({ id: 78 }, 201);
      }
      if (url.includes("/printers/print-area")) return answer({ topMm: 1, bottomMm: 1, leftMm: 0, rightMm: 0 });
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );

  return sent;
}

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function renderPage(address = "/quick-print") {
  render(
    <MemoryRouter initialEntries={[address]}>
      <QuickPrintPage />
      <Address />
    </MemoryRouter>,
  );
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const printButton = () => screen.getByRole("button", { name: "Print" });

describe("QuickPrintPage", () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    resetFontCache();
    sessionStorage.clear();
    localStorage.clear();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:label", revokeObjectURL: () => {} }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("prints a text on the tape that is in the default printer", async () => {
    const sent = stubServer();
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
    expect(printButton()).toBeDisabled();

    type("Text", "Pump 3\nvalve");

    expect(await screen.findByText("43.5 × 24 mm · 42.7 pt")).toBeInTheDocument();
    expect(screen.getByAltText("Label preview")).toHaveAttribute("src", "data:image/png;base64,AAAA");
    const label = { text: "Pump 3\nvalve", heightMm: 24, media: "tze-24", fontFamily: "Inter", bold: false };
    expect(sent.preview).toEqual([{ label, printerId: 1 }]);

    type("Quantity", "3");
    fireEvent.click(printButton());

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/print-jobs/77"));
    expect(sent.print).toEqual([
      { label, quantity: 3, printerId: 1, printerName: null, quality: "Standard", cutMode: "AutoCut" },
    ]);
  });

  describe("opened for a printer", () => {
    const cables = printer(2, "Cables", "PT-P750W");
    const address = () => screen.getByTestId("address").textContent;
    const tab = (name: RegExp) => screen.getByRole("link", { name });

    it("starts with that printer and its tape instead of the default one, in every tab", async () => {
      const sent = stubServer({ printers: [office, cables], tapes: { 1: 24, 2: 12 } });
      renderPage("/quick-print?printer=2");

      await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 12 mm"));
      expect(screen.getByLabelText("Printer")).toHaveDisplayValue("Cables");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();

      type("Text", "Pump 3");
      await waitFor(() => expect(printButton()).toBeEnabled());
      fireEvent.click(printButton());
      await waitFor(() => expect(sent.print).toMatchObject([{ printerId: 2 }]));

      expect(tab(/^Several/)).toHaveAttribute("href", "/quick-print?mode=several&printer=2");
      expect(tab(/^Design/)).toHaveAttribute("href", "/quick-print?mode=design&printer=2");
    });

    it("follows the choice of another printer", async () => {
      stubServer({ printers: [office, cables], tapes: { 1: 24, 2: 12 } });
      renderPage("/quick-print?mode=several&printer=2");
      await waitFor(() => expect(screen.getByLabelText("Printer")).toHaveDisplayValue("Cables"));

      type("Printer", "1");

      await waitFor(() => expect(address()).toBe("/quick-print?mode=several&printer=1"));
    });

    it("leaves an address without a printer alone", async () => {
      stubServer({ printers: [office, cables], tapes: { 1: 24, 2: 12 } });
      renderPage();
      await waitFor(() => expect(screen.getByLabelText("Printer")).toHaveDisplayValue(/^Office/));

      type("Printer", "2");

      await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 12 mm"));
      expect(address()).toBe("/quick-print");
    });

    it.each(["7", "cables", ""])("says that the printer %j isn't there, until one is chosen", async (id) => {
      stubServer({ printers: [office, cables], tapes: { 1: 24, 2: 12 } });
      renderPage(`/quick-print?printer=${id}`);

      expect(await screen.findByRole("alert")).toHaveTextContent("The printer this link was made for isn’t here any more.");
      expect(screen.getByLabelText("Printer")).toHaveDisplayValue(/^Office/);
      expect(address()).toBe(`/quick-print?printer=${id}`);

      type("Printer", "2");

      await waitFor(() => expect(address()).toBe("/quick-print?printer=2"));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("prints on the heat-shrink tube in the printer, and compares its size as the printer rounds it", async () => {
    const sent = stubServer({ tapes: { 1: 31 }, tube: "3:1" });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 31 mm · HSe-261E"));

    type("Text", "Pump");
    await waitFor(() => expect(sent.preview.at(-1)).toMatchObject({ label: { heightMm: 31, media: "HSe-261E" } }));

    // The same tube chosen by hand is no other tape, though 36 mm tape would be the closest.
    type("Tape", "HSe-261E");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    type("Tape", "HSe-251E");
    expect(await screen.findByRole("alert")).toHaveTextContent("31 mm tape loaded");
  });

  it("sends what is set by hand, and warns about another tape in the printer", async () => {
    const sent = stubServer();
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));

    type("Text", "Pump");
    type("Tape", "tze-12");
    type("Font size (pt)", "10");
    type("Length (mm)", "50");
    fireEvent.click(screen.getByLabelText("Bold"));

    expect(await screen.findByRole("alert")).toHaveTextContent("24 mm tape loaded, but this label needs 12 mm");
    await waitFor(() =>
      expect(sent.preview.at(-1)).toEqual({
        label: { text: "Pump", heightMm: 12, media: "tze-12", widthMm: 50, fontSize: 10, fontFamily: "Inter", bold: true },
        printerId: 1,
      }),
    );

    // An emptied field goes back to automatic, and so does the tape.
    type("Length (mm)", "");
    type("Tape", "loaded");
    await waitFor(() => expect(sent.preview.at(-1)).toMatchObject({ label: { heightMm: 24 } }));
    expect(sent.preview.at(-1)).not.toHaveProperty("label.widthMm");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("waits for the printer's tape instead of printing on a guess", async () => {
    let tell: (mm: number) => void = () => {};
    const sent = stubServer({ tapes: { 1: new Promise<number>((resolve) => (tell = resolve)) } });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("Asking the printer…"));

    type("Text", "Pump");
    expect(printButton()).toBeDisabled();

    tell(36);
    await waitFor(() => expect(printButton()).toBeEnabled());
    await waitFor(() => expect(sent.preview).toHaveLength(1));
    expect(sent.preview[0]).toMatchObject({ label: { heightMm: 36, media: "tze-36" } });
  });

  it("notices a tape changed while the page was in the background", async () => {
    const tapes: Record<number, number> = { 1: 24 };
    stubServer({ tapes });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));

    tapes[1] = 9;
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 9 mm"));
  });

  it("asks for the tape again at the press of a button, and says what came in", async () => {
    const tapes: Record<number, number | null> = { 1: 24 };
    stubServer({ tapes });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
    const again = screen.getByRole("button", { name: "Read the tape in Office again" });

    tapes[1] = 9;
    fireEvent.click(again);
    expect(again).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 9 mm"));
    expect(await screen.findByText("Office: 9 mm")).toBeInTheDocument();

    tapes[1] = null;
    fireEvent.click(again);
    expect(await screen.findByText("Office doesn’t say which tape is loaded.")).toBeInTheDocument();
  });

  it("checks a tape chosen by hand again after the right one was put in", async () => {
    const tapes: Record<number, number> = { 1: 24 };
    stubServer({ tapes });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
    type("Tape", "tze-12");
    expect(await screen.findByRole("alert")).toHaveTextContent("24 mm tape loaded, but this label needs 12 mm");

    tapes[1] = 12;
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Tape")).toHaveDisplayValue("12 mm");
  });

  it("starts with 12 mm when the printer doesn't say, or there is none", async () => {
    stubServer({ tapes: { 1: null } });
    renderPage();

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/printers/1/status"));
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("12 mm"));
    expect(screen.queryByRole("option", { name: /In the printer/ })).not.toBeInTheDocument();
  });

  it("offers a QL printer its rolls and forgets a tape chosen for the printer before", async () => {
    stubServer({ printers: [office, printer(2, "Post", "QL-820NWB")], tapes: { 1: 24, 2: 62 } });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
    type("Tape", "tze-12");
    await screen.findByRole("alert");

    type("Printer", "2");

    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 62 mm · DK-22205"));
    expect(screen.queryByRole("option", { name: "12 mm" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names characters that can't be printed", async () => {
    stubServer({ preview: { missingCharacters: "🦆" } });
    renderPage();
    await screen.findByLabelText(/Font family/);
    type("Text", "🦆");

    expect(await screen.findByRole("alert")).toHaveTextContent("print as boxes: 🦆");
  });

  it("shows why a label can't be made", async () => {
    stubServer({ refuse: "The label would be 1200 mm long." });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
    type("Text", "far too long");
    expect(await screen.findByText("The label would be 1200 mm long.")).toBeInTheDocument();

    await waitFor(() => expect(printButton()).toBeEnabled());
    fireEvent.click(printButton());
    await waitFor(() => expect(screen.getAllByText("The label would be 1200 mm long.")).toHaveLength(2));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  describe("several labels", () => {
    it("numbers the text that was typed, on labels of one size", async () => {
      const sent = stubServer();
      renderPage();
      await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
      type("Text", "Port 08");

      fireEvent.click(screen.getByRole("link", { name: /Several labels/ }));

      expect(await screen.findByLabelText("Text *")).toHaveValue("Port {{n:02}}");
      expect(screen.getByLabelText("From")).toHaveValue(8);
      type("To", "10");
      type("Text *", "Port\n{{n:02}}");
      fireEvent.click(screen.getByRole("button", { name: "Check the labels" }));

      expect(await screen.findByText("3 labels will be printed", { exact: false })).toHaveTextContent("93 mm of 24 mm tape");
      expect(screen.getByText("31 × 24 mm · 20 pt")).toBeInTheDocument();
      expect(sent.layout).toEqual([
        { label: { heightMm: 24, media: "tze-24", fontFamily: "Inter", bold: false }, texts: ["Port\n08", "Port\n09", "Port\n10"], printerId: 1 },
      ]);
      expect(sent.check).toMatchObject([{ design: laidOut }]);
      expect(screen.queryByText("Save as profile")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Continue to printing" }));
      fireEvent.click(await screen.findByRole("button", { name: "Print 3 labels" }));

      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/print-jobs/78"));
      expect(sent.design).toMatchObject([
        { design: laidOut, printerId: 1, items: ["08", "09", "10"].map((n) => ({ fieldValues: { text: `Port\n${n}` }, quantity: 1 })) },
      ]);
    });

    it("prints them as one strip", async () => {
      const sent = stubServer();
      renderPage("/quick-print?mode=several");
      await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
      type("To", "2");
      fireEvent.click(screen.getByRole("button", { name: "Check the labels" }));
      await screen.findByText("2 labels will be printed", { exact: false });
      fireEvent.click(screen.getByLabelText("One strip with a fixed spacing"));
      fireEvent.click(screen.getByRole("button", { name: "Continue to printing" }));
      fireEvent.click(await screen.findByRole("button", { name: "Print 2 labels" }));

      await waitFor(() => expect(sent.design).toHaveLength(1));
      expect(sent.design[0]).toMatchObject({ items: [{ strip: { pitchMm: 31, rows: [{ text: "1" }, { text: "2" }] } }] });
    });

    it("goes back to the first step when the texts can't be laid out", async () => {
      stubServer({ refuse: "The label would be 1200 mm long." });
      renderPage("/quick-print?mode=several");
      await waitFor(() => expect(screen.getByLabelText("Tape")).toHaveDisplayValue("In the printer: 24 mm"));
      fireEvent.click(screen.getByRole("button", { name: "Check the labels" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("1200 mm long");
      expect(screen.getByRole("button", { name: "Check the labels" })).toBeInTheDocument();
    });
  });

  describe("a design", () => {
    const printIt = () => screen.getByRole("button", { name: "Continue to printing" });

    it("starts empty on the printer's tape, and is kept in this tab only", async () => {
      stubServer({ tapes: { 1: 9 } });
      renderPage("/quick-print?mode=design");

      await waitFor(() => expect(JSON.parse(sessionStorage.getItem("tapeory.quickPrint.design")!)).toMatchObject({ heightMm: 9, media: "tze-9" }));
      expect(printIt()).toBeDisabled();
      expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Add Field" }));
      await waitFor(() => expect(printIt()).toBeEnabled());
      expect(JSON.parse(sessionStorage.getItem("tapeory.quickPrint.design")!).objects).toHaveLength(1);

      fireEvent.click(printIt());
      expect(mockNavigate).toHaveBeenCalledWith("/quick-print?mode=design&view=single");
      fireEvent.click(screen.getByRole("button", { name: "Save as template…" }));
      expect(mockNavigate).toHaveBeenLastCalledWith("/templates/new", { state: { document: expect.objectContaining({ heightMm: 9 }) } });
    });

    const design = {
      ...JSON.parse(laidOut.editorJson),
      objects: [{ ...JSON.parse(laidOut.editorJson).objects[0], fieldName: "port", label: "Port", defaultValue: "7" }],
    };

    it("prints one label with its fields filled in", async () => {
      const sent = stubServer({ tapes: { 1: 12 } });
      sessionStorage.setItem("tapeory.quickPrint.design", JSON.stringify(design));
      renderPage("/quick-print?mode=design&view=single");

      expect(await screen.findByLabelText("Port *")).toHaveValue("7");
      expect(await screen.findByRole("alert")).toHaveTextContent("12 mm tape loaded, but this label needs 24 mm");
      type("Port *", "9");
      fireEvent.click(screen.getByRole("button", { name: "Submit Print Job" }));

      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/print-jobs/78"));
      expect(sent.design).toMatchObject([
        { design: { widthMm: 31, heightMm: 24, fields: [{ name: "port" }] }, items: [{ fieldValues: { port: "9" }, quantity: 1 }] },
      ]);
    });

    it("prints a numbered series", async () => {
      const sent = stubServer();
      sessionStorage.setItem("tapeory.quickPrint.design", JSON.stringify(design));
      renderPage("/quick-print?mode=design&view=bulk");
      fireEvent.click(await screen.findByRole("tab", { name: "Numbering" }));
      type("To", "2");
      fireEvent.click(screen.getByRole("button", { name: "Check the labels" }));
      fireEvent.click(await screen.findByRole("button", { name: "Continue to printing" }));
      fireEvent.click(await screen.findByRole("button", { name: "Print 2 labels" }));

      await waitFor(() => expect(sent.design).toHaveLength(1));
      expect(sent.design[0]).toMatchObject({ items: [{ fieldValues: { port: "1" } }, { fieldValues: { port: "2" } }] });
      expect(sent.layout).toEqual([]);
    });

    it("can start from the text, after asking about a design that is there", async () => {
      stubServer();
      renderPage();
      await screen.findByLabelText(/Font family/);
      type("Text", "Pump 3");
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      sessionStorage.setItem("tapeory.quickPrint.design", JSON.stringify(design));

      const edit = await screen.findByRole("button", { name: "Edit this label…" });
      fireEvent.click(edit);
      expect(confirm).toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();

      confirm.mockReturnValue(true);
      fireEvent.click(edit);
      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/quick-print?mode=design"));
      expect(JSON.parse(sessionStorage.getItem("tapeory.quickPrint.design")!).objects).toMatchObject([{ type: "text", text: "Pump 3", x: 1, fontSize: 20 }]);
      confirm.mockRestore();
    });
  });
});
