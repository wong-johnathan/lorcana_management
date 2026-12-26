import { useEffect, useMemo, useState } from "react";
import type { Card } from "../../types";
import CardGrid, { QuantityRow, cardIndexLabel } from "../CardGrid";
import FilterBar from "../FilterBar";
import {
  availableInventoryVariants,
  type InventoryCounts,
  type InventoryVariant,
  totalInventoryCount,
} from "../../utils/cardVariants";
import { cardImageUrl, fallbackCardImage } from "../../utils/cardImages";

export type InventoryViewMode = "grid" | "rows";

export interface InventoryCollectionCapabilities {
  canEditQuantities: boolean;
  canRemoveCards: boolean;
  canWipeInventory: boolean;
  canExportCsv: boolean;
  canSwitchViewMode: boolean;
}

export interface InventoryCollectionEntry extends InventoryCounts {
  id?: string;
  userId?: string;
  cardId?: string;
  card: Card;
}

interface InventoryCollectionViewProps {
  title: string;
  subtitle?: string;
  entries: InventoryCollectionEntry[];
  filters: Record<string, string>;
  onFiltersChange: (filters: Record<string, string>) => void;
  loading: boolean;
  emptyMessage: string;
  viewMode: InventoryViewMode;
  onViewModeChange?: (mode: InventoryViewMode) => void;
  capabilities: InventoryCollectionCapabilities;
  onSelectCard: (card: Card) => void;
  onExportCsv?: (cardIds?: string[]) => void;
  exporting?: boolean;
  exportError?: string;
  onWipeInventory?: () => void;
  onQuantityChange?: (card: Card, variant: InventoryVariant, delta: 1 | -1) => void;
  onQuantitySet?: (card: Card, variant: InventoryVariant, count: number) => void;
  updatingQuantityKeys?: Set<string>;
  expandedId?: string | null;
  onExpandedIdChange?: (id: string | null) => void;
  onUpdateEntry?: (id: string, data: { quantity?: number; foilQuantity?: number; holofoilQuantity?: number }) => void;
  onRemoveEntry?: (id: string) => void;
}

export default function InventoryCollectionView({
  title,
  subtitle,
  entries,
  filters,
  onFiltersChange,
  loading,
  emptyMessage,
  viewMode,
  onViewModeChange,
  capabilities,
  onSelectCard,
  onExportCsv,
  exporting = false,
  exportError,
  onWipeInventory,
  onQuantityChange,
  onQuantitySet,
  updatingQuantityKeys,
  expandedId,
  onExpandedIdChange,
  onUpdateEntry,
  onRemoveEntry,
}: InventoryCollectionViewProps) {
  const cardList = useMemo(() => entries.map((entry) => entry.card), [entries]);

  const ownedCardIds = useMemo(
    () => new Set(entries.map((entry) => entry.cardId ?? entry.card.id)),
    [entries]
  );

  const ownedQuantities = useMemo(() => {
    const map = new Map<string, InventoryCounts>();
    for (const entry of entries) {
      map.set(entry.cardId ?? entry.card.id, {
        quantity: entry.quantity,
        foilQuantity: entry.foilQuantity,
        holofoilQuantity: entry.holofoilQuantity,
      });
    }
    return map;
  }, [entries]);

  const [selection, setSelection] = useState<Set<string> | null>(null);
  const selecting = capabilities.canExportCsv && onExportCsv && selection !== null;
  const shownIds = useMemo(() => new Set(entries.filter(entry => totalInventoryCount(entry) > 0)
    .map(entry => entry.card.id)), [entries]);
  const selectedShown = selection ? [...selection].filter(id => shownIds.has(id)).length : 0;
  const filtered = Object.entries(filters).some(([key, value]) => key !== "sort" && value);

  // A full refresh may remove cards, but filtering should preserve hidden selections.
  useEffect(() => {
    if (!loading && !filtered) {
      setSelection(previous => previous?.size ? new Set([...previous].filter(id => shownIds.has(id))) : previous);
    }
  }, [shownIds, loading, filtered]);

  function setChecked(ids: Iterable<string>, checked: boolean) {
    setSelection(previous => {
      const next = new Set(previous);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function selectionBox(card: Card) {
    const name = [card.name, card.subtitle].filter(Boolean).join(" - ");
    return (
      <label className={shouldUseRows ? "flex items-center pl-3 py-3 cursor-pointer" :
        "absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-lg bg-gray-950/90 cursor-pointer"}>
        <input type="checkbox" className="h-5 w-5 accent-amber-500 cursor-pointer"
          aria-label={`Select ${name} · ${cardIndexLabel(card)}`}
          disabled={!shownIds.has(card.id)}
          checked={selection?.has(card.id) ?? false}
          onChange={e => setChecked([card.id], e.target.checked)} />
      </label>
    );
  }

  const shouldUseRows = capabilities.canSwitchViewMode && viewMode === "rows";
  const canUseGridSteppers = capabilities.canEditQuantities && Boolean(onQuantityChange);

  return (
    <>
      <div className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {capabilities.canSwitchViewMode && onViewModeChange && (
              <div className="flex rounded-md border border-gray-700 overflow-hidden text-sm">
                <button
                  type="button"
                  onClick={() => onViewModeChange("grid")}
                  className={`px-3 py-1.5 transition-colors ${
                    viewMode === "grid"
                      ? "bg-amber-600 text-black font-semibold"
                      : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                  }`}
                >
                  Grid
                </button>
                <button
                  type="button"
                  onClick={() => onViewModeChange("rows")}
                  className={`px-3 py-1.5 border-l border-gray-700 transition-colors ${
                    viewMode === "rows"
                      ? "bg-amber-600 text-black font-semibold"
                      : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                  }`}
                >
                  Rows
                </button>
              </div>
            )}
            {capabilities.canExportCsv && onExportCsv && (
              <button
                type="button"
                aria-expanded={Boolean(selecting)}
                onClick={() => setSelection(selecting ? null : new Set())}
                className={`flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md transition-colors ${selecting
                  ? "bg-amber-500 text-gray-950 font-semibold" : "bg-gray-800 hover:bg-gray-700 text-gray-300"}`}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 6.414V19a2 2 0 01-2 2z" />
                </svg>
                CSV
              </button>
            )}
            {capabilities.canWipeInventory && onWipeInventory && (
              <button
                type="button"
                onClick={onWipeInventory}
                className="flex items-center gap-1.5 bg-red-900/30 hover:bg-red-900/50 text-sm px-3 py-1.5 rounded-md transition-colors text-red-400 border border-red-800"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
                Wipe
              </button>
            )}
          </div>
        </div>
        <FilterBar filters={filters} onChange={onFiltersChange} />
      </div>

      {selecting && (
        <section aria-label="CSV export" className="sticky top-0 z-20 mx-3 mb-3 rounded-lg border border-gray-700 bg-gray-900 p-3 text-xs shadow-lg sm:text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" className="h-4 w-4 accent-amber-500"
                  disabled={loading || !shownIds.size}
                  checked={shownIds.size > 0 && selectedShown === shownIds.size}
                  ref={el => { if (el) el.indeterminate = selectedShown > 0 && selectedShown < shownIds.size; }}
                  onChange={e => setChecked(shownIds, e.target.checked)} />
                Select all shown
              </label>
              <button type="button" disabled={!selection.size} className="text-amber-300 disabled:text-gray-500 hover:underline"
                onClick={() => setSelection(new Set())}>Clear selection</button>
              {filtered && !loading && selectedShown < selection.size && (
                <span className="text-xs text-gray-400">{selection.size - selectedShown} hidden by filters</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={exporting} onClick={() => onExportCsv()}
                className="rounded-md bg-gray-800 px-2 py-2 hover:bg-gray-700 disabled:opacity-50 sm:px-3">Export all</button>
              {filtered && <button type="button" disabled={exporting || loading || !shownIds.size} onClick={() => onExportCsv([...shownIds])}
                className="rounded-md bg-gray-800 px-2 py-2 hover:bg-gray-700 disabled:opacity-50 sm:px-3">
                Export filtered ({loading ? "…" : shownIds.size})
              </button>}
              <button type="button" disabled={exporting || !selection.size} onClick={() => onExportCsv([...selection])}
                className="rounded-md bg-amber-500 px-2 py-2 font-semibold text-gray-950 hover:bg-amber-400 disabled:opacity-50 sm:px-3">
                Export selected ({selection.size})
              </button>
            </div>
          </div>
          {exporting && <p role="status" className="mt-2 text-gray-400">Preparing CSV…</p>}
          {exportError && <p role="alert" className="mt-2 text-red-300">{exportError}</p>}
        </section>
      )}

      {loading ? (
        <div className="text-center text-gray-500 py-12">Loading...</div>
      ) : entries.length === 0 ? (
        <div className="text-center text-gray-500 py-12">{emptyMessage}</div>
      ) : shouldUseRows ? (
        <div className="px-3 space-y-2 pb-4">
          {entries.map((entry) => {
            const card = entry.card;
            const entryId = entry.id ?? entry.cardId ?? card.id;
            const isExpanded = expandedId === entryId;
            const variants = availableInventoryVariants(card);
            const showNormal = variants.includes("normal") || entry.quantity > 0;
            const showFoil = variants.includes("foil") || entry.foilQuantity > 0;
            const showHolofoil = variants.includes("holofoil") || entry.holofoilQuantity > 0;
            const canEditRows = capabilities.canEditQuantities && Boolean(entry.id) && Boolean(onUpdateEntry);

            return (
              <div key={entryId} className="bg-gray-900 rounded-lg border border-gray-800 overflow-hidden">
                <div className="flex">
                  {selecting && selectionBox(card)}
                  <button
                    type="button"
                    onClick={() => onExpandedIdChange?.(isExpanded ? null : entryId)}
                    className="min-w-0 flex-1 flex items-center gap-3 p-3 text-left"
                  >
                    {card.imageUrl ? (
                      <img
                        src={cardImageUrl(card)} onError={e => fallbackCardImage(e, card)}
                        alt={card.name}
                        className="w-12 h-16 object-cover rounded cursor-pointer hover:ring-2 hover:ring-amber-400 transition-all"
                        loading="lazy"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectCard(card);
                        }}
                      />
                    ) : (
                      <div className="w-12 h-16 bg-gray-800 rounded flex items-center justify-center text-xs text-gray-500">?</div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{card.name}</p>
                      {card.subtitle && <p className="text-sm text-gray-400 truncate">{card.subtitle}</p>}
                      {selecting && <p className="mt-1 text-xs font-medium text-amber-300">{cardIndexLabel(card)}</p>}
                      <p className="mt-1 text-xs text-gray-400">{card.color} · {card.setName} · {card.rarity}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-medium">{totalInventoryCount(entry)}x</p>
                      {entry.quantity > 0 && <p className="text-xs text-gray-400">{entry.quantity}x normal</p>}
                      {entry.foilQuantity > 0 && <p className="text-xs text-amber-400">{entry.foilQuantity}x foil</p>}
                      {entry.holofoilQuantity > 0 && <p className="text-xs text-purple-300">{entry.holofoilQuantity}x holofoil</p>}
                    </div>
                  </button>
                </div>

                {isExpanded && (
                  <div className="border-t border-gray-800 p-3 space-y-3">
                    <div className="rounded-md bg-gray-950/60 border border-gray-800 px-3 py-2">
                      <span className="text-sm font-semibold text-amber-300">{cardIndexLabel(card)}</span>
                    </div>

                    {canEditRows && entry.id && (
                      <div className="max-w-sm space-y-1 rounded-md border border-gray-800 bg-black/20 p-2">
                        {showNormal && (
                          <QuantityRow
                            label="Normal"
                            count={entry.quantity}
                            disabled={updatingQuantityKeys?.has(`${card.id}:normal`)}
                            onSet={onQuantitySet ? (count) => onQuantitySet(card, "normal", count) : undefined}
                            disableIncrease={!variants.includes("normal")}
                            onDecrease={() => onUpdateEntry?.(entry.id!, { quantity: Math.max(0, entry.quantity - 1) })}
                            onIncrease={() => onUpdateEntry?.(entry.id!, { quantity: entry.quantity + 1 })}
                          />
                        )}
                        {showFoil && (
                          <QuantityRow
                            label="Foil"
                            count={entry.foilQuantity}
                            disabled={updatingQuantityKeys?.has(`${card.id}:foil`)}
                            onSet={onQuantitySet ? (count) => onQuantitySet(card, "foil", count) : undefined}
                            disableIncrease={!variants.includes("foil")}
                            onDecrease={() => onUpdateEntry?.(entry.id!, { foilQuantity: Math.max(0, entry.foilQuantity - 1) })}
                            onIncrease={() => onUpdateEntry?.(entry.id!, { foilQuantity: entry.foilQuantity + 1 })}
                          />
                        )}
                        {showHolofoil && (
                          <QuantityRow
                            label="Holofoil"
                            count={entry.holofoilQuantity}
                            disabled={updatingQuantityKeys?.has(`${card.id}:holofoil`)}
                            onSet={onQuantitySet ? (count) => onQuantitySet(card, "holofoil", count) : undefined}
                            disableIncrease={!variants.includes("holofoil")}
                            onDecrease={() => onUpdateEntry?.(entry.id!, { holofoilQuantity: Math.max(0, entry.holofoilQuantity - 1) })}
                            onIncrease={() => onUpdateEntry?.(entry.id!, { holofoilQuantity: entry.holofoilQuantity + 1 })}
                          />
                        )}
                      </div>
                    )}

                    {capabilities.canRemoveCards && entry.id && onRemoveEntry && (
                      <button
                        type="button"
                        onClick={() => onRemoveEntry(entry.id!)}
                        className="text-red-400 hover:text-red-300 text-sm transition-colors"
                      >
                        Remove from collection
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <CardGrid
          cards={cardList}
          renderExtras={selecting ? selectionBox : undefined}
          onSelect={onSelectCard}
          ownedCardIds={ownedCardIds}
          ownedQuantities={ownedQuantities}
          onQuantityChange={canUseGridSteppers ? onQuantityChange : undefined}
          onQuantitySet={canUseGridSteppers ? onQuantitySet : undefined}
          updatingQuantityKeys={updatingQuantityKeys}
        />
      )}
    </>
  );
}
