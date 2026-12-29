import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { CutSettings } from "../api/printJobs";
import type { CutCapabilities } from "../api/printers";
import { NumberInput } from "../components/NumberInput";

/** The cutter's settings one by one, for the cutting option "Custom". */
export function CutSettingsFields({
  value,
  printer,
  onChange,
}: {
  value: CutSettings;
  /** What the printer can do. */
  printer: CutCapabilities;
  onChange: (value: CutSettings) => void;
}) {
  const { t } = useTranslation();

  function change(changes: Partial<CutSettings>) {
    const next = { ...value, ...changes };
    // Only labels that aren't cut apart can be fed out uncut.
    if (next.cutEvery > 0 && next.afterLast === "Feed") next.afterLast = "Cut";
    onChange(next);
  }

  return (
    <fieldset className="cut-settings" aria-label={t("printing.cutMode.Custom")}>
      <label className="properties-field properties-field--inline">
        <input
          type="checkbox"
          checked={value.cutEvery > 0}
          disabled={value.cutMarks}
          onChange={(e) => change({ cutEvery: e.target.checked ? 1 : 0 })}
        />
        {t("printing.cutSettings.cutOff")}
      </label>
      {value.cutEvery > 0 && (
        <label className="properties-field cut-settings__detail">
          {t("printing.cutSettings.cutEvery")}
          <NumberInput
            integer
            min={1}
            max={printer.maxCutEvery}
            value={value.cutEvery}
            onChange={(cutEvery) => change({ cutEvery })}
          />
        </label>
      )}
      {value.cutEvery > 1 && !!printer.stripLeadMm && (
        <span className="print-form__hint cut-settings__detail">
          {t("printing.cutSettings.stripLead", { mm: printer.stripLeadMm })}
        </span>
      )}

      {printer.halfCut && (
        <label className="properties-field properties-field--inline">
          <input
            type="checkbox"
            checked={value.halfCut}
            disabled={value.cutMarks}
            onChange={(e) => change({ halfCut: e.target.checked })}
          />
          {t("printing.cutSettings.halfCut")}
        </label>
      )}

      <label className="properties-field properties-field--inline">
        <input
          type="checkbox"
          checked={value.cutMarks}
          onChange={(e) => change(e.target.checked ? { cutMarks: true, cutEvery: 0, halfCut: false } : { cutMarks: false })}
        />
        {t("printing.cutSettings.cutMarks")}
      </label>

      <label className="properties-field">
        {t("printing.cutSettings.afterLast")}
        <select value={value.afterLast} onChange={(e) => change({ afterLast: e.target.value as CutSettings["afterLast"] })}>
          {printer.afterLast.map((option) => (
            <option key={option} value={option} disabled={option === "Feed" && value.cutEvery > 0}>
              {t(`printing.cutSettings.afterLast${option}`)}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}

/** The settings as this printer can do them, e.g. after choosing another one. */
export function fitCutSettings(cut: CutSettings, printer: CutCapabilities): CutSettings {
  return {
    ...cut,
    cutEvery: Math.min(cut.cutEvery, printer.maxCutEvery),
    halfCut: cut.halfCut && printer.halfCut,
    afterLast: printer.afterLast.includes(cut.afterLast) ? cut.afterLast : "Cut",
  };
}

/** The settings of a printed job in a few words. */
export function describeCutSettings(cut: CutSettings, t: TFunction): string {
  return [
    cut.cutEvery > 0 && t("printing.cutSettings.summaryCutEvery", { count: cut.cutEvery }),
    cut.halfCut && t("printing.cutSettings.halfCut"),
    cut.cutMarks && t("printing.cutSettings.cutMarks"),
    `${t("printing.cutSettings.afterLast")}: ${t(`printing.cutSettings.afterLast${cut.afterLast}`)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
