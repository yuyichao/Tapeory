import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { DEFAULT_ZOOM } from "./constants";
import {
  fittingView,
  hiddenDirections,
  keepInSight,
  moveIntoSight,
  openingView,
  wheelFactor,
  wheelPixels,
  zoomAt,
  type CanvasView,
  type Point,
  type Size,
} from "./zoom";

/** Moving less than this is a click. */
const CLICK_PX = 4;
const TAP_PX = 10;

/** Safari's own events for a pinch on a touchpad. */
interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

type Gesture =
  | { kind: "pinch"; view: CanvasView; distance: number; middle: Point }
  | { kind: "pan"; view: CanvasView; from: Point; moving: boolean; dragged?: boolean; onClick?: () => void };

export interface CanvasViewControls {
  view: CanvasView;
  /** The size of the area in pixels; null until it is shown. */
  area: Size | null;
  /** Zooms around the middle of the area. */
  setZoom: (zoom: number) => void;
  /** Shows the whole label. */
  fit: () => void;
  /** Moves the label so that a box, in pixels of the area, is in sight. */
  reveal: (box: Point & Size) => void;
  /** Starts moving the label with a pressed mouse button or a finger. `onClick` is called if it didn't move. */
  startPan: (event: MouseEvent | TouchEvent, onClick?: () => void) => void;
  /** Ends it, and it won't be a click either. */
  cancelPan: () => void;
}

/**
 * Which part of the label the canvas area shows. The wheel and a pinch zoom around the pointer, and
 * dragging moves the label. A finger only moves a label that is partly out of sight, as a swipe
 * scrolls the page otherwise; two fingers always do.
 */
export function useCanvasView(
  areaRef: RefObject<HTMLElement | null>,
  /** False as long as the area isn't there. */
  shown: boolean,
  widthMm: number,
  heightMm: number,
): CanvasViewControls {
  const [area, setArea] = useState<Size | null>(null);
  const [view, setView] = useState<CanvasView>({ zoom: DEFAULT_ZOOM, x: 0, y: 0 });

  // Until the label is moved or zoomed by hand, it is placed anew when it or the area changes.
  const placement = useRef<typeof openingView | null>(openingView);
  const current = useRef({ view, area, label: { width: widthMm, height: heightMm } });
  useLayoutEffect(() => {
    current.current = { view, area, label: { width: widthMm, height: heightMm } };
  });

  const show = useCallback((next: CanvasView) => {
    const { area: size, label } = current.current;
    const kept = size ? keepInSight(next, size, label) : next;
    // Several events can come before the next rendering.
    current.current.view = kept;
    placement.current = null;
    setView(kept);
  }, []);

  useLayoutEffect(() => {
    const element = areaRef.current;
    if (!shown || !element) return;

    const measure = () =>
      setArea((before) =>
        before?.width === element.clientWidth && before.height === element.clientHeight
          ? before
          : { width: element.clientWidth, height: element.clientHeight },
      );
    measure();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [areaRef, shown]);

  useLayoutEffect(() => {
    if (!area) return;
    const label = { width: widthMm, height: heightMm };
    setView((before) => (placement.current ? placement.current(area, label) : keepInSight(before, area, label)));
  }, [area, widthMm, heightMm]);

  const gesture = useRef<Gesture | null>(null);

  useEffect(() => {
    const element = areaRef.current;
    if (!shown || !element) return;

    const at = (position: { clientX: number; clientY: number }): Point => {
      const box = element.getBoundingClientRect();
      return { x: position.clientX - box.left - element.clientLeft, y: position.clientY - box.top - element.clientTop };
    };

    function onWheel(event: WheelEvent) {
      const { view: now } = current.current;
      const { x, y } = wheelPixels(event);
      if (x === 0 && y === 0) return;
      event.preventDefault();

      if (!event.ctrlKey && (event.shiftKey || Math.abs(x) > Math.abs(y))) {
        // Sideways, or the wheel with Shift, which some browsers turn sideways themselves.
        show({ ...now, x: now.x - (x || y) });
      } else {
        show(zoomAt(now, now.zoom * wheelFactor(y, event.ctrlKey), at(event)));
      }
    }

    const distance = ([a, b]: TouchList | Touch[]) => Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    const middle = ([a, b]: TouchList | Touch[]) =>
      at({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });

    // These touches are kept from the canvas below, or the first finger would drag the object it landed on.
    function onTouchMove(event: TouchEvent) {
      const { touches } = event;

      if (touches.length === 2) {
        event.preventDefault();
        event.stopPropagation();
        if (gesture.current?.kind !== "pinch") {
          gesture.current = { kind: "pinch", view: current.current.view, distance: distance(touches), middle: middle(touches) };
        }
        const { view: from, distance: apart, middle: before } = gesture.current;
        const now = middle(touches);
        const zoomed = zoomAt(from, from.zoom * (distance(touches) / apart), before);
        show({ ...zoomed, x: zoomed.x + now.x - before.x, y: zoomed.y + now.y - before.y });
        return;
      }

      const pan = gesture.current;
      if (touches.length !== 1 || pan?.kind !== "pan") return;
      const x = touches[0].clientX - pan.from.x;
      const y = touches[0].clientY - pan.from.y;

      if (!pan.moving) {
        const { view: now, area: size, label } = current.current;
        const hidden = size ? hiddenDirections(now, size, label) : { x: false, y: false };
        const sideways = Math.abs(x) > Math.abs(y);
        if (!(sideways ? hidden.x : hidden.y)) {
          // The browser scrolls the page, unless this was only a finger that isn't quite still.
          if (Math.hypot(x, y) > TAP_PX) gesture.current = null;
          return;
        }
        // From the first move on, or the browser would have started to scroll.
        pan.moving = true;
      }

      event.preventDefault();
      if (Math.hypot(x, y) > TAP_PX) pan.dragged = true;
      show({ ...pan.view, x: pan.view.x + x, y: pan.view.y + y });
    }

    function onTouchEnd(event: TouchEvent) {
      if (event.touches.length >= 2) return;
      const ended = gesture.current;
      // The finger that is left after a pinch does nothing until it is put down again.
      gesture.current = null;
      if (event.type !== "touchend" || ended?.kind !== "pan") return;
      // The object that was under the finger when the label moved isn't tapped.
      if (ended.dragged) event.stopPropagation();
      else ended.onClick?.();
    }

    let gestureStart: { view: CanvasView; point: Point } | null = null;
    function onGestureStart(event: Event) {
      event.preventDefault();
      gestureStart = { view: current.current.view, point: at(event as GestureEvent) };
    }
    function onGestureChange(event: Event) {
      event.preventDefault();
      // On a touch screen, the touches have done it already.
      if (gestureStart && !gesture.current) {
        show(zoomAt(gestureStart.view, gestureStart.view.zoom * (event as GestureEvent).scale, gestureStart.point));
      }
    }

    // By hand, because React's own handlers can't stop the page from scrolling.
    const active = { passive: false };
    element.addEventListener("wheel", onWheel, active);
    element.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
    element.addEventListener("touchend", onTouchEnd, { capture: true });
    element.addEventListener("touchcancel", onTouchEnd);
    element.addEventListener("gesturestart", onGestureStart, active);
    element.addEventListener("gesturechange", onGestureChange, active);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchmove", onTouchMove, { capture: true });
      element.removeEventListener("touchend", onTouchEnd, { capture: true });
      element.removeEventListener("touchcancel", onTouchEnd);
      element.removeEventListener("gesturestart", onGestureStart);
      element.removeEventListener("gesturechange", onGestureChange);
    };
  }, [areaRef, shown, show]);

  const stopMouse = useRef<(() => void) | null>(null);
  useEffect(() => () => stopMouse.current?.(), []);

  const startPan = useCallback(
    (event: MouseEvent | TouchEvent, onClick?: () => void) => {
      const from = "touches" in event ? event.touches[0] : event;
      if (!from || ("touches" in event && event.touches.length !== 1)) return;
      const pan: Gesture = {
        kind: "pan",
        view: current.current.view,
        from: { x: from.clientX, y: from.clientY },
        moving: false,
        onClick,
      };

      if ("touches" in event) {
        gesture.current = pan;
        return;
      }

      stopMouse.current?.();
      const move = (e: MouseEvent) => {
        const x = e.clientX - pan.from.x;
        const y = e.clientY - pan.from.y;
        if (!pan.moving && Math.hypot(x, y) < CLICK_PX) return;
        pan.moving = true;
        areaRef.current?.classList.add("editor-canvas-area--moving");
        show({ ...pan.view, x: pan.view.x + x, y: pan.view.y + y });
      };
      const stop = () => {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
        areaRef.current?.classList.remove("editor-canvas-area--moving");
        stopMouse.current = null;
      };
      const up = () => {
        stop();
        if (!pan.moving) pan.onClick?.();
      };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
      stopMouse.current = stop;
    },
    [areaRef, show],
  );

  const cancelPan = useCallback(() => {
    gesture.current = null;
    stopMouse.current?.();
  }, []);

  const setZoom = useCallback(
    (zoom: number) => {
      const { view: now, area: size } = current.current;
      show(zoomAt(now, zoom, { x: (size?.width ?? 0) / 2, y: (size?.height ?? 0) / 2 }));
    },
    [show],
  );

  const fit = useCallback(() => {
    const { area: size, label } = current.current;
    if (!size) return;
    placement.current = fittingView;
    setView(fittingView(size, label));
  }, []);

  const reveal = useCallback(
    (box: Point & Size) => {
      const { view: now, area: size } = current.current;
      const next = size ? moveIntoSight(now, size, box) : now;
      if (next.x !== now.x || next.y !== now.y) show(next);
    },
    [show],
  );

  return { view, area, setZoom, fit, reveal, startPan, cancelPan };
}
