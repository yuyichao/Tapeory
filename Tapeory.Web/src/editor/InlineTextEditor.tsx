import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { cssFontFamily, textAsPrinted } from "../api/fonts";
import { PT_TO_MM } from "./constants";
import { createCanvasMeasure, fitText, LINE_HEIGHT } from "./fitText";
import type { DynamicFieldObject, LabelObjectPatch, TextObject } from "./types";

interface InlineTextEditorProps {
  object: TextObject | DynamicFieldObject;
  /** Screen pixels for a millimetre of the label. */
  scale: number;
  onChange: (changes: LabelObjectPatch) => void;
  /** After the change, or without one when it was given up. */
  onClose: () => void;
}

/**
 * A text box right over a text on the label, in the same font and size. A field has its default
 * value edited; its name stays in the properties, as data and other objects may refer to it.
 * Clicking anywhere else finishes, as one step for undo; Escape gives the change up.
 */
export function InlineTextEditor({ object, scale, onChange, onClose }: InlineTextEditorProps) {
  const { t } = useTranslation();
  const isField = object.type === "dynamicField";
  const original = isField ? object.defaultValue : object.text;
  const [text, setText] = useState(original);
  const input = useRef<HTMLTextAreaElement>(null);
  const closed = useRef(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();

    // The drawing area keeps the focus from moving when it is clicked, so that wouldn't end it.
    const finishOutside = (event: PointerEvent) => {
      if (event.target !== input.current) input.current?.blur();
    };
    window.addEventListener("pointerdown", finishOutside, true);
    return () => window.removeEventListener("pointerdown", finishOutside, true);
  }, []);

  function close(save: boolean) {
    // Taking the box away takes the focus away, too.
    if (closed.current) return;
    closed.current = true;
    if (save && text !== original) onChange(isField ? { defaultValue: text } : { text });
    onClose();
  }

  function handleKeyDown(event: KeyboardEvent) {
    // While an input method composes a character, these keys belong to it.
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
    } else if (event.key === "Enter" && (isField || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      close(true);
    }
  }

  const bold = object.fontWeight === "bold";
  const fit = object.fit ?? "none";
  // As on the label, the text gets smaller while it grows out of its box.
  const { fontSize, lines } = fitText(
    textAsPrinted(text, object.fontFamily, bold),
    object.width,
    object.height,
    object.fontSize * PT_TO_MM,
    fit,
    createCanvasMeasure(object.fontFamily, bold),
  );
  const free = Math.max(0, object.height - lines.length * fontSize * LINE_HEIGHT);
  const above = object.verticalAlign === "middle" ? free / 2 : object.verticalAlign === "bottom" ? free : 0;

  const style: CSSProperties = {
    left: object.x * scale,
    top: object.y * scale,
    width: object.width * scale,
    height: Math.max(object.height, lines.length * fontSize * LINE_HEIGHT) * scale,
    paddingTop: above * scale,
    transform: object.rotation ? `rotate(${object.rotation}deg)` : undefined,
    fontFamily: cssFontFamily(object.fontFamily, bold),
    fontSize: fontSize * scale,
    fontWeight: bold ? "bold" : "normal",
    lineHeight: LINE_HEIGHT,
    textAlign: object.align,
    color: object.fill,
    whiteSpace: fit === "wrap" ? "pre-wrap" : "pre",
  };

  return (
    <>
      {isField && (
        <span className="inline-text-editor__caption" style={{ left: object.x * scale, top: object.y * scale }}>
          {t("editor.inlineText.default", { field: object.label || object.fieldName })}
        </span>
      )}
      <textarea
        ref={input}
        className="inline-text-editor"
        style={style}
        value={text}
        rows={1}
        spellCheck={false}
        aria-label={isField ? t("editor.inlineText.default", { field: object.label || object.fieldName }) : t("editor.properties.text")}
        onChange={(event) => setText(isField ? event.target.value.replace(/\s*\n\s*/g, " ") : event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => close(true)}
      />
    </>
  );
}
