import { useTranslation } from "react-i18next";
import { RefreshIcon } from "./icons";

interface RefreshTapeButtonProps {
  /** The printer to ask, by name; without one there is nobody to ask. */
  printer: string | undefined;
  asking: boolean;
  onClick: () => void;
}

/** Asks a printer again which tape is in it, for when the tape was changed with the page open. */
export function RefreshTapeButton({ printer, asking, onClick }: RefreshTapeButtonProps) {
  const { t } = useTranslation();
  const label = printer === undefined ? t("tapeRefresh.choosePrinter") : t("tapeRefresh.label", { printer });

  return (
    <button
      type="button"
      className="btn tape-refresh"
      aria-label={label}
      title={label}
      aria-busy={asking}
      disabled={printer === undefined || asking}
      onClick={onClick}
    >
      <RefreshIcon />
    </button>
  );
}
