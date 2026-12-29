import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { getTemplate, type TemplateDetailResponse } from "../api/templates";
import { createPrintJob, previewLabel, type LabelSource } from "../api/printJobs";
import { NumberInput } from "../components/NumberInput";
import { PrinterIcon } from "../components/icons";
import { PrintModeSwitch } from "./PrintModeSwitch";
import type { FieldInfo } from "./bulkPrint";
import { PrintOptionsFields, usePrintOptions, type PrintOptions } from "./PrintOptions";
import { StripFields, StripPreview } from "./StripFields";
import { stripProblem, toLabelStrip, type StripLayout } from "./strip";
import "./printing.css";

/** How long typing must pause before the preview re-renders. */
const PREVIEW_DELAY_MS = 300;

export function PrintTemplatePage() {
  const { t } = useTranslation();
  const params = useParams<{ id: string }>();
  const templateId = Number(params.id);

  const [template, setTemplate] = useState<TemplateDetailResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const options = usePrintOptions(template ? template.currentVersion.heightMm : null);

  useEffect(() => {
    let cancelled = false;

    getTemplate(templateId)
      .then((detail) => {
        if (!cancelled) setTemplate(detail);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : t("printing.printTemplate.loadErrorFallback"));
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId]);

  const source = useMemo(() => ({ templateId }), [templateId]);

  if (loadError) {
    return <p role="alert">{loadError}</p>;
  }

  if (!template) {
    return <p>{t("printing.printTemplate.loading")}</p>;
  }

  const { fields, widthMm, heightMm } = template.currentVersion;

  return (
    <section className="print-page page-enter">
      <h2>{t("printing.printTemplate.title", { name: template.name })}</h2>
      <PrintModeSwitch
        mode="single"
        links={{ single: `/templates/${templateId}/print`, bulk: `/templates/${templateId}/bulk-print` }}
        bulkAvailable={fields.length > 0}
      />
      <PrintLabelForm
        key={template.id}
        source={source}
        fields={fields}
        widthMm={widthMm}
        heightMm={heightMm}
        options={options}
        noFields={t("printing.printTemplate.noFields")}
      />
    </section>
  );
}

interface PrintLabelFormProps {
  source: LabelSource;
  fields: FieldInfo[];
  widthMm: number;
  heightMm: number;
  options: PrintOptions;
  /** What to say about a label without fields. */
  noFields?: ReactNode;
}

/** Fills in one label and prints it. */
export function PrintLabelForm({ source, fields, widthMm, heightMm, options, noFields }: PrintLabelFormProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.name, field.defaultValue ?? ""])),
  );
  const [quantity, setQuantity] = useState(1);
  // Set to print the labels as one strip.
  const [layout, setLayout] = useState<StripLayout | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live preview: re-render on the server whenever the field values change, once typing pauses.
  // The request counter drops responses that arrive after a newer request was started.
  const previewRequest = useRef(0);

  useEffect(() => {
    const request = ++previewRequest.current;
    const timer = setTimeout(async () => {
      setPreviewLoading(true);

      try {
        const blob = await previewLabel(source, fieldValues, "png");
        if (request !== previewRequest.current) return;
        setPreviewError(null);
        setPreviewUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(blob);
        });
      } catch (err) {
        if (request !== previewRequest.current) return;
        setPreviewError(err instanceof Error ? err.message : t("printing.printTemplate.previewErrorFallback"));
      } finally {
        if (request === previewRequest.current) setPreviewLoading(false);
      }
    }, PREVIEW_DELAY_MS);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, fieldValues]);

  const problem = layout ? stripProblem(layout, widthMm, quantity) : null;
  const strip = layout && !problem ? toLabelStrip(layout, Array.from({ length: quantity }, () => fieldValues)) : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);

    try {
      const job = await createPrintJob({
        source,
        ...options.target,
        items: [strip ? { fieldValues: {}, quantity: 1, strip } : { fieldValues, quantity }],
      });
      navigate(`/print-jobs/${job.id}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t("printing.printTemplate.submitErrorFallback"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="print-form" onSubmit={handleSubmit}>
      <div className="card print-form__fields">
        {fields.length === 0 && noFields && <p>{noFields}</p>}

        {fields.map((field) => (
          <label key={field.name} className="properties-field">
            {field.label ?? field.name}
            {field.required ? " *" : ""}
            <input
              value={fieldValues[field.name] ?? ""}
              onChange={(e) => setFieldValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
            />
          </label>
        ))}

        <label className="properties-field">
          {t("printing.printTemplate.quantity")}
          <NumberInput integer min={1} value={quantity} onChange={setQuantity} />
        </label>

        <StripFields value={layout} onChange={setLayout} labelWidthMm={widthMm} count={quantity} />

        <PrintOptionsFields options={options} labelHeightMm={heightMm} />

        <div className="print-form__actions">
          <button type="submit" className="btn btn-primary btn-print" disabled={submitting || problem !== null}>
            <PrinterIcon />
            {submitting ? t("printing.printTemplate.submitting") : t("printing.printTemplate.submit")}
          </button>
        </div>

        {previewError && <p role="alert">{previewError}</p>}
        {submitError && <p role="alert">{submitError}</p>}
      </div>

      {strip && <StripPreview source={source} strip={strip} />}
      <div className="print-preview" aria-busy={previewLoading} hidden={strip !== null}>
        {previewUrl ? (
          <img src={previewUrl} alt={t("printing.printTemplate.previewImageAlt")} />
        ) : (
          !previewError && <p>{t("printing.printTemplate.rendering")}</p>
        )}
        {previewUrl && previewLoading && (
          <span className="print-preview__status">{t("printing.printTemplate.rendering")}</span>
        )}
      </div>
    </form>
  );
}
