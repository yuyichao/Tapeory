import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuickLabel } from "./quickLabel";
import { ModeSwitch } from "./PrintModeSwitch";
import { QuickDesignTab } from "./QuickDesignTab";
import { QuickSeveralTab } from "./QuickSeveralTab";
import { QuickTextTab } from "./QuickTextTab";
import "./printing.css";

const MODES = ["text", "several", "design"] as const;

/** Prints labels without a template: a text, a series of texts, or a design made for the occasion. */
export function QuickPrintPage() {
  const { t } = useTranslation();
  const [search] = useSearchParams();
  const mode = MODES.find((name) => name === search.get("mode")) ?? "text";

  const label = useQuickLabel();
  const [text, setText] = useState("");

  const heading = (
    <>
      <h2>{t("printing.quickPrint.title")}</h2>
      <ModeSwitch
        label={t("printing.quickPrint.modes.label")}
        selected={mode}
        options={MODES.map((key) => ({
          key,
          to: key === "text" ? "/quick-print" : `/quick-print?mode=${key}`,
          title: t(`printing.quickPrint.modes.${key}`),
          hint: t(`printing.quickPrint.modes.${key}Hint`),
        }))}
      />
    </>
  );

  if (mode === "several") return <QuickSeveralTab label={label} text={text} heading={heading} />;
  if (mode === "design") return <QuickDesignTab label={label} heading={heading} />;
  return <QuickTextTab label={label} text={text} onTextChange={setText} heading={heading} />;
}
