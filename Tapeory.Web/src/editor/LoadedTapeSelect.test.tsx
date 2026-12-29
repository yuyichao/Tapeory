import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoadedTapeSelect } from "./LoadedTapeSelect";

const printer = (id: number, name: string, extra = {}) => ({ id, name, model: "PT-P750W", onThisComputer: true, ...extra });

/** Answers the printer list, and each printer's status with what `tapes` holds for it at that time. */
function stubPrinters(printers: object[], tapes: Record<number, number | null | Promise<number | null>>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/printers")) return { ok: true, json: async () => printers } as Response;
      const loadedTapeMm = await tapes[Number(/printers\/(\d+)\/status/.exec(url)![1])];
      return { ok: true, json: async () => ({ available: loadedTapeMm !== null, loadedTapeMm }) } as Response;
    }),
  );
}

async function choose(name: string) {
  const select = await screen.findByLabelText("Tape in a printer");
  const option = screen.getByRole<HTMLOptionElement>("option", { name });
  fireEvent.change(select, { target: { value: option.value } });
}

describe("LoadedTapeSelect", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the height of the tape in the chosen printer", async () => {
    const onChange = vi.fn();
    stubPrinters([printer(1, "Lab"), printer(2, "Office", { model: "PT-P950NW" })], { 1: 12, 2: 36 });
    render(<LoadedTapeSelect onChange={onChange} />);

    await choose("Office");

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ heightMm: 36, media: "tze-36" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Office: 36 mm");
  });

  it("takes heat-shrink tube for what it is", async () => {
    const onChange = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const body = String(input).endsWith("/api/printers")
          ? [printer(1, "Cables")]
          : { available: true, loadedTapeMm: 24, loadedTube: "2:1" };
        return { ok: true, json: async () => body } as Response;
      }),
    );
    render(<LoadedTapeSelect onChange={onChange} />);

    await choose("Cables");

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ heightMm: 23.6, media: "HSe-251" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Cables: 23.6 mm · HSe-251");
  });

  it("asks again when the same printer is chosen after a tape change", async () => {
    const onChange = vi.fn();
    const tapes: Record<number, number> = { 1: 12 };
    stubPrinters([printer(1, "Lab")], tapes);
    render(<LoadedTapeSelect onChange={onChange} />);

    await choose("Lab");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ heightMm: 12, media: "tze-12" }));

    tapes[1] = 24;
    await choose("Lab");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ heightMm: 24, media: "tze-24" }));
  });

  it("leaves the label alone when the printer doesn't say", async () => {
    const onChange = vi.fn();
    stubPrinters([printer(1, "Lab")], { 1: null });
    render(<LoadedTapeSelect onChange={onChange} />);

    await choose("Lab");

    expect(await screen.findByText("Lab doesn’t say which tape is loaded.")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores a late answer from the printer chosen before", async () => {
    const onChange = vi.fn();
    let answer: (mm: number) => void = () => {};
    stubPrinters([printer(1, "Slow"), printer(2, "Fast")], { 1: new Promise<number>((resolve) => (answer = resolve)), 2: 9 });
    render(<LoadedTapeSelect onChange={onChange} />);

    await choose("Slow");
    await choose("Fast");
    await screen.findByText("Fast: 9 mm");
    answer(24);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Fast: 9 mm");
  });

  it("shows only printers that can be asked from here, and nothing without one", async () => {
    stubPrinters([printer(1, "Elsewhere", { onThisComputer: false })], {});
    const { container } = render(<LoadedTapeSelect onChange={vi.fn()} />);

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });
});
