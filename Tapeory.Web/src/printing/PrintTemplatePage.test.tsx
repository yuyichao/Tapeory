import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PrintTemplatePage } from "./PrintTemplatePage";

const mockNavigate = vi.fn();

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

function renderPage(id = 5) {
  return render(
    <MemoryRouter initialEntries={[`/templates/${id}/print`]}>
      <Routes>
        <Route path="/templates/:id/print" element={<PrintTemplatePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const templateDetail = {
  id: 5,
  name: "Shipping Label",
  description: null,
  category: null,
  tags: [],
  status: "Draft",
  sourceLbxUrl: null,
  conversionWarnings: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  currentVersion: {
    versionNumber: 1,
    widthMm: 50,
    heightMm: 25,
    editorJson: "{}",
    fields: [{ name: "name", label: "Name", defaultValue: "Default Name", required: true }],
    previewImageUrl: null,
    createdAt: "2026-01-01T00:00:00Z",
  },
};

function stubFetchRouter() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.endsWith("/api/templates/5") && (!init || init.method === undefined)) {
        return { ok: true, json: async () => templateDetail } as Response;
      }

      if (url.endsWith("/api/templates/5/preview")) {
        return { ok: true, blob: async () => new Blob(["png-bytes"], { type: "image/png" }) } as Response;
      }

      if (url.endsWith("/api/print-jobs")) {
        return { ok: true, json: async () => ({ id: 99 }) } as Response;
      }

      if (url.endsWith("/api/printers")) {
        return { ok: true, json: async () => [] } as Response;
      }

      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
}

describe("PrintTemplatePage", () => {
  it("prints with cut settings of its own, starting from the option chosen before", async () => {
    stubFetchRouter();
    const fallback = vi.mocked(fetch).getMockImplementation()!;
    const printer = {
      id: 3, name: "Lab", model: "PT-P750W", isDefault: true, enabled: true, onThisComputer: true,
      resolutions: [{ quality: "Standard", horizontalDpi: 180, verticalDpi: 180 }],
      cutModes: ["AutoCut", "HalfCut"],
      customCut: { maxCutEvery: 99, halfCut: true, afterLast: ["Cut", "Feed", "Keep"], stripLeadMm: 22 },
    };
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/printers")) return { ok: true, json: async () => [printer] } as Response;
      if (url.endsWith("/status")) return { ok: true, json: async () => ({ available: false, loadedTapeMm: null }) } as Response;
      return fallback(input, init);
    });

    renderPage();
    const cutting = await screen.findByLabelText("Cutting");
    fireEvent.change(cutting, { target: { value: "HalfCut" } });
    expect(screen.queryByLabelText("After the last label")).not.toBeInTheDocument();
    fireEvent.change(cutting, { target: { value: "Custom" } });

    // What "Half cut" stands for.
    expect(screen.getByLabelText("Half cut between labels")).toBeChecked();
    expect(screen.getByLabelText("Cut labels off")).not.toBeChecked();

    // Fed out uncut doesn't go with labels that are cut off.
    fireEvent.change(screen.getByLabelText("After the last label"), { target: { value: "Feed" } });
    fireEvent.click(screen.getByLabelText("Cut labels off"));
    expect(screen.getByLabelText("After the last label")).toHaveValue("Cut");
    expect(screen.queryByText(/blank tape/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("After every … labels"), { target: { value: "10" } });
    expect(screen.getByText("On this printer, each strip starts with about 22 mm of blank tape.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Submit Print Job" }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    const [, init] = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith("/api/print-jobs"))!;
    expect(JSON.parse(init!.body as string)).toMatchObject({
      cutMode: "Custom",
      cut: { cutEvery: 10, halfCut: true, cutMarks: false, afterLast: "Cut" },
    });
  });

  beforeEach(() => {
    mockNavigate.mockClear();

    if (!URL.createObjectURL) {
      (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:mock";
    }
    if (!URL.revokeObjectURL) {
      (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    }

    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads the template and pre-fills field defaults", async () => {
    stubFetchRouter();

    renderPage();

    expect(await screen.findByText("Print: Shipping Label")).toBeInTheDocument();
    expect(screen.getByLabelText(/name \*/i)).toHaveValue("Default Name");
  });

  it("renders the preview on its own and re-renders it with the typed values", async () => {
    stubFetchRouter();

    renderPage();
    await screen.findByText("Print: Shipping Label");

    await waitFor(() => expect(screen.getByAltText("Label preview")).toHaveAttribute("src", "blob:mock"));

    const previewBodies = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) => String(input).endsWith("/api/templates/5/preview"))
        .map(([, init]) => JSON.parse(String(init?.body)));
    expect(previewBodies()).toEqual([{ fieldValues: { name: "Default Name" }, format: "png" }]);

    fireEvent.change(screen.getByLabelText(/name \*/i), { target: { value: "Ada" } });

    await waitFor(() => expect(previewBodies().at(-1)).toEqual({ fieldValues: { name: "Ada" }, format: "png" }));
  });

  it("submits the print job and navigates to the job detail page", async () => {
    stubFetchRouter();

    renderPage();
    await screen.findByText("Print: Shipping Label");

    fireEvent.click(screen.getByRole("button", { name: "Submit Print Job" }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/print-jobs/99"));
  });

  it("preselects the default printer and submits its id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.endsWith("/api/templates/5") && (!init || init.method === undefined)) {
          return { ok: true, json: async () => templateDetail } as Response;
        }

        if (url.endsWith("/api/templates/5/preview")) {
          return { ok: true, blob: async () => new Blob(["png-bytes"], { type: "image/png" }) } as Response;
        }

        if (url.endsWith("/api/printers")) {
          return {
            ok: true,
            json: async () => [
              { id: 1, name: "Front Desk", isDefault: false, enabled: true },
              { id: 2, name: "Back Office", isDefault: true, enabled: true },
            ],
          } as Response;
        }

        if (url.endsWith("/api/print-jobs")) {
          const body = JSON.parse((init?.body as string) ?? "{}");
          expect(body.printerId).toBe(2);
          expect(body.printerName).toBeNull();
          return { ok: true, json: async () => ({ id: 99 }) } as Response;
        }

        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    renderPage();
    await screen.findByText("Print: Shipping Label");

    expect(await screen.findByDisplayValue(/Back Office \(default\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Submit Print Job" }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/print-jobs/99"));
  });

  it("offers the selected printer's resolutions and submits the chosen quality", async () => {
    let submitted: Record<string, unknown> | null = null;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.endsWith("/api/templates/5") && (!init || init.method === undefined)) {
          return { ok: true, json: async () => templateDetail } as Response;
        }

        if (url.endsWith("/api/templates/5/preview")) {
          return { ok: true, blob: async () => new Blob(["png-bytes"], { type: "image/png" }) } as Response;
        }

        if (url.endsWith("/api/printers")) {
          return {
            ok: true,
            json: async () => [
              {
                id: 1,
                name: "P750W",
                isDefault: true,
                enabled: true,
                resolutions: [
                  { quality: "Standard", horizontalDpi: 180, verticalDpi: 180 },
                  { quality: "High", horizontalDpi: 360, verticalDpi: 180 },
                ],
                cutModes: ["AutoCut", "CutAtEnd", "CutMarks"],
              },
            ],
          } as Response;
        }

        if (url.endsWith("/api/printers/1/status")) {
          return {
            ok: true,
            json: async () => ({ available: true, loadedTapeMm: 12, display: "READY", problem: null }),
          } as Response;
        }

        if (url.endsWith("/api/print-jobs")) {
          submitted = JSON.parse((init?.body as string) ?? "{}");
          return { ok: true, json: async () => ({ id: 99 }) } as Response;
        }

        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    renderPage();
    await screen.findByText("Print: Shipping Label");

    // The template is 25 mm high (24 mm tape), but the printer reports 12 mm tape.
    expect(await screen.findByRole("alert")).toHaveTextContent("12 mm tape loaded, but this label needs 24 mm");

    const qualitySelect = await screen.findByLabelText("Print quality");
    expect(screen.getByRole("option", { name: "High (180 × 360 dpi)" })).toBeInTheDocument();
    fireEvent.change(qualitySelect, { target: { value: "High" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Print Job" }));

    expect(screen.getByLabelText("Cutting")).toHaveValue("AutoCut");
    // Only the options this printer's model offers.
    expect(screen.queryByRole("option", { name: "Half cut" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Cut marks" })).toBeInTheDocument();
    await waitFor(() => expect(submitted).toMatchObject({ printerId: 1, quality: "High", cutMode: "AutoCut" }));
  });

  it("shows a load error when the template can't be fetched", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => null } as Response));

    renderPage();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("repeats a label at a fixed spacing on one strip", async () => {
    stubFetchRouter();
    renderPage();
    await screen.findByText("Print: Shipping Label");

    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "3" } });
    fireEvent.click(screen.getByLabelText("One strip with a fixed spacing"));
    fireEvent.change(screen.getByLabelText("Spacing, left edge to left edge (mm)"), { target: { value: "60.5" } });
    fireEvent.change(screen.getByLabelText("Before the first (mm)"), { target: { value: "2" } });
    expect(screen.getByText("The strip is 173 mm long.")).toBeInTheDocument();
    expect(await screen.findByAltText("Preview of the strip")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Submit Print Job" }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/print-jobs/99"));

    const row = { name: "Default Name" };
    const strip = { pitchMm: 60.5, startMm: 2, endMm: 0, rows: [row, row, row] };
    const bodies = (path: string) =>
      vi.mocked(fetch).mock.calls.filter(([input]) => String(input).endsWith(path)).map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies("/api/print-jobs")[0].items).toEqual([{ fieldValues: {}, quantity: 1, strip }]);
    expect(bodies("/preview").at(-1).strip).toEqual(strip);
  });

  it("doesn't print a strip the printer can't make", async () => {
    stubFetchRouter();
    renderPage();
    await screen.findByText("Print: Shipping Label");

    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "21" } });
    fireEvent.click(screen.getByLabelText("One strip with a fixed spacing"));
    expect(screen.getByRole("alert")).toHaveTextContent("1,050 mm long; the printer can print at most 1,000 mm");
    expect(screen.getByRole("button", { name: "Submit Print Job" })).toBeDisabled();
  });

  it.each([
    { model: "PT-P950NW", loadedTapeMm: 36, heightMm: 36, warning: null },
    { model: "PT-P950NW", loadedTapeMm: 24, heightMm: 36, warning: "24 mm tape loaded, but this label needs 36 mm" },
    // The roll's width isn't a tape width; the server compares it before printing.
    { model: "QL-820NWB", loadedTapeMm: 62, heightMm: 62, warning: null },
  ])("compares a $heightMm mm label with $loadedTapeMm mm in a $model", async ({ model, loadedTapeMm, heightMm, warning }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/preview")) return { ok: true, blob: async () => new Blob(["png"]) } as Response;
        const body = url.endsWith("/api/printers")
          ? [{ id: 1, name: "Printer", model, isDefault: true, enabled: true, resolutions: [], cutModes: ["AutoCut"] }]
          : url.endsWith("/api/printers/1/status")
            ? { available: true, loadedTapeMm, display: "READY", problem: null }
            : { ...templateDetail, currentVersion: { ...templateDetail.currentVersion, heightMm } };
        return { ok: true, json: async () => body } as Response;
      }),
    );

    renderPage();
    await screen.findByText("Print: Shipping Label");
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/printers/1/status"));

    if (warning) {
      expect(await screen.findByRole("alert")).toHaveTextContent(warning);
    } else {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    }
  });
});
