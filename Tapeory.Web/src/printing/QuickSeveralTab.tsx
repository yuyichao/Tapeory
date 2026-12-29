import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { layOutQuickPrint } from "../api/printJobs";
import type { BulkRow, FieldInfo } from "./bulkPrint";
import { BulkPrint, type BulkLabel } from "./BulkPrintPage";
import { numberingForText } from "./numbering";
import { PrinterSelect, TapeWarning } from "./PrintOptions";
import { TapeSelect, TextStyleFields, useLayoutResult, type QuickLabel } from "./quickLabel";

/** The only field of a laid out text, as the server calls it. */
const FIELD = "text";

/** A bulk print of texts, all on labels of one size that suits the longest. */
export function QuickSeveralTab({ label, text, heading }: { label: QuickLabel; text: string; heading: ReactNode }) {
  const { t } = useTranslation();
  const result = useLayoutResult();
  const { options, style } = label;

  const fields = useMemo<FieldInfo[]>(
    () => [{ name: FIELD, label: t("printing.quickPrint.text"), defaultValue: null, required: true, multiline: true }],
    [t],
  );

  async function layOut(rows: BulkRow[]): Promise<BulkLabel> {
    if (!style) throw new Error(t("printing.quickPrint.tapeAsking"));

    const { design, fontSize } = await layOutQuickPrint(
      style,
      rows.map((row) => row.values[FIELD] ?? ""),
      options.target.printerId,
    );
    return { source: { design }, widthMm: design.widthMm, heightMm: design.heightMm, note: result({ ...design, fontSize }) };
  }

  return (
    <BulkPrint
      fields={fields}
      label={layOut}
      options={options}
      memory="quick.text"
      startNumbering={text.trim() === "" ? undefined : numberingForText(text.trim(), FIELD)}
      startTab="numbers"
      heading={heading}
      setup={
        <div className="card bulk-card quick-print__setup">
          <h3>{t("printing.quickPrint.setup")}</h3>
          <p className="bulk-card__intro">{t("printing.quickPrint.setupHint")}</p>
          <div className="quick-print__setup-fields">
            <PrinterSelect options={options} />
            <TapeSelect label={label} />
          </div>
          <TapeWarning options={options} />
          <TextStyleFields label={label} />
        </div>
      }
    />
  );
}
