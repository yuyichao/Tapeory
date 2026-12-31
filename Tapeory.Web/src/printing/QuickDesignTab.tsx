import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { EditorPage, type NewTemplateState } from "../editor/EditorPage";
import type { LabelDocument } from "../editor/types";
import { BulkPrint } from "./BulkPrintPage";
import { withNumbers } from "./numbering";
import { PrintModeSwitch } from "./PrintModeSwitch";
import { PrintLabelForm } from "./PrintTemplatePage";
import { emptyDesign, keepDesign, loadDesign, toLabelDesign } from "./quickDesign";
import type { QuickLabel } from "./quickLabel";
import { printerInPath, quickPrintPath } from "./quickPrintPath";

/** How long an empty design waits for the printer to say which tape it holds. */
const TAPE_WAIT_MS = 3000;

/** A label from the editor, printed like a template but not saved as one. */
export function QuickDesignTab({ label, heading }: { label: QuickLabel; heading: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const path = (view?: "single" | "bulk") => quickPrintPath({ mode: "design", view, printer: printerInPath(search) });
  const [document, setDocument] = useState<LabelDocument | null>(loadDesign);
  // Counts the fresh starts, each of which needs a new editor.
  const [started, setStarted] = useState(0);
  const { options, tape, asking } = label;

  // A new design gets the tape in the printer, so it waits a moment for the answer.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), TAPE_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const ready = waited || (!options.loading && !asking);

  useEffect(() => {
    if (document === null && ready) setDocument(emptyDesign(tape));
  }, [document, ready, tape]);

  useEffect(() => {
    if (document) keepDesign(document);
  }, [document]);

  const design = useMemo(() => (document ? toLabelDesign(document) : null), [document]);
  const bulkFields = useMemo(() => (design ? withNumbers(design.fields, design.editorJson) : []), [design]);
  const printed = useMemo(() => design && { source: { design }, widthMm: design.widthMm, heightMm: design.heightMm }, [design]);

  if (!document || !design || !printed) {
    return (
      <section className="print-page page-enter">
        {heading}
        <p>{t("printing.quickPrint.tapeAsking")}</p>
      </section>
    );
  }

  const empty = document.objects.length === 0;
  const view = empty ? null : search.get("view");

  if (view === "single" || view === "bulk") {
    const above = (
      <>
        {heading}
        <Link className="btn quick-print__back" to={path()}>
          <span className="back-arrow" aria-hidden="true">←</span> {t("printing.quickPrint.backToDesign")}
        </Link>
        <PrintModeSwitch
          mode={view}
          links={{ single: path("single"), bulk: path("bulk") }}
          bulkAvailable={design.fields.length > 0}
          bulkUnavailable={t("printing.quickPrint.bulkNeedsField")}
        />
      </>
    );

    if (view === "bulk" && design.fields.length > 0) {
      return (
        <BulkPrint
          fields={bulkFields}
          label={printed}
          options={options}
          memory="quick.design"
          heading={above}
        />
      );
    }

    return (
      <section className="print-page page-enter">
        {above}
        <PrintLabelForm {...printed} fields={design.fields} options={options} />
      </section>
    );
  }

  function startOver() {
    if (!empty && !window.confirm(t("printing.quickPrint.confirmStartOver"))) return;
    keepDesign(null);
    setDocument(null);
    setStarted((count) => count + 1);
  }

  return (
    <section className="print-page page-enter">
      {heading}
      <p className="print-form__hint quick-print__note">{t("printing.quickPrint.designHint")}</p>
      <EditorPage
        key={started}
        unsaved={{
          document,
          onChange: setDocument,
          tapePrinterId: options.selectedPrinter?.id,
          onSaveAsTemplate: (current) => navigate("/templates/new", { state: { document: current } satisfies NewTemplateState }),
          actions: (
            <>
              <button type="button" className="btn editor-print" onClick={startOver}>
                {t("printing.quickPrint.startOver")}
              </button>
              <button
                type="button"
                className="btn btn-primary editor-print"
                disabled={empty}
                onClick={() => navigate(path("single"))}
              >
                {t("editor.print")}
              </button>
            </>
          ),
        }}
      />
    </section>
  );
}
