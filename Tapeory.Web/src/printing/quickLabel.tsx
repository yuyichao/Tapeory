import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listFonts } from "../api/fonts";
import type { QuickLabelRequest } from "../api/printJobs";
import { usesRolls } from "../api/printers";
import { getMediaPreset, MEDIA_PRESETS, presetForLoadedTape, type MediaGroup, type MediaPreset } from "../editor/brotherMedia";
import { RefreshTapeButton } from "../components/RefreshTapeButton";
import { defaultFontFamily } from "../editor/document";
import { FontFamilySelect } from "../editor/FontFamilySelect";
import { useUnits } from "../settings/AppSettingsContext";
import { usePrintOptions } from "./PrintOptions";

const LOADED = "loaded";

/** A number typed into a field that may stay empty; undefined for "choose it yourself". */
function optionalNumber(text: string): number | undefined {
  const number = Number(text);
  return text.trim() !== "" && Number.isFinite(number) ? number : undefined;
}

/**
 * How a text becomes a label: on the tape that is in the printer, as large as it fits, on a label
 * as long as the text needs. Each of these can be set by hand. Shared by all tabs of the quick
 * print, so going from one to another keeps the choices.
 * @param linkedPrinterId The printer the page was opened for, if any.
 */
export function useQuickLabel(linkedPrinterId: number | null) {
  const units = useUnits();
  const [fontFamily, setFontFamily] = useState<string | null>(null);
  const [bold, setBold] = useState(false);
  const [fontSize, setFontSize] = useState("");
  const [length, setLength] = useState("");
  const [chosenMedia, setChosenMedia] = useState<string | null>(null);

  // Only a tape chosen by hand can be the wrong one, so only that is compared with the printer's.
  const chosen = getMediaPreset(chosenMedia);
  const options = usePrintOptions(chosen?.heightMm ?? null, linkedPrinterId);

  const printer = options.selectedPrinter;
  const rolls = usesRolls(printer?.model);
  const groups: MediaGroup[] = !printer ? ["tze", "hse", "dkContinuous"] : rolls ? ["dkContinuous"] : ["tze", "hse"];
  const loaded = options.loadedTapeMm === null ? undefined : presetForLoadedTape(options.loadedTapeMm, rolls, options.loadedTube);
  const fallback = getMediaPreset(rolls ? "DK-22205" : "tze-12")!;
  // A roll doesn't go into a P-touch: after a change of printer, such a choice no longer counts.
  const byHand = chosen && groups.includes(chosen.group) ? chosen : undefined;
  const outdatedChoice = chosen !== undefined && byHand === undefined;

  useEffect(() => {
    if (outdatedChoice) setChosenMedia(null);
  }, [outdatedChoice]);

  const tape = byHand ?? loaded ?? fallback;
  const asking = !byHand && options.askingForTape;

  useEffect(() => {
    let cancelled = false;
    listFonts()
      .catch(() => null)
      .then((families) => {
        if (!cancelled) setFontFamily((current) => current ?? defaultFontFamily(families));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const lengthMm = optionalNumber(length);
  /** Everything about the label but its text; null until the tape and the font are known. */
  const style: Omit<QuickLabelRequest, "text"> | null =
    fontFamily === null || asking
      ? null
      : {
          heightMm: tape.heightMm,
          media: tape.id,
          widthMm: lengthMm === undefined ? undefined : units.fromDisplay(lengthMm),
          fontSize: optionalNumber(fontSize),
          fontFamily,
          bold,
        };

  return {
    options, style, tape, asking, loaded, byHand, fallback, groups, setChosenMedia,
    fontFamily, setFontFamily, bold, setBold, fontSize, setFontSize, length, setLength,
  };
}

export type QuickLabel = ReturnType<typeof useQuickLabel>;

export function TapeSelect({ label }: { label: QuickLabel }) {
  const { t } = useTranslation();
  const units = useUnits();
  const { asking, loaded, byHand, fallback, groups, setChosenMedia, options } = label;
  const printer = options.selectedPrinter?.name;

  function tapeName(preset: MediaPreset): string {
    return `${units.dimension(preset.heightMm)}${preset.code ? ` · ${preset.code}` : ""}`;
  }

  // Says what came in, as a tape chosen by hand stays chosen.
  const message =
    options.refresh === "asking"
      ? t("editor.loadedTape.asking")
      : options.refresh === "answered"
        ? loaded
          ? t("editor.loadedTape.found", { printer, size: tapeName(loaded) })
          : t("editor.loadedTape.unknown", { printer })
        : null;

  return (
    <div className="tape-field">
      <label className="properties-field">
        {t("printing.quickPrint.tape")}
        <select
          value={byHand?.id ?? (asking || loaded ? LOADED : fallback.id)}
          onChange={(e) => setChosenMedia(e.target.value === LOADED ? null : e.target.value)}
        >
          {(asking || loaded) && (
            <option value={LOADED}>
              {loaded ? t("printing.quickPrint.tapeLoaded", { size: tapeName(loaded) }) : t("printing.quickPrint.tapeAsking")}
            </option>
          )}
          {groups.map((group) => (
            <optgroup key={group} label={t(`editor.mediaGroup.${group}`)}>
              {MEDIA_PRESETS.filter((preset) => preset.group === group).map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {tapeName(preset)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {printer !== undefined && (
        <RefreshTapeButton printer={printer} asking={options.refresh === "asking"} onClick={options.refreshTape} />
      )}
      <span className="print-form__hint tape-field__message" role="status">
        {message}
      </span>
    </div>
  );
}

/** Font, size and length, folded away because they are chosen by themselves. */
export function TextStyleFields({ label }: { label: QuickLabel }) {
  const { t } = useTranslation();
  const units = useUnits();

  return (
    <details className="quick-print__more">
      <summary>{t("printing.quickPrint.more")}</summary>
      <div className="quick-print__more-fields">
        {label.fontFamily !== null && <FontFamilySelect value={label.fontFamily} onChange={label.setFontFamily} />}

        <label className="properties-field properties-field--inline">
          <input type="checkbox" checked={label.bold} onChange={(e) => label.setBold(e.target.checked)} />
          {t("editor.properties.bold")}
        </label>

        <label className="properties-field">
          {t("editor.properties.fontSize")}
          <input
            type="number"
            inputMode="decimal"
            min={1}
            step="any"
            placeholder={t("printing.quickPrint.fontSizeAuto")}
            value={label.fontSize}
            onChange={(e) => label.setFontSize(e.target.value)}
          />
        </label>

        <label className="properties-field">
          {t("printing.quickPrint.length", { unit: units.symbol })}
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            placeholder={t("printing.quickPrint.lengthAuto")}
            value={label.length}
            onChange={(e) => label.setLength(e.target.value)}
          />
        </label>
      </div>
    </details>
  );
}

/** The size of a laid out text, "43.5 × 12 mm · 20 pt". */
export function useLayoutResult() {
  const { t, i18n } = useTranslation();
  const units = useUnits();

  return ({ widthMm, heightMm, fontSize }: { widthMm: number; heightMm: number; fontSize: number }) =>
    t("printing.quickPrint.result", {
      size: units.size(widthMm, heightMm),
      fontSize: fontSize.toLocaleString(i18n.language, { maximumFractionDigits: 1 }),
    });
}
