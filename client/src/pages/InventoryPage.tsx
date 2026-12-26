import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useInventoryCsv } from "../hooks/useInventoryCsv";
import { Link, useSearchParams } from "react-router-dom";
import { inventory as inventoryApi, cards as cardsApi } from "../services/api";
import type { Card, InventoryEntry, InventoryStats } from "../types";
import CardDetail from "../components/CardDetail";
import InventoryTabs from "../components/inventory/InventoryTabs";
import InventoryActivity from "../components/inventory/InventoryActivity";
import BulkInventoryPreview from "../components/inventory/BulkInventoryPreview";
import { inventoryError } from "../components/inventory/InventoryChanges";
import CollectionStatsPanel from "../components/inventory/CollectionStatsPanel";
import InventoryCollectionView, {
  type InventoryCollectionCapabilities,
  type InventoryViewMode,
} from "../components/inventory/InventoryCollectionView";
import {
  type InventoryCounts,
  type InventoryVariant,
  totalInventoryCount,
} from "../utils/cardVariants";
import { parseInventoryTab, type InventoryTab } from "../utils/inventoryTabs";

type EditableInventoryCounts = InventoryCounts & { entryId: string };

const inventoryCapabilities: InventoryCollectionCapabilities = {
  canEditQuantities: true,
  canRemoveCards: true,
  canWipeInventory: true,
  canExportCsv: true,
  canSwitchViewMode: true,
};

function getInitialViewMode(): InventoryViewMode {
  if (typeof window === "undefined") return "rows";
  return localStorage.getItem("inventoryViewMode") === "grid" ? "grid" : "rows";
}

export default function InventoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [entries, setEntries] = useState<InventoryEntry[]>([]);
  const [stats, setStats] = useState<InventoryStats | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailCard, setDetailCard] = useState<Card | null>(null);
  const [viewMode, setViewMode] = useState<InventoryViewMode>(getInitialViewMode);
  const [updatingQuantityKeys, setUpdatingQuantityKeys] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { exportCsv, exporting, exportError } = useInventoryCsv();
  const latestLoad = useRef(0);
  const cardId = searchParams.get("card");
  const activeTab = parseInventoryTab(searchParams.get("tab"), true);

  useEffect(() => {
    let live = true;
    setDetailCard(null);
    if (cardId) {
      cardsApi.get(cardId).then((card) => { if (live) setDetailCard(card); })
        .catch((err) => { if (live) setError(inventoryError(err, "Failed to load card")); });
    }
    return () => { live = false; };
  }, [cardId]);

  const entryByCardId = useMemo(() => {
    const map = new Map<string, EditableInventoryCounts>();
    for (const entry of entries) {
      map.set(entry.cardId, {
        quantity: entry.quantity,
        foilQuantity: entry.foilQuantity,
        holofoilQuantity: entry.holofoilQuantity,
        entryId: entry.id,
      });
    }
    return map;
  }, [entries]);

  useEffect(() => {
    localStorage.setItem("inventoryViewMode", viewMode);
  }, [viewMode]);

  const refreshStats = useCallback(async () => {
    try {
      setStats(await inventoryApi.stats());
    } catch (err) {
      setError(inventoryError(err, "Failed to refresh inventory stats"));
    }
  }, []);

  const replaceEntry = useCallback((updatedEntry: InventoryEntry) => {
    setEntries((currentEntries) =>
      currentEntries.map((entry) => (entry.id === updatedEntry.id ? updatedEntry : entry))
    );
  }, []);

  const removeEntryFromState = useCallback((id: string) => {
    setEntries((currentEntries) => currentEntries.filter((entry) => entry.id !== id));
    setExpandedId((currentExpandedId) => (currentExpandedId === id ? null : currentExpandedId));
  }, []);

  const load = useCallback(async (reportFailure = false) => {
    // A slower search must not replace the cards shown for a newer filter.
    const loadId = ++latestLoad.current;
    setLoading(true);
    try {
      const params: Record<string, string> = { ...filters };
      const [entriesData, statsData] = await Promise.all([
        inventoryApi.list(params),
        inventoryApi.stats(),
      ]);
      if (loadId !== latestLoad.current) return;
      setEntries(entriesData);
      setStats(statsData);
    } catch (err) {
      if (loadId !== latestLoad.current) return;
      setEntries([]);
      setError(inventoryError(err, "Failed to load inventory"));
      if (reportFailure) throw err;
    } finally {
      if (loadId === latestLoad.current) setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    load();
  }, [load]);

  const handleUpdate = async (
    id: string,
    data: { quantity?: number; foilQuantity?: number; holofoilQuantity?: number }
  ) => {
    setError(null);
    try {
      const updatedEntry = await inventoryApi.update(id, data);
      replaceEntry(updatedEntry);
      void refreshStats();
    } catch (err) {
      setError(inventoryError(err, "Failed to update inventory"));
    }
  };

  const handleGridQuantityChange = async (
    card: Card,
    variant: InventoryVariant,
    delta: 1 | -1,
    absoluteCount?: number
  ) => {
    const entry = entryByCardId.get(card.id);
    if (!entry) return;

    setError(null);
    const keys = ["normal", "foil", "holofoil"].map((v) => `${card.id}:${v}`);
    setUpdatingQuantityKeys((prev) => new Set([...prev, ...keys]));

    const next = {
      quantity: entry.quantity,
      foilQuantity: entry.foilQuantity,
      holofoilQuantity: entry.holofoilQuantity,
    };

    if (variant === "normal") next.quantity = absoluteCount ?? Math.max(0, next.quantity + delta);
    if (variant === "foil") next.foilQuantity = absoluteCount ?? Math.max(0, next.foilQuantity + delta);
    if (variant === "holofoil") next.holofoilQuantity = absoluteCount ?? Math.max(0, next.holofoilQuantity + delta);

    try {
      if (totalInventoryCount(next) === 0) {
        await inventoryApi.remove(entry.entryId);
        removeEntryFromState(entry.entryId);
      } else {
        const updatedEntry = await inventoryApi.update(entry.entryId, next);
        replaceEntry(updatedEntry);
      }
      void refreshStats();
    } catch (err) {
      setError(inventoryError(err, "Failed to update inventory"));
    } finally {
      setUpdatingQuantityKeys((prev) => {
        const updated = new Set(prev);
        keys.forEach((key) => updated.delete(key));
        return updated;
      });
    }
  };

  const handleRemove = async (id: string) => {
    setError(null);
    try {
      await inventoryApi.remove(id);
      removeEntryFromState(id);
      void refreshStats();
    } catch (err) {
      setError(inventoryError(err, "Failed to remove card"));
    }
  };

  const handleSelectCard = (card: Card) => {
    const params = new URLSearchParams(searchParams);
    params.set("card", card.id);
    setSearchParams(params);
  };

  const handleCloseDetail = () => {
    const params = new URLSearchParams(searchParams);
    params.delete("card");
    setSearchParams(params, { replace: true });
  };

  const handleTabChange = (tab: InventoryTab) => {
    if (tab === activeTab && !searchParams.has("tab")) return;
    const params = new URLSearchParams(searchParams);
    params.set("tab", tab);
    setSearchParams(params);
  };

  return (
    <div>
      <div className="px-3 pt-3"><Link to="/collector" className="inline-block rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-black">Collector workspace · Analytics, goals & bulk edit</Link></div>
      <InventoryTabs activeTab={activeTab} onTabChange={handleTabChange} showActivity />
      {error && <div role="alert" className="m-3 rounded border border-red-900 bg-red-950/40 p-3 text-red-300">{error}<button type="button" className="ml-3 underline" onClick={() => setError(null)}>Dismiss</button></div>}

      {activeTab === "activity" ? (
        <InventoryActivity onChanged={() => load(true)} onCard={(id) => {
          const params = new URLSearchParams(searchParams); params.set("card", id); setSearchParams(params);
        }} />
      ) : activeTab === "stats" ? (
        stats ? (
          <CollectionStatsPanel stats={stats} />
        ) : (
          <div className="text-center text-gray-500 py-12">Loading...</div>
        )
      ) : (
        <InventoryCollectionView
          title="My Collection"
          entries={entries}
          filters={filters}
          onFiltersChange={next => {
            setLoading(true);
            setFilters(next);
          }}
          loading={loading}
          emptyMessage="No cards in your inventory yet. Add cards from the database."
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          capabilities={inventoryCapabilities}
          onSelectCard={handleSelectCard}
          onExportCsv={exportCsv}
          exporting={exporting}
          exportError={exportError}
          onWipeInventory={() => setWipeConfirmOpen(true)}
          onQuantityChange={handleGridQuantityChange}
          onQuantitySet={(card, variant, count) => handleGridQuantityChange(card, variant, 1, count)}
          updatingQuantityKeys={updatingQuantityKeys}
          expandedId={expandedId}
          onExpandedIdChange={setExpandedId}
          onUpdateEntry={handleUpdate}
          onRemoveEntry={handleRemove}
        />
      )}

      {(activeTab === "collection" || activeTab === "activity") && detailCard && (
        <CardDetail
          card={detailCard}
          onClose={handleCloseDetail}
          currentQuantity={entryByCardId.get(detailCard.id)}
          personalResearch
        />
      )}

      {wipeConfirmOpen && <BulkInventoryPreview action="WIPE" onClose={() => setWipeConfirmOpen(false)} onCommitted={async () => { setExpandedId(null); await load(true); }} />}
    </div>
  );
}
