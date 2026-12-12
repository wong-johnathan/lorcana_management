import { useRef, useState } from "react";
import type { Card } from "../../types";
import { RARITY_ORDER } from "../../utils/rarityOrder";
import { minimumSgdCents, SELLING_FINISHES, starterSellingRules, type SellingRule, type SellingRuleSettings } from "../../utils/sellingPrices";
import { SellingPriceComparison } from "./SellingPriceComparison";

export const sellingButtonClass = "rounded bg-gray-800 px-3 py-1.5 text-sm hover:bg-gray-700 disabled:opacity-50";
const fieldClass = "block w-full rounded border border-gray-700 bg-gray-950 p-1.5 text-gray-100";
type RuleDraft = Omit<SellingRule, "minimumSgd" | "multiplier"> & { key: number; minimumSgd: string; multiplier: string };
const newRule: SellingRule = { name: "", rarity: null, finish: null, playable: null, multiplier: 1, minimumSgd: 0 };
const toDraft = (rule: SellingRule, key: number): RuleDraft => ({ ...rule, key, multiplier: String(rule.multiplier), minimumSgd: String(rule.minimumSgd) });

export function SellingPriceRuleEditor({ settings, cards, playableIds, saving, onSave, onCancel }: {
  settings: SellingRuleSettings;
  cards: Card[];
  playableIds: Set<string>;
  saving: boolean;
  onSave: (settings: SellingRuleSettings) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState(() => settings.rules.map(toDraft));
  const key = useRef(rows.length);
  const [mode, setMode] = useState(settings.currencyMode);
  const [rate, setRate] = useState(settings.fxRate?.toString() ?? "");
  const [previewId, setPreviewId] = useState("");
  const [previewPlayable, setPreviewPlayable] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const sample = cards.find(card => card.id === previewId) ?? cards[0];
  const fxRate = mode === "fx" ? Number(rate) : null;
  const validFx = fxRate === null || (fxRate >= 0.000001 && fxRate <= 1000);
  const invalidMinimum = (row: RuleDraft) => minimumSgdCents(row.minimumSgd) === null;
  const validRow = (row: RuleDraft) => Boolean(row.name.trim() && row.multiplier &&
    Number(row.multiplier) >= 0 && Number(row.multiplier) <= 1000 && !invalidMinimum(row));
  const parsedRule = ({ name, rarity, finish, playable, multiplier, minimumSgd }: RuleDraft): SellingRule =>
    ({ name: name.trim(), rarity: rarity?.trim() || null, finish, playable, multiplier: Number(multiplier), minimumSgd: Number(minimumSgd) });
  const draft = { currencyMode: mode, fxRate, rules: rows.filter(validRow).map(parsedRule) };
  const update = (index: number, fields: Partial<RuleDraft>) => setRows(rows.map((row, i) => i === index ? { ...row, ...fields } : row));
  const move = (index: number, by: -1 | 1) => {
    const next = [...rows];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setRows(next);
  };
  return (
    <form aria-label="Selling price rules" className="mt-3 rounded-lg border border-gray-700 p-3" onSubmit={event => {
      event.preventDefault();
      if (rows.some(invalidMinimum)) { setError("Enter each SGD minimum in whole cents, from S$0 to S$1,000,000."); return; }
      if (!validFx || !rows.every(validRow)) { setError("Enter a valid FX rate and complete each rule before saving."); return; }
      setError("");
      onSave(draft);
    }}>
      <fieldset disabled={saving} className="space-y-3">
        <legend className="font-semibold text-gray-100">Selling price rules</legend>
        <p className="text-xs text-gray-300">First matching rule wins. Blank rarity, Any finish, and Any tag match all. Suggestions never edit listings.</p>
        <div className="flex flex-wrap gap-3 text-sm">
          <label>Currency mode
            <select className={fieldClass} value={mode} onChange={event => setMode(event.target.value === "fx" ? "fx" : "direct")}>
              <option value="direct">Direct: reuse the USD number in SGD</option>
              <option value="fx">FX: multiply by my SGD-per-USD rate first</option>
            </select>
          </label>
          {mode === "fx" && <label>SGD per USD
            <input className={fieldClass} type="number" required min="0.000001" max="1000" step="any" value={rate} onChange={event => setRate(event.target.value)} />
          </label>}
        </div>
        <datalist id="selling-rule-rarities">
          {[...new Set([...RARITY_ORDER, "Promo", ...cards.map(card => card.rarity)])].map(rarity => <option key={rarity} value={rarity} />)}
        </datalist>
        <ol className="space-y-2 text-sm">
          {rows.map((row, i) => (
            <li key={row.key} className="rounded border border-gray-800 p-2">
              <fieldset>
                <legend className="text-xs font-semibold">Rule {i + 1}</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <label>Name<input className={fieldClass} required maxLength={80} value={row.name} onChange={event => update(i, { name: event.target.value })} /></label>
                  <label>Rarity<input className={fieldClass} list="selling-rule-rarities" placeholder="Any rarity" maxLength={80} value={row.rarity ?? ""} onChange={event => update(i, { rarity: event.target.value || null })} /></label>
                  <label>Finish<select className={fieldClass} value={row.finish ?? ""} onChange={event => update(i, { finish: (event.target.value || null) as SellingRule["finish"] })}>
                    <option value="">Any finish</option>
                    {Object.entries(SELLING_FINISHES).map(([finish, label]) => <option key={finish} value={finish}>{label}</option>)}
                  </select></label>
                  <label>Playable tag<select className={fieldClass} value={row.playable === null ? "" : String(row.playable)} onChange={event => update(i, { playable: event.target.value === "" ? null : event.target.value === "true" })}>
                    <option value="">Any tag</option><option value="true">Tagged Playable</option><option value="false">Not tagged</option>
                  </select></label>
                  <label>Multiplier<input className={fieldClass} type="number" min="0" max="1000" step="any" required value={row.multiplier} onChange={event => update(i, { multiplier: event.target.value })} /></label>
                  <label>Minimum SGD<input className={fieldClass} type="number" min="0" max="1000000" step="0.01" required value={row.minimumSgd} aria-invalid={invalidMinimum(row)} onChange={event => update(i, { minimumSgd: event.target.value })} />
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
          <section aria-label="Draft price preview" className="max-w-lg rounded border border-gray-800 p-2 text-sm">
            <label>Preview card<select value={sample.id} onChange={event => { setPreviewId(event.target.value); setPreviewPlayable(null); }} className={fieldClass}>
              {cards.map(card => <option value={card.id} key={card.id}>{card.name}{card.subtitle ? ` — ${card.subtitle}` : ""} · {card.setCode} #{card.cardNumber}</option>)}
            </select></label>
            <label className="my-2 flex items-center gap-2"><input type="checkbox" checked={previewPlayable ?? playableIds.has(sample.id)} onChange={event => setPreviewPlayable(event.target.checked)} />Preview as Playable (does not tag)</label>
            {validFx && rows.every(validRow) ? <SellingPriceComparison card={sample} settings={draft} playable={previewPlayable ?? playableIds.has(sample.id)} /> : <p className="text-gray-400">Complete the draft fields to preview.</p>}
          </section>
        )}
        {error && <p role="alert" className="text-red-300">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" className={sellingButtonClass}>{saving ? "Saving…" : "Save rules"}</button>
          <button type="button" className={sellingButtonClass} onClick={onCancel}>Cancel</button>
        </div>
      </fieldset>
    </form>
  );
}
