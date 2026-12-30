import { useEffect, useRef, useState } from "react";
import Konva from "konva";
import type { KonvaEventObject } from "konva/lib/Node";
import { Group, Layer, Line, Rect, Stage, Transformer } from "react-konva";
import { PIXELS_PER_MM } from "./constants";
import { handlesFor } from "./handles";
import { InlineBarcodeEditor, InlineTextEditor, MIN_CODE_INPUT_PX } from "./InlineTextEditor";
import { ObjectShape } from "./ObjectShape";
import { outline } from "./document";
import { snapAngles, snapLines, snapMove, snapResize, type Guide, type Margins, type TurnedBox } from "./snapping";
import { useDocumentFonts } from "./useDocumentFonts";
import { useTouchScreen } from "./useTouchScreen";
import type { LabelDocument, LabelObject, LabelObjectPatch } from "./types";
import type { CanvasView, Point, Size } from "./zoom";

// The middle button moves the label, not the object it is pressed on.
Konva.dragButtons = [0];

/** Where a menu was asked for. */
export interface CanvasMenuRequest {
  /** The object there, or null for the label itself. */
  id: string | null;
  /** In the window. */
  x: number;
  y: number;
  /** On the label, in mm. */
  at: Point;
}

const LONG_PRESS_MS = 500;
const LONG_PRESS_PX = 10;

/** How near an object has to be turned to an angle to jump to it. */
const ANGLE_REACH_DEG = 4;

interface LabelCanvasProps {
  document: LabelDocument;
  selectedId: string | null;
  previewMode: boolean;
  view: CanvasView;
  /** The area to fill, in pixels; null before it is known. */
  area: Size | null;
  /** A press where there is nothing to drag, which moves the label. */
  onStartPan: (event: MouseEvent | TouchEvent, onClick?: () => void) => void;
  /** Margins in mm the printer can't print on; drawn as a dashed line around what it can. */
  unprintable?: Margins | null;
  /** Brings what is moved, resized or turned in line with other things. */
  snap: boolean;
  /** Forgets a press that turned out to be for something else. */
  onCancelPan: () => void;
  /** A right click, or a finger that stays where it is. */
  onMenu: (request: CanvasMenuRequest) => void;
  /** The object whose text or value is being edited on the label. */
  editingId: string | null;
  onEdit: (id: string | null) => void;
  /** Moves the label so that a box, in pixels of the area, is in sight. */
  onReveal: (box: Point & Size) => void;
  /** Nothing can be changed, so a double click doesn't open a text or a code either. */
  readOnly?: boolean;
  onSelect: (id: string | null) => void;
  onChange: (id: string, changes: LabelObjectPatch) => void;
}

export function LabelCanvas({
  document: labelDocument,
  selectedId,
  previewMode,
  view,
  area,
  onStartPan,
  onCancelPan,
  onMenu,
  editingId,
  onEdit,
  onReveal,
  unprintable,
  snap,
  readOnly = false,
  onSelect,
  onChange,
}: LabelCanvasProps) {
  const shapeRefs = useRef(new Map<string, Konva.Node>());
  const transformerRef = useRef<Konva.Transformer>(null);
  const touchScreen = useTouchScreen();
  const fontsVersion = useDocumentFonts(labelDocument);

  const edited = previewMode ? undefined : labelDocument.objects.find((object) => object.id === editingId);

  useEffect(() => {
    const transformer = transformerRef.current;

    if (!transformer) {
      return;
    }

    const node = selectedId ? shapeRefs.current.get(selectedId) : undefined;
    transformer.nodes(node ? [node] : []);
    transformer.getLayer()?.batchDraw();
  }, [selectedId, labelDocument.objects, fontsVersion, editingId]);

  const scale = PIXELS_PER_MM * view.zoom;
  const selectedObject = labelDocument.objects.find((object) => object.id === selectedId);
  const showTransformer = !previewMode && !!selectedObject && !selectedObject.locked && !edited;

  // The objects by when they were selected, the last one first.
  const focused = useRef<string[]>([]);
  useEffect(() => {
    if (selectedId) focused.current = [selectedId, ...focused.current.filter((id) => id !== selectedId)];
  }, [selectedId]);

  const [guides, setGuides] = useState<Guide[]>([]);
  const showGuides = (next: Guide[]) => setGuides((shown) => (JSON.stringify(shown) === JSON.stringify(next) ? shown : next));
  const snapsWith = (evt: MouseEvent | TouchEvent) => snap && !evt.ctrlKey && !evt.metaKey;

  const handleDragMove = (e: KonvaEventObject<DragEvent>) => {
    const node = e.target;
    const object = labelDocument.objects.find((other) => other.id === objectAt(node));
    if (!object) return;
    if (!snapsWith(e.evt)) return showGuides([]);

    const box = outline({ ...object, x: node.x(), y: node.y() });
    const moved = snapMove(box, snapLines(labelDocument, object, focused.current, unprintable), scale);
    node.position({ x: node.x() + moved.x, y: node.y() + moved.y });
    showGuides(moved.guides);
  };

  /** While a handle is dragged: whether to snap, which boundBox isn't told the keys for. */
  const resizing = useRef({ snaps: false, angles: [] as number[] });
  const handleAnchorDrag = (_: Point, position: Point, evt: MouseEvent | TouchEvent): Point => {
    const transformer = transformerRef.current;
    if (!transformer || !selectedObject) return position;

    const turning = transformer.getActiveAnchor() === "rotater";
    // Alt resizes around the middle, so then both sides move.
    const snaps = snapsWith(evt) && (turning || !evt.altKey);
    resizing.current = { snaps, angles: snaps && turning ? snapAngles(labelDocument, selectedObject, focused.current) : [] };
    if (turning) transformer.rotationSnaps(resizing.current.angles);
    return position;
  };

  /** Konva's boxes are in pixels of the area, and include the stroke of a line. */
  const boundBox = (oldBox: TurnedBox, newBox: TurnedBox): TurnedBox => {
    const anchor = transformerRef.current?.getActiveAnchor();
    if (!anchor || !selectedObject) return newBox;

    const inMm = { ...newBox, x: (newBox.x - view.x) / scale, y: (newBox.y - view.y) / scale, width: newBox.width / scale, height: newBox.height / scale };
    if (anchor === "rotater") {
      showGuides(angleGuides(inMm, resizing.current.angles));
      return newBox;
    }
    if (newBox.width < 2 || newBox.height < 2) return oldBox;
    if (!resizing.current.snaps) {
      showGuides([]);
      return newBox;
    }

    const lines = snapLines(labelDocument, selectedObject, focused.current, unprintable);
    const { box, guides: next } = snapResize(inMm, anchor, strokeInset(selectedObject), lines, scale);
    showGuides(next);
    return { ...box, x: box.x * scale + view.x, y: box.y * scale + view.y, width: box.width * scale, height: box.height * scale };
  };

  // Wherever it was started, what is edited has to be in sight.
  const reveal = useRef(onReveal);
  useEffect(() => {
    reveal.current = onReveal;
  });
  const editedId = edited?.id;
  const editedBarcode = edited?.type === "barcode";
  useEffect(() => {
    const box = editedId === undefined ? undefined : shapeRefs.current.get(editedId)?.getClientRect();
    if (box) reveal.current(editedBarcode ? { ...box, width: Math.max(box.width, MIN_CODE_INPUT_PX) } : box);
  }, [editedId, editedBarcode]);

  /** The object a node is a part of. The frame belongs to the selected one. */
  const objectAt = (target: Konva.Node): string | null => {
    if (target.findAncestor("Transformer", true)) return selectedId;
    for (let node: Konva.Node | null = target; node; node = node.getParent()) {
      for (const [id, shape] of shapeRefs.current) if (shape === node) return id;
    }
    return null;
  };

  const longPress = useRef<{ stop: () => void; openedAt: number }>({ stop: () => {}, openedAt: 0 });
  useEffect(() => () => longPress.current.stop(), []);
  const hasMenu = !readOnly && !previewMode;

  const openMenu = (target: Konva.Node, x: number, y: number) => {
    const box = target.getStage()!.container().getBoundingClientRect();
    const id = objectAt(target);
    onCancelPan();
    onEdit(null);
    onSelect(id);
    onMenu({ id, x, y, at: { x: (x - box.left - view.x) / scale, y: (y - box.top - view.y) / scale } });
  };

  const handleContextMenu = (e: KonvaEventObject<PointerEvent>) => {
    if (!hasMenu) return;
    e.evt.preventDefault();
    longPress.current.stop();
    // Some touch screens have this event for a long press, too.
    if (Date.now() - longPress.current.openedAt > 1000) openMenu(e.target, e.evt.clientX, e.evt.clientY);
  };

  // Not every touch screen has an event for a long press.
  const waitForLongPress = (target: Konva.Node, evt: TouchEvent) => {
    longPress.current.stop();
    if (!hasMenu || evt.touches.length !== 1) return;
    const { clientX, clientY } = evt.touches[0];

    const moved = (event: TouchEvent) => {
      const finger = event.touches[0];
      if (event.touches.length > 1 || Math.hypot(finger.clientX - clientX, finger.clientY - clientY) > LONG_PRESS_PX) stop();
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("touchmove", moved, true);
      window.removeEventListener("touchend", stop, true);
      window.removeEventListener("touchcancel", stop, true);
    };
    const timer = setTimeout(() => {
      stop();
      longPress.current.openedAt = Date.now();
      draggedNode(target)?.stopDrag();
      // Lifting the finger isn't a tap on what is under it then.
      window.addEventListener(
        "touchend",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
        },
        { capture: true, passive: false, once: true },
      );
      openMenu(target, clientX, clientY);
    }, LONG_PRESS_MS);
    window.addEventListener("touchmove", moved, true);
    window.addEventListener("touchend", stop, true);
    window.addEventListener("touchcancel", stop, true);
    longPress.current.stop = stop;
  };

  const handlePress = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    const stage = e.target.getStage();
    const middle = "button" in e.evt && e.evt.button === 1;

    if ("touches" in e.evt) waitForLongPress(e.target, e.evt);
    if ("button" in e.evt && !middle && (e.evt.button !== 0 || e.evt.ctrlKey)) return;
    // A press on something that can be dragged, or on the frame around the selected object, is for that.
    if (!middle && e.target !== stage && (e.target.findAncestor("Transformer", true) || draggedNode(e.target))) return;

    if (middle) e.evt.preventDefault();
    onStartPan(e.evt, e.target === stage && !middle ? () => onSelect(null) : undefined);
  };

  return (
    <div className="label-canvas">
      <Stage width={area?.width ?? 0} height={area?.height ?? 0} onMouseDown={handlePress} onTouchStart={handlePress} onContextMenu={handleContextMenu}>
        <Layer x={view.x} y={view.y} scaleX={scale} scaleY={scale}>
          <Rect
            x={0}
            y={0}
            width={labelDocument.widthMm}
            height={labelDocument.heightMm}
            fill="#ffffff"
            stroke="#d0d0d0"
            strokeWidth={1 / scale}
            shadowColor="#000000"
            shadowOpacity={0.22}
            shadowBlur={14 / scale}
            shadowOffsetY={4 / scale}
            listening={false}
          />
          {/* What is outside the label doesn't print; the frame of the selected object still shows there. */}
          <Group
            clipX={0}
            clipY={0}
            clipWidth={labelDocument.widthMm}
            clipHeight={labelDocument.heightMm}
            onDragStart={(e) => onSelect(objectAt(e.target))}
            onDragMove={handleDragMove}
            onDragEnd={() => showGuides([])}
          >
          {labelDocument.objects.map((object) => (
            <ObjectShape
              key={object.id}
              object={object}
              previewMode={previewMode}
              // With a finger, only the selected object moves; anywhere else a swipe scrolls the page.
              movable={!touchScreen || (object.id === selectedId && !previewMode)}
              fontsVersion={fontsVersion}
              onSelect={() => onSelect(object.id)}
              onEditText={previewMode || readOnly || object.locked ? undefined : () => onEdit(object.id)}
              editing={object === edited}
              onChange={(changes) => onChange(object.id, tidy(changes))}
              registerNode={(node) => {
                if (node) {
                  shapeRefs.current.set(object.id, node);
                } else {
                  shapeRefs.current.delete(object.id);
                }
              }}
            />
          ))}
          </Group>
          {/* The printable area: content outside the dashed line is cut off. Over the objects, and
              never in the way of the pointer. */}
          {!previewMode &&
            unprintable &&
            unprintable.topMm + unprintable.rightMm + unprintable.bottomMm + unprintable.leftMm > 0 && (
              <Rect
                name="printable-area"
                x={unprintable.leftMm}
                y={unprintable.topMm}
                width={Math.max(0, labelDocument.widthMm - unprintable.leftMm - unprintable.rightMm)}
                height={Math.max(0, labelDocument.heightMm - unprintable.topMm - unprintable.bottomMm)}
                stroke="#dc2626"
                opacity={0.45}
                strokeWidth={0.18}
                dash={[1.2, 0.8]}
                listening={false}
              />
            )}
          {showTransformer && (
            <Transformer
              ref={transformerRef}
              rotateEnabled
              enabledAnchors={handlesFor(selectedObject, scale, touchScreen)}
              flipEnabled={false}
              // Around the outline that is measured. A straight line has none without its stroke.
              ignoreStroke={selectedObject.type !== "line"}
              rotationSnapTolerance={ANGLE_REACH_DEG}
              anchorDragBoundFunc={handleAnchorDrag}
              boundBoxFunc={boundBox}
              onTransformEnd={() => showGuides([])}
            />
          )}
          {guides.map((guide) => (
            <Line
              key={guide.points.join()}
              name="guide"
              points={guide.points}
              stroke="#d946ef"
              strokeWidth={1 / scale}
              listening={false}
            />
          ))}
        </Layer>
      </Stage>
      <div className="label-canvas__boxes" style={{ left: view.x, top: view.y }}>
        {edited && (edited.type === "text" || edited.type === "dynamicField") && (
          <InlineTextEditor
            key={edited.id}
            object={edited}
            scale={scale}
            labelWidthMm={labelDocument.widthMm}
            onChange={(changes) => onChange(edited.id, changes)}
            onClose={() => onEdit(null)}
          />
        )}
        {edited?.type === "barcode" && (
          <InlineBarcodeEditor
            key={edited.id}
            object={edited}
            scale={scale}
            onChange={(changes) => onChange(edited.id, changes)}
            onClose={() => onEdit(null)}
          />
        )}
      </div>
    </div>
  );
}

/** The object that a drag from this node moves. */
function draggedNode(node: Konva.Node): Konva.Node | null {
  const parent = node.getParent();
  return node.draggable() ? node : parent && draggedNode(parent);
}

/** The part of a line's box that is its stroke, at each end. */
function strokeInset(object: LabelObject): Size {
  if (object.type !== "line") return { width: 0, height: 0 };
  const [x1, y1, x2, y2] = object.points;
  const part = (length: number) => object.strokeWidth / 2 / (Math.abs(length) + object.strokeWidth);
  return { width: part(x2 - x1), height: part(y2 - y1) };
}

/** A line through the middle of a box along the angle it was brought to. */
function angleGuides(box: TurnedBox, angles: number[]): Guide[] {
  const degrees = (box.rotation * 180) / Math.PI;
  const on = angles.some((angle) => Math.abs(((((angle - degrees) % 360) + 540) % 360) - 180) < 0.01);
  if (!on) return [];

  const [cos, sin] = [Math.cos(box.rotation), Math.sin(box.rotation)];
  const x = box.x + (box.width * cos - box.height * sin) / 2;
  const y = box.y + (box.width * sin + box.height * cos) / 2;
  const reach = Math.max(box.width, box.height);
  return [{ points: [x - reach * cos, y - reach * sin, x + reach * cos, y + reach * sin] }];
}

/** Without the tails of a calculation in pixels, such as 19.999999999. */
function tidy(changes: LabelObjectPatch): LabelObjectPatch {
  const round = (value: unknown): unknown =>
    typeof value === "number" ? Math.round(value * 1000) / 1000 : Array.isArray(value) ? value.map(round) : value;
  return Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, round(value)])) as LabelObjectPatch;
}
