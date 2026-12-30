import { fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCanvasView, type CanvasViewControls } from "./useCanvasView";

let canvas: CanvasViewControls;
const onCanvas = vi.fn();
const onClick = vi.fn();

/** The label is 400 × 200 pixels at 200 %, in an area of 800 × 400. */
function Editor({ widthMm = 50 }: { widthMm?: number }) {
  const area = useRef<HTMLDivElement>(null);
  canvas = useCanvasView(area, true, widthMm, 25);
  return (
    <div ref={area}>
      <canvas
        data-testid="canvas"
        ref={(node) => node?.addEventListener("touchmove", onCanvas)}
        onMouseDown={(event) => canvas.startPan(event.nativeEvent, onClick)}
        onTouchStart={(event) => canvas.startPan(event.nativeEvent, onClick)}
      />
    </div>
  );
}

const touches = (...points: [number, number][]) => ({ touches: points.map(([clientX, clientY]) => ({ clientX, clientY })) });

function open() {
  const result = render(<Editor />);
  return { ...result, target: result.getByTestId("canvas") };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
});

describe("useCanvasView", () => {
  it("keeps the label in the middle until it is moved", () => {
    const { rerender, target } = open();
    expect(canvas.view).toEqual({ zoom: 2, x: 200, y: 100 });
    rerender(<Editor widthMm={60} />);
    expect(canvas.view.x).toBe(160);

    fireEvent.mouseDown(target, { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(window, { clientX: 40, clientY: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseMove(window, { clientX: 400, clientY: 0 });
    expect(canvas.view).toEqual({ zoom: 2, x: 190, y: 90 });
    expect(onClick).not.toHaveBeenCalled();

    rerender(<Editor widthMm={50} />);
    expect(canvas.view.x).toBe(190);
  });

  it("takes a press that doesn't move for a click", () => {
    const { target } = open();
    fireEvent.mouseDown(target, { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(window, { clientX: 12, clientY: 10 });
    fireEvent.mouseUp(window);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(canvas.view.x).toBe(200);
  });

  it("zooms around the pointer with the wheel, and moves sideways with it", () => {
    const { target } = open();
    fireEvent.wheel(target, { deltaY: -100, clientX: 200, clientY: 100 });
    expect(canvas.view).toMatchObject({ x: 200, y: 100 });
    expect(canvas.view.zoom).toBeCloseTo(2.3, 1);

    fireEvent.wheel(target, { deltaX: 30, deltaY: 2 });
    expect(canvas.view.x).toBe(170);
    fireEvent.wheel(target, { deltaY: 30, shiftKey: true });
    expect(canvas.view.x).toBe(140);
  });

  it("zooms and moves with two fingers, and keeps those touches from the canvas", () => {
    const { target } = open();
    fireEvent.touchMove(target, touches([200, 100], [300, 100]));
    fireEvent.touchMove(target, touches([200, 120], [350, 120]));

    // What was between the fingers still is: 50 pixels into the label at 200 %, 75 at 300 %.
    expect(canvas.view).toEqual({ zoom: 3, x: 200, y: 120 });
    expect(onCanvas).not.toHaveBeenCalled();

    // The next pinch starts anew.
    fireEvent.touchEnd(target, touches());
    fireEvent.touchMove(target, touches([0, 0], [300, 0]));
    expect(canvas.view.zoom).toBe(3);
  });

  it("leaves one finger to the page as long as the whole label shows", () => {
    const { target } = open();
    const swipe = () => {
      fireEvent.touchStart(target, touches([300, 200]));
      const scrolls = fireEvent.touchMove(target, touches([260, 200]));
      fireEvent.touchEnd(target, touches());
      return scrolls;
    };

    expect(swipe()).toBe(true);
    expect(canvas.view.x).toBe(200);

    fireEvent.touchMove(target, touches([200, 100], [300, 100]));
    fireEvent.touchMove(target, touches([500, 100], [600, 100]));
    fireEvent.touchEnd(target, touches());
    expect(canvas.view.x).toBe(500);

    expect(swipe()).toBe(false);
    expect(canvas.view.x).toBe(460);
    expect(onClick).not.toHaveBeenCalled();

    fireEvent.touchStart(target, touches([300, 200]));
    fireEvent.touchEnd(target, touches());
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
