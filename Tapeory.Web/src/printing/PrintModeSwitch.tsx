import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

export interface ModeOption {
  key: string;
  to: string;
  title: string;
  hint: string;
  /** Why it can't be chosen. */
  unavailable?: string | false;
}

/** The ways to print, as a large switch at the top of the page. */
export function ModeSwitch({ label, options, selected }: { label: string; options: ModeOption[]; selected: string }) {
  return (
    <nav className={`print-mode print-mode--${options.length}`} aria-label={label}>
      {options.map((option) => {
        const content = (
          <>
            <strong>{option.title}</strong>
            <span>{option.hint}</span>
          </>
        );

        return option.unavailable ? (
          <span key={option.key} className="print-mode__option print-mode__option--unavailable" title={option.unavailable}>
            {content}
          </span>
        ) : (
          <Link
            key={option.key}
            to={option.to}
            className={`print-mode__option${selected === option.key ? " print-mode__option--selected" : ""}`}
            aria-current={selected === option.key ? "page" : undefined}
          >
            {content}
          </Link>
        );
      })}
    </nav>
  );
}

interface PrintModeSwitchProps {
  mode: "single" | "bulk";
  links: { single: string; bulk: string };
  /** Bulk printing fills fields from data, so a label without fields has only the single print. */
  bulkAvailable: boolean;
  bulkUnavailable?: string;
}

/** The two ways to print a designed label. */
export function PrintModeSwitch({ mode, links, bulkAvailable, bulkUnavailable }: PrintModeSwitchProps) {
  const { t } = useTranslation();

  return (
    <ModeSwitch
      label={t("printing.mode.label")}
      selected={mode}
      options={(["single", "bulk"] as const).map((key) => ({
        key,
        to: links[key],
        title: t(`printing.mode.${key}`),
        hint: t(`printing.mode.${key}Hint`),
        unavailable: key === "bulk" && !bulkAvailable && (bulkUnavailable ?? t("printing.mode.bulkNeedsFields")),
      }))}
    />
  );
}
