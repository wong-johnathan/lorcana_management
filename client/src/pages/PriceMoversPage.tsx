import { displayUsd } from "../utils/currency";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import CardDetail from "../components/CardDetail";
import { EbayAuctions } from "../components/EbayAuctions";
import { cards as cardsApi } from "../services/api";
import type { Card, PriceMoverField, PriceMoverType, PriceMoverWindow, PriceMoversResponse } from "../types";
import { cardImageUrl, fallbackCardImage } from "../utils/cardImages";
import {
  MOVER_FIELD_OPTIONS as FIELDS,
  MOVER_PREMIUM_RARITIES as PREMIUM_RARITIES,
  MOVER_RARITY_OPTIONS as RARITIES,
  MOVER_TYPE_OPTIONS as MOVER_TYPES,
  MOVER_VARIANT_OPTIONS as VARIANTS,
  MOVER_WINDOW_OPTIONS as WINDOWS,
  type MoverControls,
  moverControlsFromParams,
  moverParamsFromControls,
} from "../utils/priceMoverParams";

function money(value: number): string {
  return displayUsd(value);
}

function signedMoney(value: number): string {
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${money(value)}`;
}

function percent(value: number | null): string {
  if (value == null) return "—";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(2)}%`;
}

/** Why a mover list is empty, phrased from the comparable/unchanged counts when we have them. */
function emptyCopy(data: PriceMoversResponse | null): string {
  if (data?.emptyReason === "NO_COMPLETED_RUNS") return "No completed price snapshots yet. Run Sync Prices to capture market history.";
  if (data?.emptyReason === "NO_COMPARISON_RUN") {
    const since = data.earliestSourceUpdatedAt ? new Date(data.earliestSourceUpdatedAt).toLocaleString() : null;
    return since
      ? `Price history only goes back to ${since}, so this window has no earlier snapshot to compare against. Try 24H or 7D, or wait for more daily snapshots.`
      : "There is no older snapshot for this range yet. Try 24H or wait for more daily snapshots.";
  }
  const compared = data?.comparedCount ?? 0;
  const unchanged = data?.unchangedCount ?? 0;
  const moved = data?.movedCount ?? 0;
  if (compared > 0 && unchanged === compared) {
    return `All ${compared} comparable cards were unchanged in this window. Try a longer window.`;
  }
  // A minimum threshold can empty the list even when the market moved, so only blame
  // the market when the user has not narrowed it themselves.
  const filters = data?.filters;
  const narrowedByUser = Boolean(filters && (filters.minPrevPrice !== null || filters.minCurrentPrice !== null || filters.minChangePercent !== null));
  const gainers = data?.gainersCount ?? 0;
  const losers = data?.losersCount ?? 0;
  if (compared > 0 && !narrowedByUser && data?.type === "gainers" && gainers === 0 && losers > 0) {
    return `No comparable cards rose in this window — ${losers} fell. Try Top losers.`;
  }
  if (compared > 0 && !narrowedByUser && data?.type === "losers" && losers === 0 && gainers > 0) {
    return `No comparable cards fell in this window — ${gainers} rose. Try Top gainers.`;
  }
  if (compared > 0 && moved > 0) {
    return `${moved} comparable cards moved in this window, but none match this mode. Try another mode.`;
  }
  return "No price movers match these filters. Try lowering the minimum price, widening the variant, or using a longer window.";
}

export default function PriceMoversPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const controls = useMemo(() => moverControlsFromParams(searchParams), [searchParams]);
  const { windowRange, type, variant, rarity, set, field, minPrevPrice, minCurrentPrice, minChangePercent } = controls;
  const [sets, setSets] = useState<string[]>([]);
  const [data, setData] = useState<PriceMoversResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailCard, setDetailCard] = useState<Card | null>(null);

  useEffect(() => {
    let active = true;
    cardsApi.filters()
      .then((options) => { if (active) setSets(options.sets); })
      .catch(() => { /* Keep the default and any bookmarked set usable. */ });
    return () => { active = false; };
  }, []);

  // The URL owns the control state, so share/reload/back restore the exact view.
  // `replace` keeps rapid input (every keystroke) from flooding browser history.
  const updateControls = useCallback((patch: Partial<MoverControls>) => {
    setSearchParams(moverParamsFromControls({ ...controls, ...patch }), { replace: true });
  }, [controls, setSearchParams]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    cardsApi.priceMovers({
      window: windowRange,
      type,
      variant,
      rarity,
      ...(set !== "all" ? { set } : {}),
      field,
      limit: 50,
      ...(minPrevPrice.trim() ? { minPrevPrice: minPrevPrice.trim() } : {}),
      ...(minCurrentPrice.trim() ? { minCurrentPrice: minCurrentPrice.trim() } : {}),
      ...(minChangePercent.trim() ? { minChangePercent: minChangePercent.trim() } : {}),
    })
      .then((response) => { if (active) setData(response); })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : "Failed to load price movers"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [windowRange, type, variant, rarity, set, field, minPrevPrice, minCurrentPrice, minChangePercent]);

  const activeType = useMemo(() => MOVER_TYPES.find((item) => item.value === type) ?? MOVER_TYPES[0], [type]);
  const premiumRaritySelected = PREMIUM_RARITIES.includes(rarity);
  // How many of the comparable cards in this view actually moved, so a short list
  // reads as "the market was quiet" rather than "the page is broken".
  const compared = data?.comparedCount ?? 0;

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs uppercase tracking-widest text-amber-400">TCGCSV market movement</p>
            <h1 className="text-2xl font-bold text-gray-100">Price Movers</h1>
          </div>
          <EbayAuctions />
        </div>
        <p className="mt-1 text-sm text-gray-400">
          Global view: rank cards by movement between the latest completed snapshot and the selected historical window.
        </p>
        {localStorage.getItem("token") && <Link className="inline-block mt-2 text-sm text-amber-300 hover:underline" to="/collector">View my collection movers →</Link>}{localStorage.getItem("token") && <Link className="inline-block mt-2 ml-3 text-sm text-amber-300 hover:underline" to="/intelligence">Open AI Market Intelligence →</Link>}
      </div>

      <section className="rounded-xl border border-gray-800 bg-gray-900/60 p-4 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
          <label className="text-xs text-gray-400">
            Window
            <select value={windowRange} onChange={(event) => updateControls({ windowRange: event.target.value as PriceMoverWindow })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100">
              {WINDOWS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-400">
            Variant
            <select value={variant} onChange={(event) => updateControls({ variant: event.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100">
              {VARIANTS.map((option) => <option key={option} value={option}>{option === "all" ? "All variants" : option}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-400">
            Rarity
            <select value={rarity} onChange={(event) => updateControls({ rarity: event.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100">
              {RARITIES.map((option) => <option key={option} value={option}>{option === "all" ? "All rarities" : option}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-400">
            Set
            <select value={set} onChange={(event) => updateControls({ set: event.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100">
              <option value="all">All sets</option>
              {set !== "all" && !sets.includes(set) && <option value={set}>{set}</option>}
              {sets.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-400">
            Price field
            <select value={field} onChange={(event) => updateControls({ field: event.target.value as PriceMoverField })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100">
              {FIELDS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <div className="rounded-lg border border-gray-800 bg-gray-950 p-3">
            <p className="text-xs text-gray-500">Mode</p>
            <p className="text-sm font-semibold text-gray-100">{activeType.label}</p>
            <p className="text-xs text-gray-500">{activeType.helper}</p>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-xs text-gray-400">
            Min previous $
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={minPrevPrice}
              onChange={(event) => updateControls({ minPrevPrice: event.target.value })}
              placeholder="any"
              className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100"
            />
          </label>
          <label className="text-xs text-gray-400">
            Min current $
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={minCurrentPrice}
              onChange={(event) => updateControls({ minCurrentPrice: event.target.value })}
              placeholder="any"
              className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100"
            />
          </label>
          <label className="text-xs text-gray-400">
            Min % move
            <input
              type="number"
              min="0"
              step="1"
              inputMode="decimal"
              value={minChangePercent}
              onChange={(event) => updateControls({ minChangePercent: event.target.value })}
              placeholder="any"
              className="mt-1 w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100"
            />
          </label>
        </div>

        <p className="text-xs text-gray-500">
          Minimums filter out low-value noise. “Min % move” ignores the sign, so it applies to gainers and losers alike.
        </p>

        {premiumRaritySelected && (
          <p className="text-xs text-amber-300">
            Enchanted, Epic and Iconic cards are Holofoil-only printings — use “All variants” or “Holofoil” to see them.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {MOVER_TYPES.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => updateControls({ type: option.value })}
              className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${type === option.value ? "bg-amber-500 text-gray-950" : "bg-gray-800 text-gray-300 hover:bg-gray-700"}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </section>

      {loading ? (
        <div className="rounded-xl border border-gray-800 bg-gray-900/60 p-8 text-center text-sm text-gray-400">Loading price movers…</div>
      ) : error ? (
        <div className="rounded-xl border border-red-900/60 bg-red-950/40 p-4 text-sm text-red-200">{error}</div>
      ) : !data || data.items.length === 0 ? (
        <div className="rounded-xl border border-gray-800 bg-gray-900/60 p-8 text-center text-sm text-gray-400">{emptyCopy(data)}</div>
      ) : (
        <div className="space-y-3">
          <div className="text-xs text-gray-500">
            Comparing {data.previousSourceUpdatedAt ? new Date(data.previousSourceUpdatedAt).toLocaleString() : "previous snapshot"} → {data.currentSourceUpdatedAt ? new Date(data.currentSourceUpdatedAt).toLocaleString() : "latest snapshot"}
          </div>
          {data.items.length > 0 && compared > 0 && (
            <div className="text-xs text-gray-500">
              {data.gainersCount ?? 0} of {compared} comparable cards rose · {data.losersCount ?? 0} fell · {data.unchangedCount ?? 0} unchanged
            </div>
          )}
          {data.items.map((item, index) => {
            const positive = item.changeAmount > 0;
            return (
              <article key={`${item.card.id}-${item.variant}`} className="flex gap-3 rounded-xl border border-gray-800 bg-gray-900/60 p-3">
                <div className="w-12 shrink-0 text-center text-lg font-bold text-gray-500">#{index + 1}</div>
                <button
                  type="button"
                  onClick={() => setDetailCard(item.card)}
                  aria-label={`View ${item.card.name} artwork and details`}
                  className="shrink-0 self-start rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  {item.card.imageUrl ? (
                    <img src={cardImageUrl(item.card)} onError={e => fallbackCardImage(e, item.card)} alt={item.card.name} className="h-24 w-16 rounded object-cover" />
                  ) : (
                    <div className="h-24 w-16 rounded bg-gray-800" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => setDetailCard(item.card)} aria-label={`View ${item.card.name}`} className="text-left font-semibold text-gray-100 hover:text-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
                    {item.card.name}
                  </button>
                  {item.card.subtitle && <p className="truncate text-sm text-gray-400">{item.card.subtitle}</p>}
                  <p className="mt-1 text-xs text-gray-500">{item.card.setName} · {item.card.rarity} · {item.variant}</p>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div><p className="text-gray-500">Previous</p><p className="font-semibold text-gray-200">{money(item.previousPrice)}</p></div>
                    <div><p className="text-gray-500">Current</p><p className="font-semibold text-gray-200">{money(item.currentPrice)}</p></div>
                    <div><p className="text-gray-500">Change</p><p className={`font-semibold ${positive ? "text-emerald-300" : "text-red-300"}`}>{signedMoney(item.changeAmount)}</p></div>
                    <div><p className="text-gray-500">Percent</p><p className={`font-semibold ${positive ? "text-emerald-300" : "text-red-300"}`}>{percent(item.changePercent)}</p></div>
                  </div>
                </div>
                <div className={`hidden self-center rounded-full px-3 py-1 text-sm font-bold sm:block ${positive ? "bg-emerald-900/40 text-emerald-300" : "bg-red-900/40 text-red-300"}`}>
                  {signedMoney(item.changeAmount)} / {percent(item.changePercent)}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {detailCard && (
        <CardDetail card={detailCard} onClose={() => setDetailCard(null)} />
      )}
    </div>
  );
}
