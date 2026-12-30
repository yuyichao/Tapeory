import { Fragment, useMemo, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { NumberInput } from "../components/NumberInput";
import { TrashIcon } from "../components/icons";
import { ExpressionError } from "../expression";
import { fieldNeedsColumn, type BulkRow, type FieldInfo } from "./bulkPrint";
import { newVariable, numberLabels, NumberingError, type Numbering, type NumberingVariable } from "./numbering";

/** How many of the first labels the sample shows; the last one always follows, after a row that says
 * how many are left out. */
const SAMPLE_LABELS = 4;

const EXAMPLES = ["{{n}}", "{{n:02}}", "{{n:A}}", "{{n+100}}", "{{(n-1)//24+1}}", "{{(n-1)%24+1}}"] as const;

interface NumberingFormProps {
  fields: FieldInfo[];
  value: Numbering;
  onChange: (numbering: Numbering) => void;
  onSubmit: (labels: BulkRow[]) => void;
}

/** Labels numbered by Tapeory itself: variables that count, and a text with them for each field. */
export function NumberingForm({ fields, value, onChange, onSubmit }: NumberingFormProps) {
  const { t } = useTranslation();

  const result = useMemo(() => {
    try {
      return { labels: numberLabels(value, fields), error: null };
    } catch (error) {
      if (error instanceof NumberingError || error instanceof ExpressionError) return { labels: null, error };
      throw error;
    }
  }, [value, fields]);

  const missing = fields.filter((field) => fieldNeedsColumn(field) && !value.patterns[field.name]?.trim());
  const labels = result.labels ?? [];
  const sample = labels.length <= SAMPLE_LABELS + 1 ? labels : [...labels.slice(0, SAMPLE_LABELS), labels[labels.length - 1]];

  const omitted = labels.length - sample.length;

  function setVariable(index: number, patch: Partial<NumberingVariable>) {
    onChange({ ...value, variables: value.variables.map((variable, i) => (i === index ? { ...variable, ...patch } : variable)) });
  }

  const patternProps = (field: FieldInfo) => ({
    value: value.patterns[field.name] ?? "",
    placeholder: field.defaultValue ?? "",
    autoCapitalize: "none",
    autoComplete: "off",
    spellCheck: false,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange({ ...value, patterns: { ...value.patterns, [field.name]: event.target.value } }),
  });

  return (
    <form
      className="numbering"
      onSubmit={(event) => {
        event.preventDefault();
        if (result.labels && missing.length === 0) onSubmit(result.labels);
      }}
    >
      <fieldset className="bulk-question">
        <legend>{t("printing.bulk.numbering.variables")}</legend>
        {value.variables.map((variable, index) => (
          <div key={index} className="numbering__variable" role="group" aria-label={t("printing.bulk.numbering.variable", { name: variable.name })}>
            <label className="properties-field">
              {t("printing.bulk.numbering.name")}
              <input
                value={variable.name}
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setVariable(index, { name: event.target.value.trim() })}
              />
            </label>
            <label className="properties-field">
              {t("printing.bulk.numbering.kind")}
              <select value={variable.kind} onChange={(event) => setVariable(index, { kind: event.target.value as NumberingVariable["kind"] })}>
                <option value="number">{t("printing.bulk.numbering.kindNumber")}</option>
                <option value="list">{t("printing.bulk.numbering.kindList")}</option>
              </select>
            </label>
            {variable.kind === "number" ? (
              (["from", "to", "step"] as const).map((key) => (
                <label key={key} className="properties-field">
                  {t(`printing.bulk.numbering.${key}`)}
                  <NumberInput step="any" value={variable[key]} onChange={(number) => setVariable(index, { [key]: number })} />
                </label>
              ))
            ) : (
              <label className="properties-field numbering__values">
                {t("printing.bulk.numbering.values")}
                <textarea rows={2} value={variable.values} onChange={(event) => setVariable(index, { values: event.target.value })} />
              </label>
            )}
            {value.variables.length > 1 && (
              <button
                type="button"
                className="icon-link icon-link--danger"
                aria-label={t("printing.bulk.numbering.remove", { name: variable.name })}
                title={t("printing.bulk.numbering.remove", { name: variable.name })}
                onClick={() => onChange({ ...value, variables: value.variables.filter((_, i) => i !== index) })}
              >
                <TrashIcon />
              </button>
            )}
          </div>
        ))}

        <div className="numbering__more">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              onChange({ ...value, variables: [...value.variables, newVariable(value.variables.map((variable) => variable.name))] })
            }
          >
            {t("printing.bulk.numbering.add")}
          </button>
          {value.variables.length > 1 && (
            <label className="properties-field">
              {t("printing.bulk.numbering.combine")}
              <select value={value.combine} onChange={(event) => onChange({ ...value, combine: event.target.value as Numbering["combine"] })}>
                <option value="nested">{t("printing.bulk.numbering.nested")}</option>
                <option value="parallel">{t("printing.bulk.numbering.parallel")}</option>
              </select>
            </label>
          )}
        </div>
      </fieldset>

      <fieldset className="bulk-question">
        <legend>{t("printing.bulk.numbering.fields")}</legend>
        <p className="print-form__hint">{t("printing.bulk.numbering.fieldsHint", { example: "Port {{n:02}}" })}</p>
        <div className="bulk-mapping">
          {fields.map((field) => (
            <label key={field.name} className="properties-field">
              <span>
                {field.label ?? field.name}
                {fieldNeedsColumn(field) ? " *" : ""}
              </span>
              {field.multiline ? <textarea rows={3} {...patternProps(field)} /> : <input {...patternProps(field)} />}
            </label>
          ))}
        </div>
        <details className="numbering__help">
          <summary>{t("printing.bulk.numbering.help")}</summary>
          <dl>
            {EXAMPLES.map((example, index) => (
              <div key={example}>
                <dt>
                  <code>{example}</code>
                </dt>
                <dd>{t(`printing.bulk.numbering.examples.${index}`)}</dd>
              </div>
            ))}
          </dl>
        </details>
      </fieldset>

      {result.error ? (
        <p className="print-form__warning" role="alert">
          {t(
            result.error instanceof ExpressionError ? `expressions.${result.error.code}` : `printing.bulk.numbering.errors.${result.error.code}`,
            result.error.params,
          )}
        </p>
      ) : missing.length > 0 ? (
        <p className="print-form__hint">
          {t("printing.bulk.numbering.missing", { fields: missing.map((field) => field.label ?? field.name).join(", ") })}
        </p>
      ) : (
        <div className="table-scroll bulk-sample">
          <table>
            <caption role="status">{t("printing.bulk.numbering.count", { count: labels.length })}</caption>
            <thead>
              <tr>
                <th>{t("printing.bulk.check.label")}</th>
                {fields.map((field) => (
                  <th key={field.name}>{field.label ?? field.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sample.map((label, index) => (
                <Fragment key={label.fileRow}>
                  {omitted > 0 && index === SAMPLE_LABELS && (
                    <tr className="bulk-sample__omitted">
                      <td colSpan={fields.length + 1}>{t("printing.bulk.numbering.omitted", { count: omitted })}</td>
                    </tr>
                  )}
                  <tr>
                    <td>{label.fileRow}</td>
                    {fields.map((field) => (
                      <td key={field.name}>{label.values[field.name] ?? field.defaultValue ?? ""}</td>
                    ))}
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="print-form__actions">
        <button type="submit" className="btn btn-primary" disabled={!result.labels || missing.length > 0}>
          {t("printing.bulk.match.continue")}
        </button>
      </div>
    </form>
  );
}
