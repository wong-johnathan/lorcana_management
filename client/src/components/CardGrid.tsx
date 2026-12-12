import { displayUsd, getDisplayQuote } from "../utils/currency";
import { useState, type ReactNode } from "react";
import type { Card, MasterSetPriceField } from "../types";
import {
  availableInventoryVariants,
  type InventoryCounts,
  type InventoryVariant,
  totalInventoryCount,
} from "../utils/cardVariants";
import { cardImageUrl, fallbackCardImage } from "../utils/cardImages";

interface CardGridPriceContext {
  variant: string;
  priceField: MasterSetPriceField;
  status?: string;
}

interface CardGridProps {
  cards: Card[];
  /** Required for selectable tiles; ignored when `informational` is set. */
  onSelect?: (card: Card) => void;
  ownedCardIds?: Set<string>;
  ownedQuantities?: Map<string, InventoryCounts>;
  onQuantityChange?: (card: Card, variant: InventoryVariant, delta: 1 | -1) => void;
  onQuantitySet?: (card: Card, variant: InventoryVariant, count: number) => void;
  updatingQuantityKeys?: Set<string>;
  priceContext?: CardGridPriceContext;
  pricesInUsd?: boolean;
  hideDefaultMarketBadge?: boolean;
  renderExtras?: (card: Card) => ReactNode;
  /** Render card.setName in the tile footer (listing picker, REQ-UX-3). */
  showSetName?: boolean;
  /** Total surplus per card (base keep policy) → top-left badge when > 0. */
  surplusByCardId?: Map<string, number>;
  /**
   * Bulk-listing mode (REQ-BULK-2.4, design §6.2): tiles are presentational —
   * no `<button>` wrapper, no pointer cursor, no hover scale, no selection.
   */
  informational?: boolean;
}

const COLOR_CLASSES: Record<string, string> = {
  Amber: "border-lorcana-amber",
  Amethyst: "border-lorcana-amethyst",
  Emerald: "border-lorcana-emerald",
  Ruby: "border-lorcana-ruby",
  Sapphire: "border-lorcana-sapphire",
  Steel: "border-lorcana-steel",
};

const VARIANT_ALIASES: Record<string, string[]> = {
  Foil: ["Foil", "Cold Foil", "Holofoil"],
};

function priceForContext(card: Card, context?: CardGridPriceContext): number | null {
  if (!context) {
    return card.prices?.find((p) => p.variant === "Normal")?.marketPrice
      ?? card.prices?.[0]?.marketPrice
      ?? null;
  }

  const variants = VARIANT_ALIASES[context.variant] ?? [context.variant];
  const price = variants
    .map((variant) => card.prices?.find((p) => p.variant.toLowerCase() === variant.toLowerCase()))
    .find((p): p is NonNullable<typeof p> => Boolean(p));
  return price?.[context.priceField] ?? null;
}

function priceContextLabel(context: CardGridPriceContext): string {
  const variant = context.variant;
  const status = context.status === "missing" ? "Missing" : context.status === "priced" ? "Priced" : "Price";
  return `${status} ${variant}`;
}

export function cardIndexLabel(card: Pick<Card, "cardNumber">): string {
  return card.cardNumber.trim() || "—";
}

export function QuantityRow({
  label,
  count,
  onDecrease,
  onIncrease,
  onSet,
  disabled,
  disableIncrease,
}: {
  label: string;
  count: number;
  onDecrease: () => void;
  onIncrease: () => void;
  onSet?: (count: number) => void;
  disabled?: boolean;
  disableIncrease?: boolean;
}) {
  const maxCount = 2147483647; // Database Int column limit.
  const [draft, setDraft] = useState<string | null>(null);
  const parsed = draft !== null && /^\d+$/.test(draft) ? Number(draft) : NaN;
  const valid = Number.isSafeInteger(parsed) && parsed <= maxCount
    && (!disableIncrease || parsed <= count);

  const commit = () => {
    setDraft(null);
    if (!disabled && valid && parsed !== count) onSet?.(parsed);
  };

  const step = (delta: 1 | -1) => {
    if (draft !== null && valid && parsed !== count && onSet) {
      setDraft(null);
      const next = Math.max(0, parsed + delta);
      if (next <= maxCount && next !== count) onSet(next);
    } else {
      setDraft(null);
      if (delta === 1) onIncrease();
      else onDecrease();
    }
  };

  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="text-gray-400">{label}:</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onMouseDown={(event) => { if (draft !== null) event.preventDefault(); }}
          onClick={() => step(-1)}
          disabled={disabled || (valid ? parsed : count) <= 0}
          className="h-6 w-6 rounded bg-gray-800 text-gray-200 hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={`Remove ${label.toLowerCase()} card`}
        >
          −
        </button>
        {onSet ? (
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            aria-label={`${label} quantity`}
            title="Type a quantity and press Enter or click outside to save"
            className="h-6 w-10 min-w-0 rounded border border-gray-700 bg-gray-900 px-1 text-center font-semibold text-gray-100 focus:border-amber-500 focus:outline-none disabled:opacity-40"
            value={draft ?? String(count)}
            disabled={disabled}
            onFocus={(event) => { setDraft(String(count)); event.target.select(); }}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setDraft(null);
              }
            }}
          />
        ) : (
          <span className="min-w-5 text-center font-semibold text-gray-100">{count}</span>
        )}
        <button
          type="button"
          onMouseDown={(event) => { if (draft !== null) event.preventDefault(); }}
          onClick={() => step(1)}
          disabled={disabled || disableIncrease || (valid ? parsed : count) >= maxCount}
          className="h-6 w-6 rounded bg-amber-600 text-black font-bold hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={`Add ${label.toLowerCase()} card`}
        >
          +
        </button>
      </div>
    </div>
  );
}

export default function CardGrid({
  cards,
  onSelect,
  ownedCardIds,
  ownedQuantities,
  onQuantityChange,
  onQuantitySet,
  updatingQuantityKeys,
  priceContext,
  pricesInUsd,
  hideDefaultMarketBadge,
  renderExtras,
  showSetName,
  surplusByCardId,
  informational = false,
}: CardGridProps) {
  if (cards.length === 0) {
    return (
      <div className="text-center text-gray-500 py-12">No cards found.</div>
    );
  }

  return (
    <div className="grid grid-cols-2 items-stretch gap-3 p-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {cards.map((card) => {
        const borderClass = COLOR_CLASSES[card.color] || "border-gray-700";
        const isOwned = ownedCardIds?.has(card.id);
        const qty = ownedQuantities?.get(card.id) ?? { quantity: 0, foilQuantity: 0, holofoilQuantity: 0 };
        const variants = availableInventoryVariants(card);
        const marketPrice = priceForContext(card, priceContext);
        const normalKey = `${card.id}:normal`;
        const foilKey = `${card.id}:foil`;
        const holofoilKey = `${card.id}:holofoil`;
        const normalUpdating = updatingQuantityKeys?.has(normalKey);
        const foilUpdating = updatingQuantityKeys?.has(foilKey);
        const holofoilUpdating = updatingQuantityKeys?.has(holofoilKey);
        const surplus = surplusByCardId?.get(card.id) ?? 0;

        const tileBody = (
          <>
            <div className="relative">
              {card.imageUrl ? (
                <img
                  src={cardImageUrl(card)} onError={e => fallbackCardImage(e, card)}
                  alt={`${card.name} - ${card.subtitle}`}
                  className="w-full aspect-[2/3] object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="w-full aspect-[2/3] bg-gray-800 flex items-center justify-center text-gray-500 text-xs text-center p-2">
                  {card.name}
                  <br />
                  {card.subtitle}
                </div>
              )}

              {isOwned && (
                <div className="absolute top-1 right-1 bg-amber-500 text-black text-xs font-bold px-1.5 py-0.5 rounded">
                  {totalInventoryCount(qty)}x
                </div>
              )}

              {surplus > 0 && (
                <div className="absolute top-1 left-1 bg-red-600 text-white text-xs font-bold px-1.5 py-0.5 rounded">
                  {surplus} surplus
                </div>
              )}

              {marketPrice != null && (!hideDefaultMarketBadge || priceContext) && (
                <div className="absolute bottom-1 right-1 bg-emerald-600 text-white text-xs font-bold px-1.5 py-0.5 rounded">
                  {pricesInUsd ? <>
                    <span className="block">US${marketPrice.toFixed(2)}</span>
                    {getDisplayQuote() && <span className="block text-[10px]">{displayUsd(marketPrice)}</span>}
                  </> : displayUsd(marketPrice)}
                </div>
              )}

              {priceContext && marketPrice == null && (
                <div className="absolute bottom-1 right-1 bg-red-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded max-w-[90%] truncate">
                  {priceContextLabel(priceContext)}
                </div>
              )}

              {priceContext && marketPrice != null && (
                <div className="absolute bottom-7 right-1 bg-sky-700 text-white text-[10px] font-bold px-1.5 py-0.5 rounded">
                  {priceContext.variant}
                </div>
              )}
            </div>

            <div className="p-2 space-y-1.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate">{card.name}</p>
                {card.subtitle && (
                  <p className="text-xs text-gray-400 truncate">
                    {card.subtitle}
                  </p>
                )}
                {showSetName && card.setName && (
                  <p className="text-[10px] text-gray-500 truncate">{card.setName}</p>
                )}
              </div>
              <div className="mt-1">
                <span className="inline-flex max-w-full rounded bg-gray-800 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 truncate">
                  {cardIndexLabel(card)}
                </span>
              </div>
            </div>
          </>
        );

        return (
          <div
            key={card.id}
            className={`relative flex h-full flex-col rounded-lg border-2 ${borderClass} bg-gray-900 overflow-hidden text-left ${
              informational ? "cursor-default" : "transition-transform sm:hover:scale-105"
            }`}
          >
            {informational ? (
              <div className="flex w-full flex-1 flex-col text-left" data-testid="card-tile">
                {tileBody}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onSelect?.(card)}
                className="flex w-full flex-1 flex-col text-left"
              >
                {tileBody}
              </button>
            )}

            {renderExtras?.(card)}
            {ownedQuantities && onQuantityChange && (
              <div className="mt-auto space-y-1 border-t border-gray-800 bg-black/20 p-2">
                {variants.includes("normal") && (
                  <QuantityRow
                    label="Normal"
                    count={qty.quantity}
                    disabled={normalUpdating}
                    onDecrease={() => onQuantityChange(card, "normal", -1)}
                    onIncrease={() => onQuantityChange(card, "normal", 1)}
                    onSet={onQuantitySet ? (count) => onQuantitySet(card, "normal", count) : undefined}
                  />
                )}
                {variants.includes("foil") && (
                  <QuantityRow
                    label="Foil"
                    count={qty.foilQuantity}
                    disabled={foilUpdating}
                    onDecrease={() => onQuantityChange(card, "foil", -1)}
                    onIncrease={() => onQuantityChange(card, "foil", 1)}
                    onSet={onQuantitySet ? (count) => onQuantitySet(card, "foil", count) : undefined}
                  />
                )}
                {variants.includes("holofoil") && (
                  <QuantityRow
                    label="Holofoil"
                    count={qty.holofoilQuantity}
                    disabled={holofoilUpdating}
                    onDecrease={() => onQuantityChange(card, "holofoil", -1)}
                    onIncrease={() => onQuantityChange(card, "holofoil", 1)}
                    onSet={onQuantitySet ? (count) => onQuantitySet(card, "holofoil", count) : undefined}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
