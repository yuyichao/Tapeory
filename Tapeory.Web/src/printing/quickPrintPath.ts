/** What the address of the quick print says besides its page. */
interface QuickPrintAddress {
  mode?: "text" | "several" | "design";
  /** How a design is printed. */
  view?: "single" | "bulk";
  /** The printer to start with, instead of the default one. */
  printer?: number | null;
}

/**
 * The address of the quick print. With a printer it can be a bookmark, or a QR code on that
 * printer: the page then opens with it chosen.
 */
export function quickPrintPath({ mode = "text", view, printer }: QuickPrintAddress = {}): string {
  const search = new URLSearchParams();
  if (mode !== "text") search.set("mode", mode);
  if (view) search.set("view", view);
  if (printer != null) search.set("printer", String(printer));
  const query = search.toString();
  return query ? `/quick-print?${query}` : "/quick-print";
}

/** The printer in such an address; null without one. */
export function printerInPath(search: URLSearchParams): number | null {
  const printer = search.get("printer");
  if (printer === null) return null;
  // What isn't a number is a broken link too, and no printer has the number 0.
  return /^\d+$/.test(printer) ? Number(printer) : 0;
}
