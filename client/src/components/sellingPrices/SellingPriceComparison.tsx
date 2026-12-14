import type { Card } from "../../types";
import { SELLING_FINISHES, sellingPriceRows, type SellingRuleSettings } from "../../utils/sellingPrices";

export function SellingPriceComparison({ card, settings, playable }: { card: Card; settings: SellingRuleSettings; playable: boolean }) {
  const code = settings.currencyMode === "custom" ? settings.currencyCode : "SGD";
  const prefix = code === "SGD" ? "S$" : `${code} `;
  const rows = sellingPriceRows(card, settings, playable);
  const sourceVariants = new Set(rows.map(row => row.sourceVariant));
  return (
    <div className="space-y-1.5 text-xs">
      {rows.length === 0 && <p className="text-gray-400">No supported finish identified.</p>}
      {rows.map(row => (
        <div key={row.finish} className="min-w-0 rounded bg-gray-950/50 px-1.5 py-1">
          <p className="font-semibold text-gray-200">{SELLING_FINISHES[row.finish]}</p>
          <div className="grid grid-cols-2 gap-1">
            <div><span className="block text-gray-400">TCGplayer market</span>
              <span className="text-emerald-300">{row.marketUsd === null ? "—" : `US$${row.marketUsd.toFixed(2)}`}</span>
            </div>
            <div><span className="block text-gray-400">Suggested {code}</span>
              <span className="break-words text-amber-300">{row.invalidMinimum ? "Rule minimum must be in whole cents" : row.suggestedPrice === null ? (row.marketUsd === null ? "Missing market quote" : "No matching rule") : `${prefix}${row.suggestedPrice}`}</span>
            </div>
          </div>
        </div>
      ))}
      {card.prices?.filter(price => price.marketPrice != null && !sourceVariants.has(price.variant)).map(price => (
        <p className="break-words text-gray-400" key={price.variant}>{`${price.variant}: US$${price.marketPrice!.toFixed(2)} (not used for suggestions)`}</p>
      ))}
    </div>
  );
}
