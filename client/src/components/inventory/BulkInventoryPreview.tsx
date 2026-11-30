import { useCallback, useEffect, useRef, useState } from "react";
import { inventory } from "../../services/api";
import type { InventoryBulkAction, InventoryPreview } from "../../types/inventoryHistory";
import InventoryDialog from "./InventoryDialog";
import { InventoryChanges, InventoryCounts, InventoryItems, InventoryPager, inventoryError, uncertainMutation } from "./InventoryChanges";

export default function BulkInventoryPreview({ action, onClose, onCommitted }: {
  action: InventoryBulkAction; onClose: () => void; onCommitted: () => Promise<void> | void;
}) {
  const [preview, setPreview] = useState<InventoryPreview | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [stale, setStale] = useState(false);
  const [done, setDone] = useState(false);
  const [now, setNow] = useState(Date.now());
  const inFlight = useRef(false);
  const expired = !!preview && now >= Date.parse(preview.expiresAt);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(null);
    try { setPreview(await inventory.createPreview(action)); setStale(false); }
    catch (err) { setError(inventoryError(err, "Failed to load preview")); }
    finally { inFlight.current = false; setBusy(false); }
  }, [action]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const success = async () => {
    setDone(true); setUncertain(false); setError(null);
    try { await onCommitted(); }
    catch (err) { setError(`Action completed, but refresh failed: ${inventoryError(err, "Reload your collection")}`); }
  };

  const loadPage = async (page: number) => {
    if (!preview || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const next = await inventory.preview(preview.id, page);
      setPreview(next);
      if (next.committed) await success();
    } catch (err) { setError(inventoryError(err, "Failed to load preview items")); }
    finally { inFlight.current = false; setBusy(false); }
  };

  const commit = async () => {
    if (!preview || inFlight.current || done || (!uncertain && (!preview.canExecute || expired || stale))) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await inventory.commitPreview(preview.id); await success(); }
    catch (err) {
      if (uncertainMutation(err)) {
        setUncertain(true);
        setError(`Outcome unknown. ${inventoryError(err, "Connection interrupted")} Reconcile or retry this same preview; do not start another action.`);
      } else {
        setUncertain(false);
        setStale(true);
        setError(inventoryError(err, "Preview cannot be committed. Refresh and review it again."));
      }
    } finally { inFlight.current = false; setBusy(false); }
  };

  return <InventoryDialog title={action === "WIPE" ? "Wipe entire collection?" : "Remove Extras preview"} onClose={onClose} locked={busy || uncertain}>
    <div className="space-y-4">
      <p className="text-sm text-gray-300">Server preview for your whole collection, not just visible or filtered cards. Listed and reserved copies are protected. Nothing is changed until you confirm.</p>
      {busy && <p role="status">Loading…</p>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {done ? <p role="status" className="text-emerald-300">Bulk action completed.</p> : preview && <>
        <p><strong>{preview.changedCards} affected cards</strong></p>
        <p className="text-sm">Copies to remove: <InventoryCounts counts={preview.removedCounts} /></p>
        <InventoryChanges before={preview.beforeTotals} after={preview.afterTotals} />
        <p className="text-xs text-gray-400">Expires: {new Date(preview.expiresAt).toLocaleString()}</p>
        {!preview.canExecute && <p role="alert" className="text-amber-300">{preview.blockedReason || "This action is blocked by current inventory commitments."}</p>}
        {expired && <p role="alert" className="text-amber-300">Preview expired. Refresh and review before confirming.</p>}
        <InventoryItems items={preview.items} />
        <InventoryPager pagination={preview.pagination} onPage={loadPage} disabled={busy} label="Preview cards" />
      </>}
      <div className="flex flex-wrap justify-end gap-3">
        {done ? <button type="button" onClick={onClose} className="rounded bg-gray-800 px-4 py-2">Done</button> : <>
          <button type="button" disabled={busy || uncertain} onClick={onClose} className="rounded bg-gray-800 px-4 py-2 disabled:opacity-50">Cancel</button>
          {uncertain ? <button type="button" disabled={busy} onClick={() => loadPage(preview?.pagination.page || 1)} className="rounded bg-gray-800 px-4 py-2">Reconcile outcome</button>
            : <button type="button" disabled={busy} onClick={refresh} className="rounded bg-gray-800 px-4 py-2">Refresh preview</button>}
          <button type="button" disabled={busy || !preview || (!uncertain && (!preview.canExecute || expired || stale))} onClick={commit} className="rounded bg-red-700 px-4 py-2 font-medium disabled:opacity-50">
            {uncertain ? "Retry same preview" : action === "WIPE" ? "Confirm wipe" : "Confirm Remove Extras"}
          </button>
        </>}
      </div>
      <p className="text-xs text-gray-400">A successful change is recorded in Activity. Undo is only available for the latest safe manual change; no chained undo.</p>
    </div>
  </InventoryDialog>;
}
