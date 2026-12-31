import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuickLabel } from "./quickLabel";
import { ModeSwitch } from "./PrintModeSwitch";
import { QuickDesignTab } from "./QuickDesignTab";
import { QuickSeveralTab } from "./QuickSeveralTab";
import { printerInPath, quickPrintPath } from "./quickPrintPath";
import { QuickTextTab } from "./QuickTextTab";
import "./printing.css";

const MODES = ["text", "several", "design"] as const;

/** Prints labels without a template: a text, a series of texts, or a design made for the occasion. */
export function QuickPrintPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useSearchParams();
  const mode = MODES.find((name) => name === search.get("mode")) ?? "text";

  const printer = printerInPath(search);
  const label = useQuickLabel(printer);
  const [text, setText] = useState("");

  // An address with a printer follows the choice, so loading the page again doesn't go back to
  // another printer. A broken one stays, for its message to come again.
  const { selectedPrinter, linkBroken } = label.options;
  const chosen = selectedPrinter?.id;
  const outdated = printer !== null && chosen !== undefined && chosen !== printer && !linkBroken;

  useEffect(() => {
    if (!outdated) return;
    setSearch(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("printer", String(chosen));
        return next;
      },
      { replace: true },
    );
  }, [outdated, chosen, setSearch]);

  const heading = (
    <>
      <h2>{t("printing.quickPrint.title")}</h2>
      <ModeSwitch
        label={t("printing.quickPrint.modes.label")}
        selected={mode}
        options={MODES.map((key) => ({
          key,
          to: quickPrintPath({ mode: key, printer }),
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
