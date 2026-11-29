import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { inventory } from "../../services/api";
import type { InventoryActivityDetail, InventoryActivityFilters, InventoryActivityResponse, InventoryOperation, InventoryOperationSource, InventoryOperationType } from "../../types/inventoryHistory";
import InventoryDialog from "./InventoryDialog";
import { InventoryChanges, InventoryItems, InventoryPager, inventoryError, uncertainMutation } from "./InventoryChanges";

function OperationDetails({ id, onCard }: { id: string; onCard: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InventoryActivityDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true); setError(null);
    inventory.activityDetail(id, page).then((result) => { if (live) setData(result); })
      .catch((err) => { if (live) setError(inventoryError(err, "Failed to load card changes")); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [id, page, retry]);
  return <div className="mt-3 border-t border-gray-800 pt-3">
    {loading ? <p role="status">Loading card changes…</p> : error ? <div><p role="alert">{error}</p><button type="button" onClick={() => setRetry((n) => n + 1)}>Retry details</button></div> : data && <>
      <InventoryItems items={data.items} onCard={onCard} />
      <InventoryPager label="Operation cards" pagination={data.pagination} onPage={setPage} />
    </>}
  </div>;
}

export default function InventoryActivity({ onCard, onChanged }: { onCard: (id: string) => void; onChanged: () => Promise<void> | void }) {
  const [params, setParams] = useSearchParams();
  const type = params.get("activityType") || "";
  const source = params.get("activitySource") || "";
  const search = params.get("activitySearch") || "";
  const from = params.get("activityFrom") || "";
  const to = params.get("activityTo") || "";
  const pageParam = Number(params.get("activityPage"));
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const [data, setData] = useState<InventoryActivityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<InventoryOperation | null>(null);
  const [pending, setPending] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [undoBlocked, setUndoBlocked] = useState(false);
  const mutationLock = useRef(false);

  useEffect(() => {
    let live = true;
    setLoading(true); setError(null);
    const filters: InventoryActivityFilters = { type: type as InventoryOperationType || undefined, source: source as InventoryOperationSource || undefined, search, from, to, page, limit: 20 };
    inventory.activity(filters).then((result) => { if (live) setData(result); })
      .catch((err) => { if (live) setError(inventoryError(err, "Failed to load activity")); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [type, source, search, from, to, page, refresh]);

  const filter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "activityPage") next.delete("activityPage");
    setParams(next, { replace: true });
  };

  const undo = async () => {
    if (!target || mutationLock.current || undoBlocked) return;
    mutationLock.current = true; setPending(true); setUndoError(null);
    try {
      await inventory.undo(target.id);
      setTarget(null); setUnknown(false);
      setNotice("Undo completed. This inverse operation cannot itself be undone.");
      setRefresh((n) => n + 1);
      try { await onChanged(); } catch (err) { setNotice(`Undo completed, but inventory refresh failed: ${inventoryError(err, "Reload your collection")}`); }
    } catch (err) {
      const uncertain = uncertainMutation(err);
      setUnknown(uncertain); setUndoBlocked(!uncertain);
      setUndoError(uncertain ? `Outcome unknown. Retry this same operation safely. ${inventoryError(err, "Connection interrupted")}` : inventoryError(err, "Undo is no longer available. Refresh Activity."));
      if (!uncertain) setRefresh((n) => n + 1);
    } finally { mutationLock.current = false; setPending(false); }
  };

  return <section className="space-y-4 p-3 sm:p-4" aria-label="Inventory Activity">
    <h1 className="text-xl font-semibold">Activity</h1>
    <p className="text-sm text-gray-400">Activity is recorded from this update onward. Earlier holdings have no backfilled history. Only the latest safe manual change can be undone, once; completed trades cannot be reversed here.</p>
    {data?.recordingStartedAt && <p className="text-sm text-gray-400">Recording started: {new Date(data.recordingStartedAt).toLocaleString()}</p>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <label className="text-sm">Type<select aria-label="Activity type" value={type} onChange={(e) => filter("activityType", e.target.value)} className="mt-1 block w-full rounded border border-gray-700 bg-gray-900 p-2">
        <option value="">All types</option>{["ADD", "UPDATE", "REMOVE", "TRIM", "WIPE", "SALE", "PURCHASE", "UNDO"].map((v) => <option key={v}>{v}</option>)}
      </select></label>
      <label className="text-sm">Source<select aria-label="Activity source" value={source} onChange={(e) => filter("activitySource", e.target.value)} className="mt-1 block w-full rounded border border-gray-700 bg-gray-900 p-2">
        <option value="">All sources</option>{["MANUAL", "MARKETPLACE", "SYSTEM"].map((v) => <option key={v}>{v}</option>)}
      </select></label>
      <label className="text-sm">Card search<input value={search} onChange={(e) => filter("activitySearch", e.target.value)} className="mt-1 block w-full rounded border border-gray-700 bg-gray-900 p-2" /></label>
      <label className="min-w-0 text-sm">From (UTC)<input type="date" value={from} onChange={(e) => filter("activityFrom", e.target.value)} className="mt-1 block w-full min-w-0 rounded border border-gray-700 bg-gray-900 p-2" /></label>
      <label className="min-w-0 text-sm">To (UTC)<input type="date" value={to} onChange={(e) => filter("activityTo", e.target.value)} className="mt-1 block w-full min-w-0 rounded border border-gray-700 bg-gray-900 p-2" /></label>
    </div>
    <button type="button" disabled={loading} onClick={() => setRefresh((n) => n + 1)} className="rounded bg-gray-800 px-3 py-2 disabled:opacity-50">Refresh Activity</button>
    {notice && <p role="status" className="text-emerald-300">{notice}</p>}
    {loading ? <p role="status">Loading activity…</p> : error ? <p role="alert" className="text-red-300">{error}</p> : data && <>
      {data.operations.length === 0 && <p>No activity matches these filters.</p>}
      <ul className="space-y-3">{data.operations.map((operation) => {
        const supported = operation.source === "MANUAL" && !["SALE", "PURCHASE", "UNDO"].includes(operation.type);
        const eligible = operation.undoable && supported && operation.revision === data.currentRevision && !operation.undoOfId;
        const reason = operation.undoBlockedReason || (!supported ? "This operation cannot be undone." : "Only the latest safe manual change can be undone, once.");
        return <li key={operation.id} className="min-w-0 rounded-lg border border-gray-800 bg-gray-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">{operation.type} · {operation.changedCards} cards</h2>
            <time dateTime={operation.createdAt} className="text-sm text-gray-400">{new Date(operation.createdAt).toLocaleString()}</time>
          </div>
          <p className="my-2 text-sm text-gray-300">{operation.actorLabel} · {operation.source}</p>
          <p className="break-all text-xs text-gray-500">Operation: {operation.id}{operation.undoOfId && ` · Undo of: ${operation.undoOfId}`}</p>
          {operation.transactionId && <Link to="/marketplace/transactions" className="my-2 block break-all text-sm text-amber-300 underline">View transaction {operation.transactionId}</Link>}
          <div className="my-3"><InventoryChanges before={operation.beforeTotals} after={operation.afterTotals} delta={operation.deltaTotals} /></div>
          <div className="flex flex-wrap gap-3">
            <button type="button" aria-expanded={expanded.has(operation.id)} onClick={() => setExpanded((old) => { const next = new Set(old); if (next.has(operation.id)) next.delete(operation.id); else next.add(operation.id); return next; })} className="rounded bg-gray-800 px-3 py-2">{expanded.has(operation.id) ? "Hide card changes" : "Show card changes"}</button>
            <button type="button" disabled={!eligible} onClick={() => { setTarget(operation); setUndoError(null); setUnknown(false); setUndoBlocked(false); }} className="rounded bg-amber-600 px-3 py-2 disabled:opacity-40">Undo</button>
          </div>
          {!eligible && <p className="mt-2 text-sm text-gray-400">{reason}</p>}
          {expanded.has(operation.id) && <OperationDetails id={operation.id} onCard={onCard} />}
        </li>;
      })}</ul>
      <InventoryPager label="Activity pages" pagination={data.pagination} onPage={(next) => filter("activityPage", String(next))} />
    </>}
    {target && <InventoryDialog title="Undo inventory change?" onClose={() => setTarget(null)} locked={pending || unknown}>
      <div className="space-y-4">
        <p>Restore quantities before this {target.type} operation? Current listing and reservation safety will be checked again. This is one-step undo, not redo.</p>
        <InventoryChanges before={target.afterTotals} after={target.beforeTotals} />
        {undoError && <p role="alert" className="text-red-300">{undoError}</p>}
        {pending && <p role="status">Undo pending…</p>}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" disabled={pending || unknown} onClick={() => setTarget(null)} className="rounded bg-gray-800 px-4 py-2">Cancel</button>
          <button type="button" disabled={pending || undoBlocked} onClick={undo} className="rounded bg-amber-600 px-4 py-2 disabled:opacity-50">{unknown ? "Retry same undo" : "Confirm undo"}</button>
        </div>
      </div>
    </InventoryDialog>}
  </section>;
}
