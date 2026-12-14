import { useEffect, useRef, useState } from "react";
import type { Card } from "../../types";
import { RARITY_ORDER } from "../../utils/rarityOrder";
import { minimumSgdCents, starterSellingRules, type SellingRule, type SellingRuleSettings } from "../../utils/sellingPrices";
import { SellingPriceComparison } from "./SellingPriceComparison";

export const sellingButtonClass = "rounded bg-gray-800 px-3 py-1.5 text-sm hover:bg-gray-700 disabled:opacity-50";
const fieldClass = "block w-full min-w-0 rounded border border-gray-700 bg-gray-950 p-1.5 text-gray-100";
type RuleDraft = Omit<SellingRule, "minimumSgd" | "multiplier"> & { key: number; minimumSgd: string; multiplier: string };
const newRule: SellingRule = { rarity: null, playable: null, multiplier: 1, minimumSgd: 0 };
const toDraft = (rule: SellingRule, key: number): RuleDraft => ({ ...rule, key, multiplier: String(rule.multiplier), minimumSgd: String(rule.minimumSgd) });

export function SellingPriceRuleEditor({ settings, cards, playableIds, saving, saveError, onSave, onCancel }: {
  settings: SellingRuleSettings;
  cards: Card[];
  playableIds: Set<string>;
  saving: boolean;
  saveError: string;
  onSave: (settings: SellingRuleSettings) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = dialog.current!;
    const previous = document.body.style.overflow;
    modal.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      modal.close();
      document.body.style.overflow = previous;
    };
  }, []);
  const [rows, setRows] = useState(() => settings.rules.map(toDraft));
  const key = useRef(rows.length);
  const [mode, setMode] = useState(settings.currencyMode);
  const [code, setCode] = useState(settings.currencyCode ?? "");
  const [customRate, setCustomRate] = useState(settings.currencyMode === "custom" ? String(settings.fxRate) : "");
  const [rate, setRate] = useState(settings.currencyMode === "fx" ? String(settings.fxRate) : "");
  const [previewId, setPreviewId] = useState("");
  const [previewPlayable, setPreviewPlayable] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const sample = cards.find(card => card.id === previewId) ?? cards[0];
  const custom = mode === "custom";
  const validCode = /^[A-Z]{3}$/.test(code);
  const currency = custom ? (validCode ? code : "") : "SGD";
  const fxRate = mode === "direct" ? null : Number(custom ? customRate : rate);
  const validFx = (!custom || validCode) && (fxRate === null || (fxRate >= 0.000001 && fxRate <= (custom ? 1_000_000_000 : 1000)));
  const invalidMinimum = (row: RuleDraft) => minimumSgdCents(row.minimumSgd) === null;
  const validRow = (row: RuleDraft) => Boolean(row.multiplier &&
    Number(row.multiplier) >= 0 && Number(row.multiplier) <= 1000 && !invalidMinimum(row));
  const parsedRule = ({ rarity, playable, multiplier, minimumSgd }: RuleDraft): SellingRule =>
    ({ rarity: rarity?.trim() || null, playable, multiplier: Number(multiplier), minimumSgd: Number(minimumSgd) });
  const draft = { currencyMode: mode, currencyCode: custom ? code : null, fxRate, rules: rows.filter(validRow).map(parsedRule) };
  const update = (index: number, fields: Partial<RuleDraft>) => setRows(rows.map((row, i) => i === index ? { ...row, ...fields } : row));
  const move = (index: number, by: -1 | 1) => {
    const next = [...rows];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setRows(next);
  };
  return (
    <dialog ref={dialog} aria-labelledby="selling-title" aria-modal="true"
      onCancel={event => { event.preventDefault(); if (!saving) onCancel(); }}
      className="m-auto w-[min(60rem,95vw)] max-w-none rounded-2xl border border-gray-700 bg-gray-900 p-0 text-gray-100 shadow-2xl backdrop:bg-black/75">
    <form aria-label="Selling price rules" className="flex max-h-[88dvh] flex-col" onSubmit={event => {
      event.preventDefault();
      if (rows.some(invalidMinimum)) { setError("Enter each minimum in whole cents, from 0 to 1,000,000."); return; }
      if (!validFx || !rows.every(validRow)) { setError("Check your currency settings and complete each rule before saving."); return; }
      setError("");
      onSave(draft);
    }}>
      <header className="flex items-center justify-between gap-3 border-b border-gray-700 px-4 py-3 sm:px-6">
        <h2 id="selling-title" className="text-lg font-semibold">Selling price rules</h2>
        <button type="button" className={sellingButtonClass} aria-label="Close dialog" disabled={saving} onClick={onCancel}>✕</button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-6">
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <p className="text-xs text-gray-300">Rules run from top to bottom. The first match sets the price for each finish.</p>
        {settings.rules.some(rule => rule.finish) && <p className="text-sm text-amber-200">Saving will apply previously finish-specific rules to all finishes. Review their order before saving.</p>}
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label>Currency mode
            <select className={fieldClass} value={mode} onChange={event => setMode(event.target.value as SellingRuleSettings["currencyMode"])}>
              <option value="direct">SGD · use the USD number</option>
              <option value="fx">SGD · use my exchange rate</option>
              <option value="custom">Custom currency</option>
            </select>
          </label>
          {custom && <>
            <label className="w-32">Currency code
              <input className={fieldClass} required pattern="[A-Z]{3}" maxLength={3} placeholder="MYR"
                title="Enter a three-letter currency code" autoComplete="off" value={code}
                onChange={event => setCode(event.target.value.trim().toUpperCase())} />
            </label>
            <label className="w-44">Conversion rate
              <input className={fieldClass} type="number" inputMode="decimal" required min="0.000001"
                max="1000000000" step="any" placeholder="4.50" value={customRate} aria-describedby="selling-rate-help"
                onChange={event => setCustomRate(event.target.value)} />
            </label>
            <p id="selling-rate-help" className="w-full text-xs text-gray-300" aria-live="polite">
              {validFx ? `1 USD = ${customRate} ${code}` : "Enter the amount of your currency equal to 1 USD."}
              {" "}Conversion happens before the multiplier. Minimums are in the selected currency.
            </p>
          </>}
          {mode === "fx" && <label>SGD per USD
            <input className={fieldClass} type="number" required min="0.000001" max="1000" step="any" value={rate} onChange={event => setRate(event.target.value)} />
          </label>}
        </div>
        <datalist id="selling-rule-rarities">
          {[...new Set([...RARITY_ORDER, "Promo", ...cards.map(card => card.rarity)])].map(rarity => <option key={rarity} value={rarity} />)}
        </datalist>
        <ol className="space-y-2 text-sm">
          {rows.map((row, i) => (
            <li key={row.key} className="rounded-xl border border-gray-700 bg-gray-950/60 p-3">
              <fieldset className="min-w-0">
                <legend className="mb-2 text-xs font-semibold text-amber-300">Rule {i + 1}</legend>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 [&>label]:min-w-0">
                  <label>Rarity<input className={fieldClass} list="selling-rule-rarities" placeholder="Any rarity" maxLength={80} value={row.rarity ?? ""} onChange={event => update(i, { rarity: event.target.value || null })} /></label>
                  <label>Playable tag<select className={fieldClass} value={row.playable === null ? "" : String(row.playable)} onChange={event => update(i, { playable: event.target.value === "" ? null : event.target.value === "true" })}>
                    <option value="">Any tag</option><option value="true">Tagged Playable</option><option value="false">Not tagged</option>
                  </select></label>
                  <label>Multiplier<input className={fieldClass} type="number" min="0" max="1000" step="any" required value={row.multiplier} onChange={event => update(i, { multiplier: event.target.value })} /></label>
                  <label>Minimum{currency && ` ${currency}`}<input className={fieldClass} type="number" min="0" max="1000000" step="0.01" required value={row.minimumSgd} aria-invalid={invalidMinimum(row)} onChange={event => update(i, { minimumSgd: event.target.value })} />
                    {invalidMinimum(row) && <span className="text-xs text-red-300">Use whole cents (e.g. 1.01).</span>}
                  </label>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button className={sellingButtonClass} type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move rule ${i + 1} up`}>↑</button>
                  <button className={sellingButtonClass} type="button" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Move rule ${i + 1} down`}>↓</button>
                  <button className={sellingButtonClass} type="button" onClick={() => setRows(rows.filter((_, index) => index !== i))} aria-label={`Remove rule ${i + 1}`}>Remove</button>
                </div>
              </fieldset>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <button className={sellingButtonClass} type="button" disabled={rows.length >= 100} onClick={() => setRows([...rows, toDraft(newRule, key.current++)])}>Add rule</button>
          <button className={sellingButtonClass} type="button" onClick={() => setRows(starterSellingRules().map(rule => toDraft(rule, key.current++)))}>Load optional preset</button>
          <span className="text-xs text-gray-400">Loading the preset replaces this draft only.</span>
        </div>
        {sample && (
          <section aria-label="Draft price preview" className="rounded-xl border border-gray-700 bg-gray-950/50 p-3 text-sm">
            <label>Preview card<select value={sample.id} onChange={event => { setPreviewId(event.target.value); setPreviewPlayable(null); }} className={fieldClass}>
              {cards.map(card => <option value={card.id} key={card.id}>{card.name}{card.subtitle ? ` — ${card.subtitle}` : ""} · {card.setCode} #{card.cardNumber}</option>)}
            </select></label>
            <label className="my-2 flex items-center gap-2"><input type="checkbox" checked={previewPlayable ?? playableIds.has(sample.id)} onChange={event => setPreviewPlayable(event.target.checked)} />Preview as Playable (does not tag)</label>
            {validFx && rows.every(validRow) ? <SellingPriceComparison card={sample} settings={draft} playable={previewPlayable ?? playableIds.has(sample.id)} /> : <p className="text-gray-400">Complete the draft fields to preview.</p>}
          </section>
        )}
      </fieldset>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-700 px-4 py-3 sm:px-6">
        {(error || saveError) && <p role="alert" className="mr-auto text-sm text-red-300">{error || saveError}</p>}
        <button type="button" disabled={saving} className={sellingButtonClass} onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={saving} className="rounded bg-amber-400 px-4 py-2 text-sm font-semibold text-gray-950 hover:bg-amber-300 disabled:opacity-50">{saving ? "Saving…" : "Save rules"}</button>
      </footer>
    </form>
    </dialog>
  );
}
