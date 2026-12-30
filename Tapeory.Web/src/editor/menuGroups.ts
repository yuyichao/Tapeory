import type { TFunction } from "i18next";
import type { ContextMenuItem } from "../components/ContextMenu";
import { centerOnLabel, type ReorderDirection } from "./document";
import { fitBox, isTextLike } from "./textBox";
import type { LabelObject, LabelObjectPatch, LabelObjectType } from "./types";

interface MenuOptions {
  t: TFunction;
  /** What the menu is for: an object, or without one the label. */
  object: LabelObject | null;
  labelSize: { widthMm: number; heightMm: number };
  onChange: (changes: LabelObjectPatch) => void;
  onEdit: () => void;
  onInsertField: () => void;
  onDuplicate: () => void;
  onReorder: (direction: ReorderDirection) => void;
  onDelete: () => void;
  onShowProperties: () => void;
  onAdd: (type: Exclude<LabelObjectType, "image">) => void;
  /** Absent if there is nothing to undo or redo. */
  onUndo?: () => void;
  onRedo?: () => void;
  onZoomToFit: () => void;
}

/** What the menu on the label offers. Everything else about an object is in its properties. */
export function menuGroups(options: MenuOptions): ContextMenuItem[][] {
  return options.object ? objectGroups(options, options.object) : labelGroups(options);
}

function labelGroups({ t, onAdd, onUndo, onRedo, onZoomToFit }: MenuOptions): ContextMenuItem[][] {
  const add = (type: Exclude<LabelObjectType, "image">, key: string) => ({ label: t(`editor.toolbar.${key}`), onSelect: () => onAdd(type) });
  return [
    [
      add("text", "addText"),
      add("dynamicField", "addField"),
      add("barcode", "addBarcode"),
      add("rect", "addRectangle"),
      add("ellipse", "addEllipse"),
      add("line", "addLine"),
    ],
    [
      { label: t("editor.toolbar.undo"), onSelect: () => onUndo?.(), disabled: !onUndo },
      { label: t("editor.toolbar.redo"), onSelect: () => onRedo?.(), disabled: !onRedo },
    ],
    [{ label: t("editor.toolbar.zoomToFitHint"), onSelect: onZoomToFit }],
  ];
}

function objectGroups(options: MenuOptions, object: LabelObject): ContextMenuItem[][] {
  const { t, labelSize, onChange, onReorder } = options;
  // A locked object stays where it is; it can be unlocked here.
  const { locked } = object;
  const center = (axis: "horizontal" | "vertical") => onChange(centerOnLabel(object, labelSize.widthMm, labelSize.heightMm, axis));

  const content: ContextMenuItem[] = [];
  if (isTextLike(object)) {
    content.push(
      { label: t("editor.menu.editText"), onSelect: options.onEdit, disabled: locked },
      { label: t("editor.properties.insertField"), onSelect: options.onInsertField, disabled: locked },
      {
        label: t("editor.properties.sizeToText"),
        disabled: locked,
        onSelect: () => {
          const { x, y, width, height } = fitBox(object, "width", "height");
          onChange({ x, y, width, height });
        },
      },
    );
  } else if (object.type === "barcode") {
    content.push({ label: t("editor.menu.editValue"), onSelect: options.onEdit, disabled: locked });
  }

  return [
    content,
    [
      { label: t("editor.menu.centerHorizontally"), onSelect: () => center("horizontal"), disabled: locked },
      { label: t("editor.menu.centerVertically"), onSelect: () => center("vertical"), disabled: locked },
    ],
    [
      { label: t("editor.properties.duplicate"), onSelect: options.onDuplicate },
      { label: t("editor.properties.bringToFront"), onSelect: () => onReorder("front") },
      { label: t("editor.properties.sendToBack"), onSelect: () => onReorder("back") },
      { label: t(locked ? "editor.menu.unlock" : "editor.menu.lock"), onSelect: () => onChange({ locked: !locked }) },
      { label: t("editor.menu.hide"), onSelect: () => onChange({ hidden: true }) },
    ],
    [{ label: t("editor.menu.properties"), onSelect: options.onShowProperties }],
    [{ label: t("editor.properties.delete"), onSelect: options.onDelete, danger: true }],
  ];
}
