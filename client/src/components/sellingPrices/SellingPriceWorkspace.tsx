import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { sellingPrices } from "../../services/api";
import type { AuthSession } from "../../services/authSession";
import type { Card } from "../../types";
import type { SellingPriceSettings, SellingRuleSettings } from "../../utils/sellingPrices";
import { SellingPriceComparison } from "./SellingPriceComparison";
import { sellingButtonClass, SellingPriceRuleEditor } from "./SellingPriceRuleEditor";

const maxSelection = 200;
const cardName = (card: Card) => [card.name, card.subtitle].filter(Boolean).join(" — ");
const selectionLabel = (card: Card) => [cardName(card), card.setName, card.cardNumber].filter(Boolean).join(" · ");

type Workspace = ReturnType<typeof useWorkspaceState>;
const SellingPriceContext = createContext<Workspace | null>(null);

function useWorkspaceState(session: AuthSession | null) {
  const [settings, setSettings] = useState<SellingPriceSettings | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [tagging, setTagging] = useState(false);
  const [selected, setSelected] = useState(new Map<string, string>());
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

  function toggleTagging() {
    setTagging(!tagging);
    setSelected(new Map());
    setNotice("");
  }

  function selectCard(card: Card) {
    setSelected(previous => {
      const next = new Map(previous);
      if (!next.delete(card.id) && next.size < maxSelection) next.set(card.id, selectionLabel(card));
      return next;
    });
  }

  function setPlayable(cardIds: string[], playable: boolean) {
    return write((session, signal) => sellingPrices.setPlayable(cardIds, playable, session, signal), saved => {
      setSettings(current => {
        if (!current) return current;
        const ids = new Set(current.playableCardIds);
        for (const id of saved.cardIds) {
          if (saved.playable) ids.add(id);
          else ids.delete(id);
        }
        return { ...current, playableCardIds: [...ids] };
      });
      setSelected(new Map());
      setNotice(`${saved.cardIds.length} ${saved.cardIds.length === 1 ? "card" : "cards"} ${saved.playable ? "marked Playable" : "untagged"}.`);
    });
  }

  return { settings, editorOpen, setEditorOpen: (open: boolean) => {
    setError("");
    setNotice("");
    setEditorOpen(open);
  }, tagging, selected, busy, error, notice, playableIds,
    retryLoad: () => { setError(""); setRetry(n => n + 1); }, setVisibility, saveRules, toggleTagging, selectCard, setPlayable };
}

// Key by session at the Database page boundary so no private state survives a transition.
export function SellingPriceWorkspace({ children, session }: { children: ReactNode; session: AuthSession | null }) {
  const state = useWorkspaceState(session);
  return <SellingPriceContext.Provider value={session ? state : null}>{children}</SellingPriceContext.Provider>;
}

export function useSellingPricesVisible() {
  return useContext(SellingPriceContext)?.settings?.show ?? false;
}

export function SellingPriceControls({ cards }: { cards: Card[] }) {
  const state = useContext(SellingPriceContext);
  if (!state) return null;
  const { settings, busy, error, notice, tagging, selected, editorOpen, playableIds } = state;
  return (
    <section aria-label="Private selling prices" className="my-3 rounded-lg border border-gray-800 p-2">
      {error && !editorOpen && <p role="alert" className="text-sm text-red-300">{error}</p>}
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
            <button className={sellingButtonClass} type="button" disabled={busy} aria-expanded={tagging} onClick={state.toggleTagging}>{tagging ? "Exit Playable selection" : "Manage Playable tags"}</button>
          </div>
          {tagging && <div className="mt-3 space-y-2 border-t border-gray-800 pt-2 text-sm">
            <p>Select up to {maxSelection} cards below, then review and apply the tag. Selection is kept when you filter.</p>
            <p className="max-h-24 overflow-auto break-words text-gray-300" aria-live="polite">{selected.size ? `${selected.size} selected: ${[...selected.values()].join(", ")}` : "No cards selected"}</p>
            <div className="flex flex-wrap gap-2">
              <button className={sellingButtonClass} type="button" disabled={busy || !selected.size} onClick={() => void state.setPlayable([...selected.keys()], true)}>Mark selected Playable</button>
              <button className={sellingButtonClass} type="button" disabled={busy || !selected.size} onClick={() => void state.setPlayable([...selected.keys()], false)}>Remove selected tags</button>
            </div>
          </div>}
          {editorOpen && <SellingPriceRuleEditor saveError={error} settings={settings} playableIds={playableIds} cards={cards} saving={busy} onSave={state.saveRules} onCancel={() => state.setEditorOpen(false)} />}
        </>
      )}
    </section>
  );
}

export function SellingPriceCard({ card, detail = false }: { card: Card; detail?: boolean }) {
  const state = useContext(SellingPriceContext);
  if (!state?.settings) return null;
  const { settings, playableIds, tagging, selected, busy } = state;
  const playable = playableIds.has(card.id);
  if (!detail && !settings.show && !tagging) return null;
  return (
    <div className="space-y-2 border-t border-gray-800 p-2">
      {(playable || tagging) && <p className="text-xs text-sky-300">{playable ? "Tagged Playable" : "Not tagged Playable"}</p>}
      {detail ? <button className={sellingButtonClass} type="button" disabled={busy} onClick={() => void state.setPlayable([card.id], !playable)}>{playable ? "Remove Playable tag" : "Mark Playable"}</button>
        : tagging && <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" aria-label={`Select ${selectionLabel(card)} for Playable tagging`} checked={selected.has(card.id)} disabled={busy || (selected.size >= maxSelection && !selected.has(card.id))} onChange={() => state.selectCard(card)} />Select for tagging
        </label>}
      {settings.show && <SellingPriceComparison card={card} settings={settings} playable={playable} />}
    </div>
  );
}
