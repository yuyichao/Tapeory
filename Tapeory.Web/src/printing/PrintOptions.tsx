import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CUT_MODE_SETTINGS, CUT_MODES, type CutMode, type CutSettings } from "../api/printJobs";
import {
  getPrinterStatus,
  listPrinters,
  tapeForLabelHeight,
  usesRolls,
  type PrinterResponse,
  type PrintQuality,
  type TubeType,
} from "../api/printers";
import { CutSettingsFields, fitCutSettings } from "./CutSettingsFields";

const MANUAL_PRINTER_OPTION = "manual";

/** The printer part of a print job request. */
export interface PrintTarget {
  printerId: number | null;
  printerName: string | null;
  quality?: string;
  cutMode?: CutMode | "Custom";
  /** With the cut mode "Custom". */
  cut?: CutSettings;
}

/**
 * Where and how to print: the printer (or none, for a label to print by hand), the quality and
 * the cutting option, with a warning when the printer holds a different tape than the label
 * needs. Shared by the single print and the bulk print.
 * @param linkedPrinterId The printer to start with, where the page's address names one. Otherwise
 * it's the default printer.
 */
export function usePrintOptions(labelHeightMm: number | null, linkedPrinterId: number | null = null) {
  const [printers, setPrinters] = useState<PrinterResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [printerSelection, setPrinterSelection] = useState<string>(MANUAL_PRINTER_OPTION);
  const [linkBroken, setLinkBroken] = useState(false);
  const [manualPrinterName, setManualPrinterName] = useState("");
  const [quality, setQuality] = useState<PrintQuality>("Standard");
  const [cutMode, setCutMode] = useState<CutMode | "Custom">("AutoCut");
  // The settings behind "Custom"; it starts from the option chosen before.
  const [cut, setCut] = useState<CutSettings>(CUT_MODE_SETTINGS.AutoCut);

  useEffect(() => {
    let cancelled = false;

    listPrinters()
      .then((results) => {
        if (cancelled) return;
        setPrinters(results);
        // Another computer's USB printer can't be printed to from here.
        const usable = results.filter((p) => p.onThisComputer !== false);
        const linked = usable.find((p) => p.id === linkedPrinterId);
        const first = linked ?? usable.find((p) => p.isDefault);
        if (first) {
          setPrinterSelection(String(first.id));
        }
        setLinkBroken(linkedPrinterId !== null && !linked);
      })
      .catch(() => {
        // Printer list is a convenience here; the manual name field still works if this fails.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // Only what the page is opened with counts; after that, the printer is chosen on the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function choosePrinter(selection: string) {
    setLinkBroken(false);
    setPrinterSelection(selection);
  }

  // The resolutions the selected printer's model supports; a choice the newly selected printer
  // can't do falls back to Standard.
  const selectedPrinter = printers.find((printer) => String(printer.id) === printerSelection);

  // Ask the selected printer which tape is loaded, to warn before a label goes onto the wrong one.
  const [loadedTape, setLoadedTape] = useState<{ printerId: number; mm: number | null; tube?: TubeType | null } | null>(null);
  // Asked again on coming back to the page, as the tape may have been changed meanwhile.
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const askAgain = () => setAsked((count) => count + 1);
    window.addEventListener("focus", askAgain);
    return () => window.removeEventListener("focus", askAgain);
  }, []);

  // Asked again by hand: then the answer is worth a message, also if nothing changed.
  const [refresh, setRefresh] = useState<"asking" | "answered" | null>(null);

  function refreshTape() {
    setRefresh("asking");
    setAsked((count) => count + 1);
  }

  const selectedPrinterId = selectedPrinter?.id;
  useEffect(() => setRefresh(null), [selectedPrinterId]);

  useEffect(() => {
    if (!selectedPrinter) return;

    let cancelled = false;
    const printerId = selectedPrinter.id;

    getPrinterStatus(printerId)
      .then((status) => {
        if (!cancelled) setLoadedTape({ printerId, mm: status.loadedTapeMm, tube: status.loadedTube });
      })
      .catch(() => {
        // The warning is a convenience; without the status, printing still checks the tape.
        if (!cancelled) setLoadedTape({ printerId, mm: null });
      })
      .finally(() => {
        if (!cancelled) setRefresh((state) => (state === "asking" ? "answered" : state));
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPrinter, asked]);

  // Settings to take over (from a saved profile), once the printers are known.
  const [wanted, setWanted] = useState<PrintTarget | null>(null);

  useEffect(() => {
    if (!wanted) return;

    if (wanted.printerId === null) {
      setPrinterSelection(MANUAL_PRINTER_OPTION);
      setManualPrinterName(wanted.printerName ?? "");
    } else if (printers.some((printer) => printer.id === wanted.printerId && printer.onThisComputer !== false)) {
      setPrinterSelection(String(wanted.printerId));
    } else {
      // The printer isn't known (yet, or any more): the current choice stays.
      return;
    }

    setLinkBroken(false);
    if (wanted.quality) setQuality(wanted.quality as PrintQuality);
    if (wanted.cutMode) setCutMode(wanted.cutMode);
    if (wanted.cut) setCut(wanted.cut);
    setWanted(null);
  }, [wanted, printers]);

  // What a label of this height needs. Not for QL printers: a die-cut label may lie either way
  // round on its roll. The server compares those before it prints.
  const loadedTapeMm = loadedTape?.printerId === selectedPrinter?.id ? loadedTape?.mm ?? null : null;
  const loadedTube = loadedTapeMm === null ? null : loadedTape?.tube ?? null;
  // Tube comes in other sizes than tape, and the printer gives them in whole millimetres.
  const checkTape = (heightMm: number | null) => {
    const neededTapeMm = heightMm === null || usesRolls(selectedPrinter?.model) ? null : tapeForLabelHeight(heightMm);
    const tapeMismatch =
      loadedTapeMm !== null &&
      neededTapeMm !== null &&
      (loadedTube !== null && heightMm !== null ? Math.abs(loadedTapeMm - heightMm) >= 1 : loadedTapeMm !== neededTapeMm);
    return { neededTapeMm, tapeMismatch };
  };
  const resolutions = selectedPrinter?.resolutions ?? [];
  const effectiveQuality = resolutions.some((resolution) => resolution.quality === quality) ? quality : "Standard";
  // The printer's model decides the cutting options (no half cut on QL printers, only cut marks
  // without a cutter); a choice it doesn't offer falls back to its first.
  const cutModes: CutMode[] = selectedPrinter?.cutModes?.length ? selectedPrinter.cutModes : CUT_MODES;
  const customCut = selectedPrinter?.customCut ?? null;
  const effectiveCutMode =
    cutMode === "Custom" ? (customCut ? cutMode : cutModes[0]) : cutModes.includes(cutMode) ? cutMode : cutModes[0];
  const effectiveCut = effectiveCutMode === "Custom" && customCut ? fitCutSettings(cut, customCut) : undefined;

  function chooseCutMode(mode: CutMode | "Custom") {
    if (mode === "Custom" && effectiveCutMode !== "Custom") setCut(CUT_MODE_SETTINGS[effectiveCutMode]);
    setCutMode(mode);
  }

  const printerId = printerSelection === MANUAL_PRINTER_OPTION ? null : Number(printerSelection);
  const target: PrintTarget = {
    printerId,
    printerName: printerId === null ? manualPrinterName.trim() || null : null,
    quality: printerId === null ? undefined : effectiveQuality,
    cutMode: printerId === null ? undefined : effectiveCutMode,
    cut: printerId === null ? undefined : effectiveCut,
  };

  return {
    target,
    /** Takes over a printer choice, e.g. from a saved profile. */
    apply: setWanted,
    printers,
    printerSelection,
    setPrinterSelection: choosePrinter,
    /** The page was opened for a printer that isn't there, and no other has been chosen yet. */
    linkBroken,
    manualPrinterName,
    setManualPrinterName,
    selectedPrinter,
    resolutions,
    effectiveQuality,
    setQuality,
    cutModes,
    effectiveCutMode,
    setCutMode: chooseCutMode,
    customCut,
    effectiveCut,
    setCut,
    checkTape,
    ...checkTape(labelHeightMm),
    loadedTapeMm,
    loadedTube,
    refreshTape,
    /** How far asking again by hand is; null before that, and after a change of printer. */
    refresh,
    /** The printers aren't known yet. */
    loading,
    /** The selected printer hasn't answered yet which tape is loaded. */
    askingForTape: selectedPrinter !== undefined && loadedTape?.printerId !== selectedPrinter.id,
  };
}

export type PrintOptions = ReturnType<typeof usePrintOptions>;

/** The choice of the printer alone. */
export function PrinterSelect({ options }: { options: PrintOptions }) {
  const { t } = useTranslation();
  const { printers, printerSelection, setPrinterSelection, selectedPrinter } = options;

  return (
    <>
      <label className="properties-field">
        {t("printing.printTemplate.printer")}
        <select value={printerSelection} onChange={(e) => setPrinterSelection(e.target.value)}>
          {printers.map((printer) => (
            <option key={printer.id} value={printer.id} disabled={printer.onThisComputer === false}>
              {printer.name}
              {printer.onThisComputer === false
                ? t("printing.printTemplate.optionElsewhereSuffix", { name: printer.computerName ?? "?" })
                : ""}
              {printer.isDefault ? t("printing.printTemplate.optionDefaultSuffix") : ""}
              {!printer.enabled ? t("printing.printTemplate.optionDisabledSuffix") : ""}
            </option>
          ))}
          <option value={MANUAL_PRINTER_OPTION}>{t("printing.printTemplate.manualOption")}</option>
        </select>
      </label>
      {options.linkBroken && (
        <p className="print-form__warning" role="alert">
          {t("printing.quickPrint.linkBroken")}
        </p>
      )}
      {selectedPrinter?.description && (
        <p className="print-form__hint print-form__printer-description">{selectedPrinter.description}</p>
      )}
    </>
  );
}

/** Says when the printer holds another tape than the label needs. */
export function TapeWarning({ options, labelHeightMm }: { options: PrintOptions; labelHeightMm?: number }) {
  const { t } = useTranslation();
  const { neededTapeMm, tapeMismatch } = labelHeightMm === undefined ? options : options.checkTape(labelHeightMm);

  return tapeMismatch ? (
    <div className="print-form__warning">
      <p role="alert">{t("printing.printTemplate.tapeMismatch", { loaded: options.loadedTapeMm, needed: neededTapeMm })}</p>
      <button type="button" className="btn btn-sm" disabled={options.refresh === "asking"} onClick={options.refreshTape}>
        {t(options.refresh === "asking" ? "tapeRefresh.checking" : "tapeRefresh.check")}
      </button>
    </div>
  ) : null;
}

/** @param labelHeightMm The label's height, where the options were made without knowing it. */
export function PrintOptionsFields({ options, labelHeightMm }: { options: PrintOptions; labelHeightMm?: number }) {
  const { t } = useTranslation();
  const {
    printerSelection,
    manualPrinterName,
    setManualPrinterName,
    selectedPrinter,
    resolutions,
    effectiveQuality,
    setQuality,
    cutModes,
    effectiveCutMode,
    setCutMode,
    customCut,
    effectiveCut,
    setCut,
  } = options;

  return (
    <>
      <PrinterSelect options={options} />

      {resolutions.length > 0 && (
        <label className="properties-field">
          {t("printing.quality.label")}
          <select
            value={effectiveQuality}
            onChange={(e) => setQuality(e.target.value as PrintQuality)}
            disabled={resolutions.length === 1}
          >
            {resolutions.map((resolution) => (
              <option key={resolution.quality} value={resolution.quality}>
                {t("printing.quality.option", {
                  name: t(`printing.quality.${resolution.quality.toLowerCase()}`),
                  horizontal: resolution.horizontalDpi,
                  vertical: resolution.verticalDpi,
                })}
              </option>
            ))}
          </select>
        </label>
      )}

      <TapeWarning options={options} labelHeightMm={labelHeightMm} />

      {selectedPrinter && (
        <div className="print-form__field">
          <label className="properties-field">
            {t("printing.cutMode.label")}
            <select
              value={effectiveCutMode}
              onChange={(e) => setCutMode(e.target.value as CutMode | "Custom")}
              aria-describedby="print-cut-mode-hint"
            >
              {cutModes.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`printing.cutMode.${mode}`)}
                </option>
              ))}
              {customCut && <option value="Custom">{t("printing.cutMode.Custom")}</option>}
            </select>
          </label>
          <span id="print-cut-mode-hint" className="print-form__hint">
            {t(`printing.cutMode.${effectiveCutMode}Hint`)}
          </span>
          {customCut && effectiveCut && <CutSettingsFields value={effectiveCut} printer={customCut} onChange={setCut} />}
        </div>
      )}

      {printerSelection === MANUAL_PRINTER_OPTION && (
        <label className="properties-field">
          {t("printing.printTemplate.printerNameOptional")}
          <input value={manualPrinterName} onChange={(e) => setManualPrinterName(e.target.value)} />
        </label>
      )}
    </>
  );
}
