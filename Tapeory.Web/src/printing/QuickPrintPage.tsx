import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { listFonts } from "../api/fonts";
import { previewQuickPrint, quickPrint, type QuickLabelRequest, type QuickPreviewResponse } from "../api/printJobs";
import { usesRolls } from "../api/printers";
import { NumberInput } from "../components/NumberInput";
import { PrinterIcon } from "../components/icons";
import { getMediaPreset, MEDIA_PRESETS, presetForLoadedTape, type MediaGroup, type MediaPreset } from "../editor/brotherMedia";
import { defaultFontFamily } from "../editor/document";
import { FontFamilySelect } from "../editor/FontFamilySelect";
import { useUnits } from "../settings/AppSettingsContext";
import { PrintOptionsFields, usePrintOptions } from "./PrintOptions";
import "./printing.css";

/** How long typing must pause before the preview re-renders. */
const PREVIEW_DELAY_MS = 300;

const LOADED = "loaded";

/** A number typed into a field that may stay empty; undefined for "choose it yourself". */
function optionalNumber(text: string): number | undefined {
  const number = Number(text);
  return text.trim() !== "" && Number.isFinite(number) ? number : undefined;
}

/**
 * Prints a text without a template: on the tape that is in the printer, as large as it fits, on
 * a label as long as the text needs. Each of these can be set by hand.
 */
export function QuickPrintPage() {
  const { t, i18n } = useTranslation();
  const units = useUnits();
  const navigate = useNavigate();

  const [text, setText] = useState("");
  const [fontFamily, setFontFamily] = useState<string | null>(null);
  const [bold, setBold] = useState(false);
  const [fontSize, setFontSize] = useState("");
  const [length, setLength] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [chosenMedia, setChosenMedia] = useState<string | null>(null);

  const [preview, setPreview] = useState<QuickPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Only a tape chosen by hand can be the wrong one, so only that is compared with the printer's.
  const chosen = getMediaPreset(chosenMedia);
  const options = usePrintOptions(chosen?.heightMm ?? null);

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
  const label: QuickLabelRequest | null =
    text.trim() === "" || fontFamily === null || asking
      ? null
      : {
          text,
          heightMm: tape.heightMm,
          media: tape.id,
          widthMm: lengthMm === undefined ? undefined : units.fromDisplay(lengthMm),
          fontSize: optionalNumber(fontSize),
          fontFamily,
          bold,
        };

  // Live preview, as on a template's print page: rendered on the server once typing pauses, and
  // answers that arrive after a newer request was started are dropped.
  const request = JSON.stringify([label, options.target.printerId]);
  const latest = useRef(request);

  useEffect(() => {
    latest.current = request;
    const [wanted, printerId] = JSON.parse(request) as [QuickLabelRequest | null, number | null];

    if (!wanted) {
      setPreviewLoading(false);
      setPreviewError(null);
      return;
    }

    setPreviewLoading(true);
    const timer = setTimeout(() => {
      previewQuickPrint(wanted, printerId)
        .then(
          (result) => {
            if (latest.current !== request) return;
            setPreview(result);
            setPreviewError(null);
          },
          (err: unknown) => {
            if (latest.current !== request) return;
            setPreview(null);
            setPreviewError(err instanceof Error ? err.message : t("printing.quickPrint.previewError"));
          },
        )
        .finally(() => {
          if (latest.current === request) setPreviewLoading(false);
        });
    }, PREVIEW_DELAY_MS);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!label) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const job = await quickPrint({ label, quantity, ...options.target });
      navigate(`/print-jobs/${job.id}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t("printing.quickPrint.printError"));
    } finally {
      setSubmitting(false);
    }
  }

  function tapeName(preset: MediaPreset): string {
    return `${units.dimension(preset.heightMm)}${preset.code ? ` · ${preset.code}` : ""}`;
  }

  const shown = text.trim() === "" ? null : preview;

  return (
    <section className="print-page page-enter">
      <h2>{t("printing.quickPrint.title")}</h2>

      <form className="print-form" onSubmit={handleSubmit}>
        <div className="card print-form__fields">
          <label className="properties-field">
            {t("printing.quickPrint.text")}
            <textarea
              className="quick-print__text"
              autoFocus
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-describedby="quick-print-hint"
            />
          </label>
          <span id="quick-print-hint" className="print-form__hint">
            {t("printing.quickPrint.hint")}
          </span>

          <PrintOptionsFields options={options} />

          <label className="properties-field">
            {t("printing.quickPrint.tape")}
            <select
              value={byHand?.id ?? (asking || loaded ? LOADED : fallback.id)}
              onChange={(e) => setChosenMedia(e.target.value === LOADED ? null : e.target.value)}
            >
              {(asking || loaded) && (
                <option value={LOADED}>
                  {loaded
                    ? t("printing.quickPrint.tapeLoaded", { size: tapeName(loaded) })
                    : t("printing.quickPrint.tapeAsking")}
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

          <details className="quick-print__more">
            <summary>{t("printing.quickPrint.more")}</summary>
            <div className="quick-print__more-fields">
              {fontFamily !== null && <FontFamilySelect value={fontFamily} onChange={setFontFamily} />}

              <label className="properties-field properties-field--inline">
                <input type="checkbox" checked={bold} onChange={(e) => setBold(e.target.checked)} />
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
                  value={fontSize}
                  onChange={(e) => setFontSize(e.target.value)}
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
                  value={length}
                  onChange={(e) => setLength(e.target.value)}
                />
              </label>
            </div>
          </details>

          <label className="properties-field">
            {t("printing.printTemplate.quantity")}
            <NumberInput integer min={1} value={quantity} onChange={setQuantity} />
          </label>

          <div className="print-form__actions">
            <button type="submit" className="btn btn-primary btn-print" disabled={submitting || !label}>
              <PrinterIcon />
              {submitting ? t("printing.printTemplate.submitting") : t("printing.quickPrint.print")}
            </button>
          </div>

          {previewError && <p role="alert">{previewError}</p>}
          {submitError && <p role="alert">{submitError}</p>}
        </div>

        <div className="print-preview" aria-busy={previewLoading}>
          {shown ? (
            <figure className="quick-print__label">
              <img src={`data:image/png;base64,${shown.image}`} alt={t("printing.printTemplate.previewImageAlt")} />
              <figcaption>
                {t("printing.quickPrint.result", {
                  size: units.size(shown.widthMm, shown.heightMm),
                  fontSize: shown.fontSize.toLocaleString(i18n.language, { maximumFractionDigits: 1 }),
                })}
              </figcaption>
              {shown.missingCharacters && (
                <p className="print-form__warning" role="alert">
                  {t("printing.quickPrint.missing", { characters: shown.missingCharacters })}
                </p>
              )}
            </figure>
          ) : (
            !previewError && <p>{previewLoading ? t("printing.printTemplate.rendering") : t("printing.quickPrint.enterText")}</p>
          )}
          {shown && previewLoading && (
            <span className="print-preview__status">{t("printing.printTemplate.rendering")}</span>
          )}
        </div>
      </form>
    </section>
  );
}
