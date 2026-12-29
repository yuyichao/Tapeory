import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { resetFontCache } from "../api/fonts";
import { QuickPrintPage } from "./QuickPrintPage";

const mockNavigate = vi.fn();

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

/** A server whose printers hold `tapes`; a promise there keeps the answer back. */
function stubServer({
  printers = [office] as object[],
  tapes = { 1: 24 } as Record<number, number | null | Promise<number>>,
  tube = null as string | null,
  preview = {} as object,
  refuse = null as string | null,
} = {}) {
  const sent: Record<string, unknown[]> = { preview: [], print: [] };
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
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );

  return sent;
}

function renderPage() {
  render(
    <MemoryRouter>
      <QuickPrintPage />
    </MemoryRouter>,
  );
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const printButton = () => screen.getByRole("button", { name: "Print" });

describe("QuickPrintPage", () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    resetFontCache();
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
});
