import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { cssFontFamily, textAsPrinted } from "../api/fonts";
import { PT_TO_MM } from "./constants";
import { fieldText, textError, withFieldText } from "./fieldText";
import { createCanvasMeasure, fitText, LINE_HEIGHT } from "./fitText";
import { useBarcodeEncoding } from "./BarcodeShape";
import { followText, resizeBox, textSize, type TextLikeObject } from "./textBox";
import type { BarcodeObject, DynamicFieldObject, LabelObjectPatch, TextObject } from "./types";

interface InlineTextEditorProps {
  object: TextObject | DynamicFieldObject;
  /** Screen pixels for a millimetre of the label. */
  scale: number;
  /** A field's box grows with its text up to this. */
  labelWidthMm?: number;
  onChange: (changes: LabelObjectPatch) => void;
  /** After the change, or without one when it was given up. */
  onClose: () => void;
}

/** What every box over the label does: it starts with everything selected, a click anywhere else or
 * Enter keeps the change, as one step for undo, and Escape gives it up. */
function useInlineEdit<T extends HTMLInputElement | HTMLTextAreaElement>(
  original: string,
  save: (text: string) => void,
  onClose: () => void,
  /** Enter alone finishes, instead of starting a new line. */
  oneLine: boolean,
) {
  const [text, setText] = useState(original);
  const input = useRef<T>(null);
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

  function close(keep: boolean) {
    // Taking the box away takes the focus away, too.
    if (closed.current) return;
    closed.current = true;
    if (keep && text !== original) save(text);
    onClose();
  }

  function handleKeyDown(event: KeyboardEvent) {
    // While an input method composes a character, these keys belong to it.
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
    } else if (event.key === "Enter" && (oneLine || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      close(true);
    }
  }

  return { text, setText, input, handleKeyDown, handleBlur: () => close(true) };
}

/**
 * A text box right over a text on the label, in the same font and size. A field shows its text with
 * the names of its fields, and that is what is edited; their defaults are in the properties.
 */
export function InlineTextEditor({ object, scale, labelWidthMm, onChange, onClose }: InlineTextEditorProps) {
  const { t } = useTranslation();
  const isField = object.type === "dynamicField";
  const changes = (changed: string) => (isField ? withFieldText(object, changed) : { text: changed });
  const { text, setText, input, handleKeyDown, handleBlur } = useInlineEdit<HTMLTextAreaElement>(
    isField ? fieldText(object) : object.text,
    (changed) => {
      // A field without any text would be nowhere to be seen.
      if (!isField || changed.trim() !== "") onChange(changes(changed));
    },
    onClose,
    false,
  );

  const bold = object.fontWeight === "bold";
  const fit = object.fit ?? "none";
  // The box as it will be, and as large as a text that runs past it.
  const followed = followText(object, { ...object, ...changes(text) }, labelWidthMm) as TextLikeObject;
  const needed = fit === "none" ? textSize(followed) : followed;
  const box = resizeBox(followed, {
    width: Math.max(followed.width, needed.width),
    height: Math.max(followed.height, needed.height),
  });
  // As on the label, the text gets smaller while it grows out of its box.
  const { fontSize, lines } = fitText(
    textAsPrinted(text, object.fontFamily, bold),
    box.width,
    box.height,
    object.fontSize * PT_TO_MM,
    fit,
    createCanvasMeasure(object.fontFamily, bold),
  );
  const textHeight = lines.length * fontSize * LINE_HEIGHT;
  const free = Math.max(0, box.height - textHeight);
  const above = object.verticalAlign === "middle" ? free / 2 : object.verticalAlign === "bottom" ? free : 0;

  const error = isField ? textError({ ...object, ...changes(text) } as DynamicFieldObject) : null;

  const style: CSSProperties = {
    left: box.x * scale,
    top: box.y * scale,
    // With room for the cursor at the end.
    width: box.width * scale + (object.align === "left" ? 2 : 0),
    height: Math.max(box.height, textHeight) * scale,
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
        <span className={`inline-text-editor__caption${error ? " inline-text-editor__caption--error" : ""}`} style={{ left: box.x * scale, top: box.y * scale }}>
          {error ? t(`expressions.${error.code}`, error.params) : t("editor.inlineText.fields", { example: "{{…}}" })}
        </span>
      )}
      <textarea
        ref={input}
        className="inline-text-editor"
        style={style}
        value={text}
        rows={1}
        spellCheck={false}
        aria-label={t("editor.properties.text")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
      />
    </>
  );
}

/** The narrowest useful box for a code's value, in pixels: a small square code holds a long address. */
export const MIN_CODE_INPUT_PX = 180;

/** The value of a code, in a box over it. A code that is filled from a field has its default edited. */
export function InlineBarcodeEditor({
  object,
  scale,
  onChange,
  onClose,
}: Omit<InlineTextEditorProps, "object"> & { object: BarcodeObject }) {
  const { t } = useTranslation();
  const { text, setText, input, handleKeyDown, handleBlur } = useInlineEdit<HTMLInputElement>(
    object.data,
    (data) => onChange({ data }),
    onClose,
    true,
  );
  const error = useBarcodeEncoding(object.symbology, text)?.error;
  const width = Math.max(object.width * scale, MIN_CODE_INPUT_PX);

  return (
    <div
      className="inline-barcode-editor"
      style={{
        left: object.x * scale,
        top: object.y * scale,
        height: object.height * scale,
        transform: object.rotation ? `rotate(${object.rotation}deg)` : undefined,
      }}
    >
      {object.fieldName && (
        <span className="inline-text-editor__caption">{t("editor.inlineText.default", { field: object.fieldName })}</span>
      )}
      <input
        ref={input}
        type="text"
        style={{ width }}
        value={text}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        aria-label={object.fieldName ? t("editor.inlineText.default", { field: object.fieldName }) : t("editor.properties.barcodeValue")}
        aria-invalid={error ? true : undefined}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
      />
      {error && (
        <span className="inline-barcode-editor__error" role="alert" style={{ maxWidth: width }}>
          {error}
        </span>
      )}
    </div>
  );
}
