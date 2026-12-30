import { useEffect, useRef, useState } from "react";
import Konva from "konva";
import type { KonvaEventObject } from "konva/lib/Node";
import { Group, Layer, Rect, Stage, Transformer } from "react-konva";
import { PIXELS_PER_MM } from "./constants";
import { handlesFor } from "./handles";
import { InlineBarcodeEditor, InlineTextEditor, MIN_CODE_INPUT_PX } from "./InlineTextEditor";
import { ObjectShape } from "./ObjectShape";
import { useDocumentFonts } from "./useDocumentFonts";
import { useTouchScreen } from "./useTouchScreen";
import type { LabelDocument, LabelObject, LabelObjectPatch } from "./types";
import type { CanvasView, Point, Size } from "./zoom";

// The middle button moves the label, not the object it is pressed on.
Konva.dragButtons = [0];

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
  unprintable?: { topMm: number; rightMm: number; bottomMm: number; leftMm: number } | null;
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
  onReveal,
  unprintable,
  readOnly = false,
  onSelect,
  onChange,
}: LabelCanvasProps) {
  const shapeRefs = useRef(new Map<string, Konva.Node>());
  const transformerRef = useRef<Konva.Transformer>(null);
  const touchScreen = useTouchScreen();
  const fontsVersion = useDocumentFonts(labelDocument);

  const [editingId, setEditingId] = useState<string | null>(null);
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

  const startEditing = (object: LabelObject) => {
    const box = shapeRefs.current.get(object.id)?.getClientRect();
    if (box) onReveal(object.type === "barcode" ? { ...box, width: Math.max(box.width, MIN_CODE_INPUT_PX) } : box);
    setEditingId(object.id);
  };

  const handlePress = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    const stage = e.target.getStage();
    const middle = "button" in e.evt && e.evt.button === 1;

    if ("button" in e.evt && !middle && (e.evt.button !== 0 || e.evt.ctrlKey)) return;
    // A press on something that can be dragged, or on the frame around the selected object, is for that.
    if (!middle && e.target !== stage && (e.target.findAncestor("Transformer", true) || dragged(e.target))) return;

    if (middle) e.evt.preventDefault();
    onStartPan(e.evt, e.target === stage && !middle ? () => onSelect(null) : undefined);
  };

  return (
    <div className="label-canvas">
      <Stage width={area?.width ?? 0} height={area?.height ?? 0} onMouseDown={handlePress} onTouchStart={handlePress}>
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
          <Group clipX={0} clipY={0} clipWidth={labelDocument.widthMm} clipHeight={labelDocument.heightMm}>
          {labelDocument.objects.map((object) => (
            <ObjectShape
              key={object.id}
              object={object}
              previewMode={previewMode}
              // With a finger, only the selected object moves; anywhere else a swipe scrolls the page.
              movable={!touchScreen || (object.id === selectedId && !previewMode)}
              fontsVersion={fontsVersion}
              onSelect={() => onSelect(object.id)}
              onEditText={previewMode || readOnly || object.locked ? undefined : () => startEditing(object)}
              editing={object === edited}
              onChange={(changes) => onChange(object.id, changes)}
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
              boundBoxFunc={(oldBox, newBox) =>
                newBox.width < 2 || newBox.height < 2 ? oldBox : newBox
              }
            />
          )}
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
            onClose={() => setEditingId(null)}
          />
        )}
        {edited?.type === "barcode" && (
          <InlineBarcodeEditor
            key={edited.id}
            object={edited}
            scale={scale}
            onChange={(changes) => onChange(edited.id, changes)}
            onClose={() => setEditingId(null)}
          />
        )}
      </div>
    </div>
  );
}

/** Whether a drag that starts on this node moves an object. */
function dragged(node: Konva.Node): boolean {
  return node.draggable() || (node.getParent() ? dragged(node.getParent()!) : false);
}
