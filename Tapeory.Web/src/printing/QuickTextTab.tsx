import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { layOutQuickPrint, previewQuickPrint, quickPrint, type QuickLabelRequest, type QuickPreviewResponse } from "../api/printJobs";
import { NumberInput } from "../components/NumberInput";
import { PrinterIcon } from "../components/icons";
import { PrintOptionsFields } from "./PrintOptions";
import { designFromLayout, keepDesign, loadDesign } from "./quickDesign";
import { printerInPath, quickPrintPath } from "./quickPrintPath";
import { TapeSelect, TextStyleFields, useLayoutResult, type QuickLabel } from "./quickLabel";

/** How long typing must pause before the preview re-renders. */
const PREVIEW_DELAY_MS = 300;

interface QuickTextTabProps {
  label: QuickLabel;
  text: string;
  onTextChange: (text: string) => void;
  heading: ReactNode;
}

/** The simplest quick print: a text, and everything else is chosen for it. */
export function QuickTextTab({ label: quickLabel, text, onTextChange, heading }: QuickTextTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const result = useLayoutResult();
  const { options, style } = quickLabel;
  const [quantity, setQuantity] = useState(1);

  const [preview, setPreview] = useState<QuickPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const label: QuickLabelRequest | null = text.trim() === "" || style === null ? null : { text, ...style };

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

  async function openInEditor() {
    if (!label || !style) return;
    if (loadDesign()?.objects.length && !window.confirm(t("printing.quickPrint.confirmReplace"))) return;

    try {
      const { design } = await layOutQuickPrint(style, [text], options.target.printerId);
      keepDesign(designFromLayout(design, text.trim()));
      navigate(quickPrintPath({ mode: "design", printer: printerInPath(search) }));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t("printing.quickPrint.previewError"));
    }
  }

  const shown = text.trim() === "" ? null : preview;

  return (
    <section className="print-page page-enter">
      {heading}

      <form className="print-form" onSubmit={handleSubmit}>
        <div className="card print-form__fields">
          <label className="properties-field">
            {t("printing.quickPrint.text")}
            <textarea
              className="quick-print__text"
              autoFocus
              maxLength={2000}
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              aria-describedby="quick-print-hint"
            />
          </label>
          <span id="quick-print-hint" className="print-form__hint">
            {t("printing.quickPrint.hint")}
          </span>

          <PrintOptionsFields options={options} />

          <TapeSelect label={quickLabel} />
          <TextStyleFields label={quickLabel} />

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
              <figcaption>{result(shown)}</figcaption>
              {shown.missingCharacters && (
                <p className="print-form__warning" role="alert">
                  {t("printing.quickPrint.missing", { characters: shown.missingCharacters })}
                </p>
              )}
              <button type="button" className="btn btn-sm" disabled={!label} onClick={() => void openInEditor()}>
                {t("printing.quickPrint.openInEditor")}
              </button>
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
