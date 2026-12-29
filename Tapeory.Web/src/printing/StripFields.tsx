import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { previewLabel, type LabelSource, type LabelStrip } from "../api/printJobs";
import { NumberInput } from "../components/NumberInput";
import { useUnits } from "../settings/AppSettingsContext";
import { MAX_STRIP_LABELS, MAX_STRIP_MM, stripLengthMm, stripProblem, type StripLayout } from "./strip";

/** How long typing must pause before the strip is rendered again. */
const PREVIEW_DELAY_MS = 300;

interface StripFieldsProps {
  /** Null: the labels are printed one by one. */
  value: StripLayout | null;
  onChange: (layout: StripLayout | null) => void;
  labelWidthMm: number;
  count: number;
}

/** The choice between separate labels and one strip with a fixed distance between them. */
export function StripFields({ value, onChange, labelWidthMm, count }: StripFieldsProps) {
  const { t } = useTranslation();
  const units = useUnits();
  const problem = value && stripProblem(value, labelWidthMm, count);

  return (
    <fieldset className="strip-fields">
      <legend>{t("printing.strip.label")}</legend>
      <label className="strip-fields__switch">
        <input
          type="checkbox"
          checked={value !== null}
          onChange={(event) => onChange(event.target.checked ? { pitchMm: labelWidthMm, startMm: 0, endMm: 0 } : null)}
        />
        {t("printing.strip.switch")}
      </label>
      <span className="print-form__hint">{t("printing.strip.hint")}</span>

      {value && (
        <>
          <div className="strip-fields__lengths">
            {(["pitchMm", "startMm", "endMm"] as const).map((key) => (
              <label key={key} className="properties-field">
                {t(`printing.strip.${key}`, { unit: units.symbol })}
                <NumberInput
                  min={0}
                  step="any"
                  value={units.toDisplay(value[key])}
                  onChange={(display) => onChange({ ...value, [key]: units.fromDisplay(display) })}
                />
              </label>
            ))}
          </div>
          {problem ? (
            <p className="print-form__warning" role="alert">
              {t(`printing.strip.${problem}`, {
                length: units.exact(stripLengthMm(value, labelWidthMm, count)),
                max: problem === "tooMany" ? MAX_STRIP_LABELS : units.exact(MAX_STRIP_MM),
              })}
            </p>
          ) : (
            <span className="print-form__hint">
              {t("printing.strip.length", { length: units.exact(stripLengthMm(value, labelWidthMm, count)) })}
              {value.pitchMm < labelWidthMm - 0.001 && count > 1 && ` ${t("printing.strip.overlap", { width: units.exact(labelWidthMm) })}`}
            </span>
          )}
        </>
      )}
    </fieldset>
  );
}

/** The whole strip as it will be printed; it scrolls sideways when it is longer than the page. */
export function StripPreview({ source, strip }: { source: LabelSource; strip: LabelStrip }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = JSON.stringify([source, strip]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      const [label, labels] = JSON.parse(request) as [LabelSource, LabelStrip];
      previewLabel(label, {}, "png", labels)
        .then((blob) => {
          if (cancelled) return;
          setError(null);
          setUrl(URL.createObjectURL(blob));
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : t("printing.printTemplate.previewErrorFallback"));
        });
    }, PREVIEW_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  if (error) return <p role="alert">{error}</p>;

  return (
    <div className="print-preview print-preview--strip" tabIndex={0} role="group" aria-label={t("printing.strip.previewAlt")}>
      {url ? <img src={url} alt={t("printing.strip.previewAlt")} /> : <p>{t("printing.printTemplate.rendering")}</p>}
    </div>
  );
}
