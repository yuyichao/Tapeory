import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getPrinterStatus, listPrinters, usesRolls, type PrinterResponse } from "../api/printers";
import { RefreshTapeButton } from "../components/RefreshTapeButton";
import { useUnits } from "../settings/AppSettingsContext";
import { presetForLoadedTape } from "./brotherMedia";
import type { LabelSizePatch } from "./LabelSizeFields";

interface LoadedTapeSelectProps {
  onChange: (patch: LabelSizePatch) => void;
  /** The printer whose tape the label has already, so that it can be asked again right away. */
  startPrinterId?: number;
}

/**
 * Sets the label's height to the tape that is in a printer right now. Choosing a printer asks it,
 * and the button beside it asks the same one again. Not shown without a printer.
 */
export function LoadedTapeSelect({ onChange, startPrinterId }: LoadedTapeSelectProps) {
  const { t } = useTranslation();
  const units = useUnits();
  const [printers, setPrinters] = useState<PrinterResponse[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [chosenPrinterId, setChosenPrinterId] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const lastPrinter = printers.find((printer) => printer.id === (chosenPrinterId ?? startPrinterId));

  useEffect(() => {
    let cancelled = false;
    listPrinters()
      .then((list) => {
        // Another computer's USB printer can't be asked from here.
        if (!cancelled) setPrinters(list.filter((printer) => printer.onThisComputer !== false));
      })
      .catch(() => {
        // Only a convenience: the height can still be chosen by hand.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Only the answer of the printer chosen last counts, and only while the editor is open.
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current = -1;
    },
    [],
  );

  // The label may have been edited while the printer was asked, so the answer goes to the newest handler.
  const apply = useRef(onChange);
  useEffect(() => {
    apply.current = onChange;
  }, [onChange]);

  async function take(printer: PrinterResponse) {
    const current = ++request.current;
    setChosenPrinterId(printer.id);
    setAsking(true);
    setMessage(t("editor.loadedTape.asking"));

    const status = await getPrinterStatus(printer.id).catch(() => null);
    const tapeMm = status?.loadedTapeMm ?? null;

    if (current !== request.current) return;
    setAsking(false);

    if (tapeMm === null) {
      setMessage(t("editor.loadedTape.unknown", { printer: printer.name }));
      return;
    }

    const preset = presetForLoadedTape(tapeMm, usesRolls(printer.model), status?.loadedTube);
    apply.current({ heightMm: preset?.heightMm ?? tapeMm, media: preset?.id });
    const size = units.dimension(preset?.heightMm ?? tapeMm);
    const tube = preset?.group === "hse" ? ` · ${preset.code}` : "";
    setMessage(t("editor.loadedTape.found", { printer: printer.name, size: size + tube }));
  }

  if (printers.length === 0) {
    return null;
  }

  return (
    <div className="editor-loaded-tape">
      <div className="editor-loaded-tape__field">
        <label className="properties-field">
          {t("editor.loadedTape.label")}
          <select
            value={lastPrinter?.id ?? ""}
            onChange={(e) => {
              const printer = printers.find((candidate) => String(candidate.id) === e.target.value);
              if (printer) void take(printer);
            }}
          >
            {!lastPrinter && <option value="">{t("editor.loadedTape.choose")}</option>}
            {printers.map((printer) => (
              <option key={printer.id} value={printer.id}>
                {printer.name}
              </option>
            ))}
          </select>
        </label>
        <RefreshTapeButton printer={lastPrinter?.name} asking={asking} onClick={() => lastPrinter && void take(lastPrinter)} />
      </div>
      {/* Always there, so that a screen reader reads out what comes in. */}
      <span className="editor-loaded-tape__message" role="status">
        {message}
      </span>
    </div>
  );
}
