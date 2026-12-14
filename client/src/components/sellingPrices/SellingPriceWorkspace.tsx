import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { sellingPrices } from "../../services/api";
import type { AuthSession } from "../../services/authSession";
import type { Card } from "../../types";
import InventoryDialog from "../inventory/InventoryDialog";
import type { PlayableSummary, SellingPriceSettings, SellingRuleSettings } from "../../utils/sellingPrices";
import { SellingPriceComparison } from "./SellingPriceComparison";
import { sellingButtonClass, SellingPriceRuleEditor } from "./SellingPriceRuleEditor";

const cardName = (card: Card) => [card.name, card.subtitle].filter(Boolean).join(" — ");
const selectionLabel = (card: Card) => [cardName(card), card.setName, card.cardNumber].filter(Boolean).join(" · ");

type Workspace = ReturnType<typeof useWorkspaceState>;
const SellingPriceContext = createContext<Workspace | null>(null);

function useWorkspaceState(session: AuthSession | null) {
  const [settings, setSettings] = useState<SellingPriceSettings | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const pendingWrite = useRef<AbortController | null>(null);
  const playableIds = useMemo(() => new Set(settings?.playableCardIds), [settings?.playableCardIds]);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    sellingPrices.get(controller.signal, session).then(value => {
      if (!controller.signal.aborted && session.isCurrent()) setSettings(value);
    }).catch(() => {
      if (!controller.signal.aborted && session.isCurrent()) setError("Could not load private selling prices.");
    });
    return () => controller.abort();
  }, [session, retry]);

  useEffect(() => () => pendingWrite.current?.abort(), [session]);

  async function write<T>(operation: (session: AuthSession, signal: AbortSignal) => Promise<T>, apply: (saved: T) => void) {
    if (!session?.isCurrent() || pendingWrite.current) return;
    const controller = new AbortController();
    pendingWrite.current = controller;
    const active = () => !controller.signal.aborted && session.isCurrent();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await operation(session, controller.signal);
      if (active()) apply(saved);
    } catch (err) {
      if (active()) setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      pendingWrite.current = null;
      if (active()) setBusy(false);
    }
  }

  function setVisibility(show: boolean) {
    return write((session, signal) => sellingPrices.setVisibility(show, session, signal), saved => {
      setSettings(current => current && { ...current, show: saved.show });
    });
  }

  function saveRules(draft: SellingRuleSettings) {
    return write((session, signal) => sellingPrices.saveRules(draft, session, signal), saved => {
      setSettings(current => current && { ...current, ...saved });
      setEditorOpen(false);
      setNotice("Selling price rules saved.");
    });
  }

  function updateStars({ playableCardIds, playableFamilyCount }: PlayableSummary) {
    setSettings(current => current && { ...current, playableCardIds, playableFamilyCount });
  }

  function toggleStar(card: Card) {
    const playable = !playableIds.has(card.id);
    return write((session, signal) => sellingPrices.setPlayable([card.id], playable, session, signal), updateStars);
  }

  function clearPlayables() {
    return write(sellingPrices.clearPlayables, saved => {
      updateStars(saved);
      setConfirmClear(false);
      setFilter("");
      setNotice("All Playable stars cleared.");
    });
  }

  return { settings, editorOpen, setEditorOpen: (open: boolean) => {
    setError("");
    setNotice("");
    setEditorOpen(open);
  }, filter, setFilter, confirmClear, setConfirmClear, busy, error, notice, playableIds,
    retryLoad: () => { setError(""); setRetry(n => n + 1); }, setVisibility, saveRules, toggleStar, clearPlayables };
}

// Key by session at the Database page boundary so no private state survives a transition.
export function SellingPriceWorkspace({ children, session }: { children: ReactNode; session: AuthSession | null }) {
  const state = useWorkspaceState(session);
  return <SellingPriceContext.Provider value={session ? state : null}>{children}</SellingPriceContext.Provider>;
}

export function useSellingPricesVisible() {
  return useContext(SellingPriceContext)?.settings?.show ?? false;
}

export function usePlayableFilter() {
  const state = useContext(SellingPriceContext);
  const filter = state?.filter ?? "";
  // Only reload paginated results after a tag edit when it affects membership.
  return { filter, membership: filter ? state?.playableIds : undefined };
}

export function SellingPriceControls({ cards }: { cards: Card[] }) {
  const state = useContext(SellingPriceContext);
  if (!state) return null;
  const { settings, busy, error, notice, confirmClear, editorOpen, playableIds } = state;
  const count = settings?.playableFamilyCount ?? 0;
  const totals = `${count} Playable${count === 1 ? "" : "s"} · ${playableIds.size} printing${playableIds.size === 1 ? "" : "s"}`;
  return (
    <section aria-label="Private selling prices" className="my-3 rounded-lg border border-gray-800 p-2">
      {error && !editorOpen && !confirmClear && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
      {!settings ? (
        error ? <button className={sellingButtonClass} type="button" onClick={state.retryLoad}>Retry selling prices</button> : <p className="text-xs text-gray-400">Loading private selling price settings…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 px-2 text-sm">
              <input type="checkbox" checked={settings.show} disabled={busy} onChange={event => void state.setVisibility(event.target.checked)} />Show my selling prices
            </label>
            <button className={sellingButtonClass} type="button" disabled={busy} aria-haspopup="dialog" onClick={() => state.setEditorOpen(true)}>Edit selling price rules</button>
            <div className="flex flex-wrap items-center gap-2 text-sm lg:ml-auto">
              <select aria-label="Playability" className="rounded border border-gray-700 bg-gray-900 px-2 py-2"
                value={state.filter} onChange={event => state.setFilter(event.target.value)}>
                <option value="">All cards</option>
                <option value="yes">Playable only</option>
                <option value="no">Non-playable only</option>
              </select>
              <span aria-live="polite" className="text-gray-300"><span aria-hidden="true" className="text-amber-400">★ </span>{totals}</span>
              <button type="button" disabled={busy || !count} aria-haspopup="dialog"
                className="rounded px-2 py-2 text-red-300 hover:bg-red-950 disabled:opacity-40"
                onClick={() => state.setConfirmClear(true)}>Clear all Playables</button>
            </div>
          </div>
          {confirmClear && <InventoryDialog title="Clear all Playables?" locked={busy} onClose={() => state.setConfirmClear(false)}>
            <p className="mb-2 font-medium text-amber-300">{totals}</p>
            <p>This removes every star from your account, including cards outside the current filters. Your inventory and selling rules stay unchanged.</p>
            {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className={sellingButtonClass} disabled={busy} onClick={() => state.setConfirmClear(false)}>Cancel</button>
              <button type="button" disabled={busy} className="rounded bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                onClick={() => void state.clearPlayables()}>Clear all stars</button>
            </div>
          </InventoryDialog>}
          {editorOpen && <SellingPriceRuleEditor saveError={error} settings={settings} playableIds={playableIds} cards={cards} saving={busy} onSave={state.saveRules} onCancel={() => state.setEditorOpen(false)} />}
        </>
      )}
    </section>
  );
}

export function SellingPriceCard({ card, detail = false }: { card: Card; detail?: boolean }) {
  const state = useContext(SellingPriceContext);
  if (!state?.settings) return null;
  const { settings, playableIds, busy } = state;
  const playable = playableIds.has(card.id);
  const action = playable ? "Unstar" : "Star";
  const label = `${action} all printings of ${selectionLabel(card)}`;
  return <>
    <button type="button" disabled={busy} aria-pressed={playable} aria-label={label} title={label}
      onClick={() => void state.toggleStar(card)}
      className={`inline-flex items-center justify-center gap-2 rounded-lg border shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 disabled:cursor-wait
        ${detail ? "px-3 py-2 text-sm" : "absolute left-1 top-1 z-10 h-10 w-10"}
        ${playable ? "border-amber-400/70 bg-gray-950 text-amber-400" : "border-gray-500 bg-gray-950/85 text-gray-200 hover:text-amber-300"}`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill={playable ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M12 2.5l2.94 6.1 6.76.94-4.9 4.78 1.16 6.72L12 17.86l-5.96 3.18 1.16-6.72-4.9-4.78 6.76-.94z" />
      </svg>
      {detail && (playable ? "Playable · Unstar all printings" : "Mark all printings Playable")}
    </button>
    {detail && state.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
    {settings.show && <div className="border-t border-gray-800 p-2">
      <SellingPriceComparison card={card} settings={settings} playable={playable} />
    </div>}
  </>;
}
