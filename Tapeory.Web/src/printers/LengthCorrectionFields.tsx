import { useState } from "react";
import { useTranslation } from "react-i18next";
import { NumberInput } from "../components/NumberInput";
import { correctionFrom, MAX_LENGTH_CORRECTION } from "./lengthCorrection";

interface LengthCorrectionFieldsProps {
  value: number;
  /** The printer's saved correction, which a label measured now was printed with. */
  saved: number;
  onChange: (percent: number) => void;
}

const toNumber = (text: string) => (text.trim() === "" ? null : Number(text));

/** The length correction, typed in or worked out from a printed distance and its measured length. */
export function LengthCorrectionFields({ value, saved, onChange }: LengthCorrectionFieldsProps) {
  const { t } = useTranslation();
  const [expected, setExpected] = useState("");
  const [measured, setMeasured] = useState("");

  function measure(nextExpected: string, nextMeasured: string) {
    setExpected(nextExpected);
    setMeasured(nextMeasured);
    if (toNumber(nextExpected) && toNumber(nextMeasured)) {
      // Lengths that can't be right leave the saved correction rather than one from half-typed numbers.
      onChange(correctionFrom(toNumber(nextExpected), toNumber(nextMeasured), saved) ?? saved);
    }
  }

  const unusable =
    Boolean(toNumber(expected) && toNumber(measured)) &&
    correctionFrom(toNumber(expected), toNumber(measured), saved) === null;

  return (
    <>
      <label className="properties-field">
        {t("printers.lengthCorrection")}
        <NumberInput
          min={-MAX_LENGTH_CORRECTION}
          max={MAX_LENGTH_CORRECTION}
          step="0.01"
          value={value}
          onChange={(percent) => onChange(Math.round(percent * 100) / 100)}
          aria-describedby="printer-length-correction-hint"
        />
      </label>
      <span id="printer-length-correction-hint" className="printer-form__hint">
        {t("printers.lengthCorrectionHint")}
      </span>
      <div className="printer-form__row">
        <label className="properties-field">
          {t("printers.lengthExpected")}
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            placeholder="80"
            value={expected}
            onChange={(e) => measure(e.target.value, measured)}
          />
        </label>
        <label className="properties-field">
          {t("printers.lengthMeasured")}
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            placeholder="79.2"
            value={measured}
            onChange={(e) => measure(expected, e.target.value)}
          />
        </label>
      </div>
      {unusable && (
        <span className="printer-form__hint" role="status">
          {t("printers.lengthTooFarOff", { max: MAX_LENGTH_CORRECTION })}
        </span>
      )}
    </>
  );
}
