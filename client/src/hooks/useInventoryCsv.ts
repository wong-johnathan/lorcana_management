import { useState } from "react";
import { inventory } from "../services/api";

export function useInventoryCsv() {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  async function exportCsv(cardIds?: string[]) {
    if (exporting || cardIds?.length === 0) return;
    setExporting(true);
    setExportError("");
    try {
      const blob = await inventory.exportCsv(cardIds);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = cardIds ? "lorcana_selection.csv" : "lorcana_collection.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Failed to export inventory CSV");
    } finally {
      setExporting(false);
    }
  }

  return { exportCsv, exporting, exportError };
}
