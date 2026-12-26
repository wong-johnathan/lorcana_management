import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useInventoryCsv } from "../hooks/useInventoryCsv";
import { useAuth } from "../context/AuthContext";
import { collector, inventory } from "../services/api";
import type { CollectorCard, CollectorData, CollectorHistory, CollectorLedger, CollectorPlan, CollectorRates } from "../types/collector";
import type { InventoryCountSet } from "../types";
import type { InventoryPreview } from "../types/inventoryHistory";
import { availableInventoryVariants, type InventoryVariant } from "../utils/cardVariants";
import { computeCollection, emptyPlan, importInventory, parseQuantity, variantFields, variantLabels, variants, zero, type BulkEdit } from "../utils/collector";
import { InventoryItems, InventoryPager } from "../components/inventory/InventoryChanges";

const button = "rounded-md bg-gray-800 px-3 py-2 text-sm hover:bg-gray-700 disabled:opacity-40";
const primary = "rounded-md bg-amber-500 px-3 py-2 text-sm font-semibold text-gray-950 disabled:opacity-40";
const input = "rounded border border-gray-700 bg-gray-950 p-2 text-sm text-gray-100";
const panel = "rounded-xl border border-gray-800 bg-gray-900 p-4";
const cell = "p-2 text-left border-b border-gray-800";
const tabs = ["Overview", "Completion", "Bulk edit", "Wishlist & costs", "Ledger"] as const;
const defaultTargets = { quantity: 1, foilQuantity: 1, holofoilQuantity: 1 };
type Money = (value: number | null) => string;
const name = (card: CollectorCard) => [card.name, card.subtitle].filter(Boolean).join(" – ");
const errorText = (e: unknown) => e instanceof Error ? e.message : "Request failed";
function loadTargets(key: string): InventoryCountSet {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && variants.every(v => Number.isInteger(value[variantFields[v]]) && value[variantFields[v]] >= 0 && value[variantFields[v]] <= 2147483647)) return value;
  } catch { /* default */ }
  return defaultTargets;
}
function CardLink({ card }: { card: CollectorCard }) {
  return <Link className="text-amber-300 hover:underline" to={`/database/${card.id}`}>{name(card)}<span className="block text-xs text-gray-400">{card.setName} · {card.cardNumber}</span></Link>;
}
function Summary({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  return <div className={panel}><p className="text-xs uppercase tracking-wide text-gray-400">{label}</p><p className="mt-2 text-2xl font-semibold text-amber-200">{value}</p>{detail && <p className="mt-1 text-xs text-gray-400">{detail}</p>}</div>;
}
export default function CollectorPage() {
  const { user } = useAuth();
  const storageKey = "collectorTargets:" + (user?.id ?? "");
  const [data, setData] = useState<CollectorData | null>(null);
  const [history, setHistory] = useState<CollectorHistory | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [rates, setRates] = useState<CollectorRates>({ rates: { USD: 1 }, date: null, stale: false });
  const [currency, setCurrency] = useState(() => localStorage.getItem("collectorCurrency") ?? "USD");
  const [params, setParams] = useSearchParams();
  const tab = tabs.find(t => t.toLowerCase() === params.get("section")) ?? "Overview";
  const setTab = (next: typeof tabs[number]) => setParams({ section: next.toLowerCase() });
  const [search, setSearch] = useState("");
  const [setFilter, setSetFilter] = useState("");
  const [rarity, setRarity] = useState("");
  const [page, setPage] = useState(1);
  const [targets, setTargets] = useState(defaultTargets);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = async () => {
    setLoading(true); setError("");
    try { setData(await collector.data()); }
    catch (e) { setError(errorText(e)); }
    finally { setLoading(false); }
  };
  const loadHistory = () => {
    setHistory(null); setHistoryError("");
    collector.history().then(setHistory).catch(e => setHistoryError(errorText(e)));
  };
  useEffect(() => {
    void load(); loadHistory();
    collector.rates().then(setRates).catch(() => setRates({ rates: { USD: 1 }, date: null, stale: true }));
    setTargets(loadTargets(storageKey));
  }, []);
  useEffect(() => { setPage(1); }, [search, setFilter, rarity, tab]);
  const result = useMemo(() => data ? computeCollection(data, targets) : null, [data, targets]);
  const actualCurrency = rates.rates[currency] ? currency : "USD";
  useEffect(() => {
    if (actualCurrency !== "USD" && rates.date) localStorage.setItem("collectorRateQuote", JSON.stringify({ currency: actualCurrency, usdRate: rates.rates[actualCurrency], date: rates.date }));
    else if (currency === "USD" || rates.stale) localStorage.removeItem("collectorRateQuote");
  }, [actualCurrency, rates, currency]);
  const money: Money = value => value === null ? "Unpriced" : new Intl.NumberFormat("en-SG", { style: "currency", currency: actualCurrency, currencyDisplay: "code" }).format(value * rates.rates[actualCurrency]);
  const filters = (card: CollectorCard) => (!setFilter || card.setName === setFilter) && (!rarity || card.rarity === rarity) && (!search || (name(card) + " " + card.cardNumber).toLowerCase().includes(search.toLowerCase()));
  function updateTargets(next: InventoryCountSet) {
    setTargets(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  }
  const updatePlan = (plan: CollectorPlan) => setData(old => old ? { ...old, plans: [...old.plans.filter(p => p.cardId !== plan.cardId || p.variant !== plan.variant), plan] } : old);
  if (!data || !result) return <div className="p-4">{loading ? "Loading collector workspace…" : <><p role="alert">{error}</p><button className={button} onClick={load}>Retry</button></>}</div>;
  const { rows, sets, total, unique } = result;
  const completion = sets.reduce((a, s) => ({ target: a.target + s.target, complete: a.complete + s.complete, cost: a.cost + s.missingCost, unpriced: a.unpriced + s.unpriced }), { target: 0, complete: 0, cost: 0, unpriced: 0 });
  return <div className="mx-auto w-full max-w-7xl space-y-4 p-3 md:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs uppercase tracking-widest text-amber-400">Your collecting hub</p><h1 className="text-3xl font-bold">Collector workspace</h1><p className="text-sm text-gray-400">Manage your cards, completion goals and collection performance.</p></div>
      <label className="text-sm">Display currency <select className={input} value={currency} onChange={e => { setCurrency(e.target.value); localStorage.setItem("collectorCurrency", e.target.value); }}>{["USD", "SGD", "EUR", "GBP"].map(c => <option key={c}>{c}</option>)}</select></label>
      <p className="w-full text-xs text-gray-400">Market prices and records are in USD. {rates.date ? `FX: Frankfurter, ${rates.date} · 1 USD = ${rates.rates[actualCurrency]} ${actualCurrency}${rates.stale ? " (stale)" : ""}` : "Exchange rates unavailable or loading; showing USD."} {actualCurrency !== currency && "Selected conversion unavailable."}</p>
    </header>
    <nav className="flex flex-wrap gap-2 border-b border-gray-800 pb-3" aria-label="Collector sections">{tabs.map(t => <button key={t} className={t === tab ? primary : button} onClick={() => setTab(t)} aria-pressed={t === tab}>{t}</button>)}</nav>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {tab === "Overview" && <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Summary label="Collection value" value={money(total.value)} detail={`${total.unpriced} copies without prices`} />
        <Summary label="Total copies" value={total.cards.toLocaleString()} detail={`${unique.toLocaleString()} unique cards`} />
        <Summary label="Surplus value" value={money(total.surplusValue)} detail="Priced copies beyond keep policy" />
        <Summary label="Completion" value={completion.target ? (100 * completion.complete / completion.target).toFixed(1) + "%" : "—"} detail={`${completion.complete.toLocaleString()} / ${completion.target.toLocaleString()} target copies`} />
        <Summary label="Cost basis" value={money(total.cost)} detail={`${total.costKnown} of ${total.cards} copies with recorded average cost`} />
        <Summary label="Unrealised P/L" value={money(total.profit)} detail={`Only holdings with known cost and price · ${total.profitUnknown} costed copies without price`} />
        <Summary label="Missing card cost" value={money(completion.cost)} detail={`${completion.unpriced} missing copies unpriced`} />
        <Summary label="Wishlist cost" value={money(rows.reduce((sum, r) => sum + Math.max(0, r.plan.desired - r.count) * (r.price ?? 0), 0))} detail="Priced outstanding desired copies" />
      </div>
      <HistoryPanel history={history} error={historyError} retry={loadHistory} money={money} />
      <div className="grid gap-3 md:grid-cols-2">
        <div className={panel}><h2 className="font-semibold">Most valuable owned cards</h2>{rows.filter(r => r.count > 0).sort((a,b) => b.value - a.value).slice(0, 10).map(r => <div key={r.card.id + r.variant} className="flex justify-between gap-2 border-b border-gray-800 py-2 text-sm"><CardLink card={r.card}/><span>{variantLabels[r.variant]} × {r.count} · {money(r.value)}</span></div>)}</div>
        <div className={panel}><h2 className="font-semibold">Collection value by set</h2>{[...sets].sort((a,b) => b.value - a.value).map(s => <div key={s.name} className="my-2 text-sm"><div className="flex justify-between"><span>{s.name}</span><span>{money(s.value)}</span></div><div className="h-2 rounded bg-gray-800"><div className="h-2 rounded bg-amber-500" style={{ width: `${total.value ? s.value / total.value * 100 : 0}%` }}/></div></div>)}</div>
      </div>
      <div className={panel}><h2 className="font-semibold">Sets closest to completion</h2>{sets.filter(s=>s.target>0&&s.complete<s.target).sort((a,b)=>b.complete/b.target-a.complete/a.target).slice(0,5).map(s=><div key={s.name} className="flex justify-between border-b border-gray-800 py-2 text-sm"><button className="text-amber-300 text-left" onClick={()=>{setSetFilter(s.name);setTab("Completion");}}>{s.name}</button><span>{(100*s.complete/s.target).toFixed(1)}% · {money(s.missingCost)} remaining</span></div>)}</div>
      <div className={panel}><h2 className="font-semibold">Recently recorded acquisitions</h2>{data.ledger.filter(e => e.kind === "BUY").slice(0, 5).map(e => <div key={e.id} className="flex justify-between border-b border-gray-800 py-2 text-sm"><span>{data.cards.find(c => c.id === e.cardId)?.name ?? e.cardId} · {variantLabels[e.variant]} × {e.quantity}</span><span>{money(e.unitUsd * e.quantity)} · {new Date(e.occurredAt).toLocaleDateString()}</span></div>)}{!data.ledger.some(e => e.kind === "BUY") && <p className="text-gray-400 text-sm mt-2">No purchases recorded. Use Ledger to record acquisitions.</p>}</div>
      {data.isOperator === true && <DataHealth onAccessRevoked={() => setData(old => old ? {...old,isOperator:false} : old)}/> }
      <div className={panel}><h2 className="font-semibold">Value by finish and rarity</h2><div className="grid grid-cols-1 gap-3 md:grid-cols-2">{[variants.map(v => ({ label: variantLabels[v], value: rows.filter(r => r.variant === v).reduce((s,r) => s+r.value,0) })), [...new Set(data.cards.map(c => c.rarity))].map(ra => ({ label: ra, value: rows.filter(r => r.card.rarity === ra).reduce((s,r) => s+r.value,0) }))].map((group,i) => <div key={i}>{group.map(g => <div key={g.label} className="flex justify-between border-b border-gray-800 p-2 text-sm"><span>{g.label}</span>{money(g.value)}</div>)}</div>)}</div></div>
    </>}
    {(tab === "Completion" || tab === "Bulk edit" || tab === "Wishlist & costs" || tab === "Ledger") && <div className="flex flex-wrap gap-2">
      <input aria-label="Search cards" placeholder="Search name or collector number" className={input + " flex-1"} value={search} onChange={e => setSearch(e.target.value)}/>
      <select aria-label="Filter set" className={input} value={setFilter} onChange={e => setSetFilter(e.target.value)}><option value="">All sets</option>{sets.map(s => <option key={s.name}>{s.name}</option>)}</select>
      <select aria-label="Filter rarity" className={input} value={rarity} onChange={e => setRarity(e.target.value)}><option value="">All rarities</option>{[...new Set(data.cards.map(c => c.rarity))].sort().map(r => <option key={r}>{r}</option>)}</select>
    </div>}
    {tab === "Completion" && <><div className={panel}><h2 className="font-semibold">Collection targets</h2><p className="text-sm text-gray-400">Separate from keep policy. Customize individual targets under Wishlist & costs.</p><div className="flex flex-wrap gap-2 py-3"><button className={button} onClick={() => updateTargets(defaultTargets)}>Every available variant</button><button className={button} onClick={() => updateTargets({ quantity: 4, foilQuantity: 0, holofoilQuantity: 0 })}>Normal playset</button><button className={button} onClick={() => updateTargets({ quantity: 1, foilQuantity: 0, holofoilQuantity: 0 })}>Normal only</button><button className={button} onClick={() => updateTargets({ quantity: 0, foilQuantity: 1, holofoilQuantity: 1 })}>Foils only</button></div>
      <div className="flex flex-wrap gap-3">{variants.map(v => <label key={v}>{variantLabels[v]} <input className={input+" w-20"} type="number" min={0} max={2147483647} value={targets[variantFields[v]]} onChange={e => { if (/^\d+$/.test(e.target.value) && +e.target.value <= 2147483647) updateTargets({ ...targets, [variantFields[v]]: +e.target.value }); }}/></label>)}</div></div>
      <div className={panel}><h2 className="font-semibold">Set completion</h2><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{["Set","Normal","Cold Foil","Holofoil","Completion","Missing cost"].map(x => <th className={cell} key={x}>{x}</th>)}</tr></thead><tbody>{sets.filter(s => !setFilter || s.name === setFilter).map(s => <tr key={s.name}><td className={cell}><button className="text-amber-300" onClick={() => setSetFilter(s.name)}>{s.name}</button></td>{variants.map(v => { const group = rows.filter(r => r.card.setName === s.name && r.variant === v); const target = group.reduce((a,r)=>a+r.target,0), done=group.reduce((a,r)=>a+Math.min(r.count,r.target),0); return <td className={cell} key={v}>{target ? Math.round(done/target*100)+"%" : "—"}</td>; })}<td className={cell}>{s.target ? (s.complete/s.target*100).toFixed(1)+"%" : "—"}</td><td className={cell}>{money(s.missingCost)} {s.unpriced > 0 && <span className="text-gray-400">({s.unpriced} unpriced)</span>}</td></tr>)}</tbody></table></div></div>
      <div className={panel}><h2 className="font-semibold">Missing cards</h2><Paged page={page} setPage={setPage} items={rows.filter(r => r.missing > 0 && filters(r.card))} render={r => <tr key={r.card.id+r.variant}><td className={cell}><CardLink card={r.card}/></td><td className={cell}>{variantLabels[r.variant]}</td><td className={cell}>Need {r.missing} / {r.target}</td><td className={cell}>{money(r.price === null ? null : r.price*r.missing)}</td></tr>}/></div>
    </>}
    {tab === "Bulk edit" && <BulkEditor data={data} filtered={data.cards.filter(filters)} onSaved={async () => { await load(); loadHistory(); }}/>}
    {tab === "Wishlist & costs" && <PlanningPanel data={data} rows={rows.filter(r => filters(r.card))} money={money} onSaved={updatePlan} initialCardId={params.get("card") ?? ""}/>}
    {tab === "Ledger" && <LedgerPanel data={data} filtered={data.cards.filter(filters)} money={money} onChanged={load}/>}
  </div>;
}
function Paged<T>({ items, page, setPage, render }: { items: T[]; page: number; setPage: (p:number)=>void; render:(row:T)=>React.ReactNode }) {
  const pages = Math.max(1, Math.ceil(items.length / 50)), actual = Math.min(page, pages);
  return <><div className="overflow-x-auto"><table className="w-full text-sm"><tbody>{items.slice((actual-1)*50,actual*50).map(render)}</tbody></table></div>{items.length === 0 && <p className="py-3 text-gray-400">No matching cards.</p>}<div className="flex items-center gap-3 pt-3 text-sm"><button className={button} disabled={actual===1} onClick={()=>setPage(actual-1)}>Previous</button>{actual} / {pages} · {items.length} rows<button className={button} disabled={actual===pages} onClick={()=>setPage(actual+1)}>Next</button></div></>;
}
function HistoryPanel({ history, error, retry, money }: { history: CollectorHistory|null; error:string; retry:()=>void; money:Money }) {
  const [mode,setMode] = useState<"actual"|"constant">("actual");
  const [period,setPeriod] = useState(30);
  if (!history) return <div className={panel}>{error ? <><p role="alert">{error}</p><button className={button} onClick={retry}>Retry history</button></> : "Loading portfolio history…"}</div>;
  const points = history.points.filter(p => new Date(p.date).getTime() >= Date.now()-period*86400000).flatMap(p => {
    const value = mode === "actual" ? p.value : p.constantValue;
    return value === null ? [] : [{ date:p.date, value, missing: mode==="actual"?p.missing:p.constantMissing }];
  });
  const min = Math.min(...points.map(p=>p.value)), max = Math.max(...points.map(p=>p.value));
  const x = (i:number)=> 30 + (Date.parse(points[i].date)-Date.parse(points[0].date))/Math.max(1,Date.parse(points.at(-1)!.date)-Date.parse(points[0].date))*740;
  const y = (v:number)=> 170 - (v-min)/Math.max(1,max-min)*140;
  return <div className={panel}><h2 className="text-lg font-semibold">Portfolio history</h2><div className="flex flex-wrap gap-2 py-2"><button className={mode==="actual"?primary:button} onClick={()=>setMode("actual")}>Recorded holdings</button><button className={mode==="constant"?primary:button} onClick={()=>setMode("constant")}>Today's holdings at past prices</button>{[7,30,90].map(p=><button key={p} className={period===p?primary:button} onClick={()=>setPeriod(p)}>{p}D</button>)}</div><p className="text-xs text-gray-400">{mode==="actual" ? "Reconstructed from recorded inventory actions; no history before tracking began." : "Fixed current holdings, excluding acquisitions and sales. Not historical account balances."} Unpriced copies excluded.</p>
      {points.length < 2 ? <p className="py-5 text-gray-400">Not enough recorded data for this range. Try today's holdings or a longer range.</p> : <><div className="mt-4 flex justify-between text-sm"><span>{money(min)}</span><strong>{money(points.at(-1)!.value)}</strong><span>{money(max)}</span></div><svg viewBox="0 0 800 200" role="img" aria-label="Historical portfolio value" className="w-full"><path d="M30 20V170H770" stroke="#475569" fill="none"/><polyline points={points.map((p,i)=>`${x(i)},${y(p.value)}`).join(" ")} fill="none" stroke="#f59e0b" strokeWidth="3"/>{points.map((p,i)=><circle key={p.date} cx={x(i)} cy={y(p.value)} r="3" fill="#fbbf24"><title>{new Date(p.date).toLocaleDateString()} · {money(p.value)} · {p.missing} unpriced</title></circle>)}</svg><p className="text-xs text-gray-400">{new Date(points[0].date).toLocaleDateString()} – {new Date(points.at(-1)!.date).toLocaleDateString()} · {points.at(-1)!.missing} unpriced copies at last point</p></>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3">{history.changes?.map(c => <Summary key={c.days} label={c.days+"D market impact"} value={c.from && c.comparedCopies ? money(c.impact) : "—"} detail={c.from ? `${c.comparedCopies} comparable current copies · ${new Date(c.from).toLocaleDateString()} to ${new Date(c.to!).toLocaleDateString()}` : "No comparable snapshot"} />)}</div><h3 className="mt-4 font-semibold">Personal market movers</h3><p className="text-xs text-gray-400">{history.comparison ? `Comparison: ${new Date(history.comparison.from).toLocaleDateString()} – ${new Date(history.comparison.to).toLocaleDateString()}. Impact on today's holdings, only comparable prices.` : "Waiting for a comparable seven-day price snapshot."}</p>
      <div className="grid gap-4 md:grid-cols-2">{[true,false].map(gain=><div key={String(gain)}><h4 className="py-2 font-medium">{gain?"Biggest gains":"Biggest losses"}</h4>{history.movers.filter(m=>gain?m.change>0:m.change<0).slice(0,10).map(m=><div className="flex justify-between gap-2 border-b border-gray-800 py-2 text-sm" key={m.cardId+m.variant}><Link className="text-amber-300" to={`/database/${m.cardId}`}>{m.name} · {variantLabels[m.variant]} × {m.count}</Link><span className={gain?"text-emerald-300":"text-red-300"}>{money(m.change)}</span></div>)}</div>)}</div>
  </div>;
}
function BulkEditor({ data, filtered, onSaved }: { data: CollectorData; filtered: CollectorCard[]; onSaved:()=>Promise<void> }) {
  const [baseline,setBaseline] = useState(() => new Map<string,InventoryCountSet>(data.entries.map(e=>[e.cardId,e])));
  const [draft,setDraft] = useState<Record<string,InventoryCountSet>>({});
  const [selected,setSelected] = useState<Set<string>>(new Set());
  const { exportCsv, exporting, exportError } = useInventoryCsv();
  const selectedOwned = [...selected].filter(id => {
    const saved = baseline.get(id);
    return saved && (saved.quantity || saved.foilQuantity || saved.holofoilQuantity);
  });
  const [batch,setBatch] = useState("0");
  const [batchVariant,setBatchVariant] = useState<InventoryVariant>("normal");
  const [page,setPage] = useState(1);
  const [paste,setPaste] = useState("");
  const [preview,setPreview] = useState<InventoryPreview|null>(null);
  const [previewedEdits,setPreviewedEdits] = useState<BulkEdit[]>([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [status,setStatus] = useState("");
  const [uncertain,setUncertain] = useState(false);
  const before = (id:string) => { const e=baseline.get(id)??zero(); return { quantity:e.quantity, foilQuantity:e.foilQuantity,holofoilQuantity:e.holofoilQuantity }; };
  const after = (id:string) => draft[id]??before(id);
  const edits: BulkEdit[] = Object.entries(draft).map(([cardId,after])=>({ cardId,before:before(cardId),after })).filter(e=>variants.some(v=>e.before[variantFields[v]]!==e.after[variantFields[v]]));
  const alter = (id:string,v:InventoryVariant,value:string) => {
    try { const count=parseQuantity(value); setDraft(d=>({...d,[id]:{...(d[id]??before(id)),[variantFields[v]]:count}})); setError(""); }
    catch(e) { setError(errorText(e)); }
  };
  const importText = (text:string) => {
    try { const changes=importInventory(text,data).filter(e=>variants.some(v=>e.before[variantFields[v]]!==e.after[variantFields[v]])); setDraft(Object.fromEntries(changes.map(e=>[e.cardId,e.after]))); setStatus(`${changes.length} imported rows staged, not saved`); setPreview(null); setError(""); }
    catch(e) { setError(errorText(e)); }
  };
  const makePreview = async () => {
    setBusy(true); setError(""); setStatus("");
    try { const chunk = edits.slice(0,500); setPreview(await inventory.createPreview("EDIT",chunk)); setPreviewedEdits(chunk); }
    catch(e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const commit = async () => {
    if(!preview) return;
    setBusy(true); setError("");
    try {
      const receipt=await inventory.commitPreview(preview.id);
      const savedIds = new Set(previewedEdits.map(e=>e.cardId));
      const remaining = edits.length-previewedEdits.length;
      setBaseline(old=>{const next=new Map(old); for(const e of previewedEdits) next.set(e.cardId,e.after); return next;});
      setDraft(old=>Object.fromEntries(Object.entries(old).filter(([id])=>!savedIds.has(id))));
      setPreview(null);setPreviewedEdits([]);setSelected(new Set());setUncertain(false);
      setStatus(`Saved ${receipt.changedCards} cards. Undo available in Inventory → Activity.${remaining>0?` ${remaining} cards remain staged for the next batch.`:""}`);
      if(remaining===0) await onSaved();
    }
    catch(e) { setError(errorText(e)); const status=(e as {status?:number})?.status; setUncertain(status===undefined||status>=500); }
    finally { setBusy(false); }
  };
  const download = () => {
    const blob = new Blob(["Card ID,Normal,Cold Foil,Holofoil\n"+filtered.map(c=>[c.id,...variants.map(v=>after(c.id)[variantFields[v]])].join(",")).join("\n")],{type:"text/csv"});
    const url=URL.createObjectURL(blob); const a=document.createElement("a"); a.href=url; a.download="lorcana-bulk-template.csv"; a.click(); URL.revokeObjectURL(url);
  };
  return <section className={panel+" space-y-3"}><h2 className="text-lg font-semibold">Spreadsheet inventory editor</h2><p className="text-sm text-gray-400">Edit exact totals, select cards for batch changes, or import the inventory export / exact-ID template. No changes are written until you confirm a server preview. Unmentioned CSV variants stay unchanged.</p>
    {error&&<p role="alert" className="text-red-300">{error}</p>}{status&&<p role="status" className="text-emerald-300">{status}</p>}
    {preview ? <><p>{preview.changedCards} changed cards. {preview.blockedReason}</p><InventoryItems items={preview.items}/><InventoryPager pagination={preview.pagination} disabled={busy} label="Edit preview cards" onPage={async p=>{setBusy(true);try{setPreview(await inventory.preview(preview.id,p));}catch(e){setError(errorText(e));}finally{setBusy(false);}}}/><div className="flex gap-2"><button className={button} disabled={busy||uncertain} onClick={()=>setPreview(null)}>Back to edit</button><button className={primary} disabled={busy||(!preview.canExecute&&!uncertain)} onClick={commit}>{uncertain?"Retry same preview":"Confirm inventory changes"}</button></div>{uncertain&&<p>Outcome unknown. Retry this preview to reconcile; do not start another change.</p>}</> : <>
    <div className="flex flex-wrap gap-2"><select className={input} aria-label="Batch variant" value={batchVariant} onChange={e=>setBatchVariant(e.target.value as InventoryVariant)}>{variants.map(v=><option value={v} key={v}>{variantLabels[v]}</option>)}</select><input className={input+" w-24"} aria-label="Batch quantity" value={batch} onChange={e=>setBatch(e.target.value)} inputMode="numeric"/><button className={button} disabled={!selected.size} onClick={()=>{try{const n=parseQuantity(batch);setDraft(d=>{const next={...d};for(const c of data.cards.filter(c=>selected.has(c.id)&&availableInventoryVariants(c).includes(batchVariant)))next[c.id]={...(next[c.id]??before(c.id)),[variantFields[batchVariant]]:n};return next;});setError("");}catch(e){setError(errorText(e));}}}>Set selected quantities ({selected.size})</button><button className={button} onClick={download}>Download CSV template</button></div>
    <details><summary className="cursor-pointer text-amber-300">Import CSV / paste spreadsheet</summary><div className="space-y-2 py-2"><input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" aria-label="Import inventory file" onChange={async e=>{const f=e.target.files?.[0];if(f){if(f.size>2_000_000)setError("File is too large");else importText(await f.text());}e.target.value="";}}/><textarea aria-label="Paste inventory spreadsheet" className={input+" block w-full"} rows={4} value={paste} onChange={e=>setPaste(e.target.value)} placeholder="Card ID,Normal,Cold Foil,Holofoil"/><button className={button} onClick={()=>importText(paste)}>Stage imported quantities (replaces draft)</button></div></details>
    <div className="flex flex-wrap items-center gap-2">
      <button className={button} onClick={()=>setSelected(new Set(filtered.map(c=>c.id)))}>Select filtered cards</button>
      <button className={button} onClick={()=>setSelected(new Set())}>Clear selection</button>
      <button className={button} disabled={busy || exporting || !selectedOwned.length} onClick={()=>exportCsv(selectedOwned)}>
        {exporting ? "Exporting…" : `Export selected CSV (${selectedOwned.length})`}
      </button>
      <span className="text-xs text-gray-400">Only saved inventory counts are exported.</span>
    </div>
    {exportError && <p role="alert" className="text-red-300">{exportError}</p>}
    <Paged items={filtered} page={page} setPage={setPage} render={card=><tr key={card.id}><td className={cell}><input type="checkbox" aria-label={`Select ${name(card)}`} checked={selected.has(card.id)} onChange={e=>setSelected(old=>{const next=new Set(old);if(e.target.checked)next.add(card.id);else next.delete(card.id);return next;})}/></td><td className={cell}><CardLink card={card}/></td>{variants.map(v=><td className={cell} key={v}><label className="block text-xs text-gray-400">{variantLabels[v]}<input className={input+" block w-20"} aria-label={name(card)+" "+variantLabels[v]} inputMode="numeric" value={after(card.id)[variantFields[v]]} disabled={!availableInventoryVariants(card).includes(v)} onFocus={e=>e.target.select()} onChange={e=>alter(card.id,v,e.target.value||"0")}/></label></td>)}</tr>}/>
    <div className="sticky bottom-16 md:bottom-0 flex flex-wrap items-center gap-3 bg-gray-900 p-3 border-t border-gray-700"><strong>{edits.length} cards changed</strong><button className={button} disabled={busy} onClick={()=>setDraft({})}>Discard draft</button><button className={primary} disabled={busy||!edits.length} onClick={makePreview}>Review changes</button>{edits.length>500&&<span className="text-amber-300">Review the first 500 changed cards; remaining edits stay staged. Only the latest batch is undoable.</span>}</div>
    </>}
  </section>;
}
type CollectionRow = ReturnType<typeof computeCollection>["rows"][number];
function PlanningPanel({ rows, data, money, onSaved, initialCardId }: { rows:CollectionRow[]; data:CollectorData; money:Money; onSaved:(p:CollectorPlan)=>void; initialCardId:string }) {
  const [view,setView]=useState("wishlist");
  const [page,setPage]=useState(1);
  const initialCard=data.cards.find(c=>c.id===initialCardId);
  const initialVariant=initialCard ? availableInventoryVariants(initialCard)[0] : undefined;
  const [selected,setSelected]=useState(initialCard?.id??"");
  const [variant,setVariant]=useState<InventoryVariant>(initialVariant??"normal");
  const [draft,setDraft]=useState<CollectorPlan|null>(()=>initialCard&&initialVariant ? data.plans.find(p=>p.cardId===initialCard.id&&p.variant===initialVariant)??emptyPlan(initialCard.id,initialVariant) : null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const availableCards = [...new Map(rows.map(r=>[r.card.id,r.card])).values()];
  const select = (id:string,v:InventoryVariant) => { setSelected(id);setVariant(v);setDraft(data.plans.find(p=>p.cardId===id&&p.variant===v)??emptyPlan(id,v));setStatus(""); };
  const card = data.cards.find(c=>c.id===selected);
  const update = (p:Partial<CollectorPlan>)=>setDraft(old=>old?{...old,...p}:null);
  const save = async () => { if(!draft)return;setBusy(true);setError("");try{const saved=await collector.savePlan(draft);onSaved(saved);setDraft(saved);setStatus("Saved");}catch(e){setError(errorText(e));}finally{setBusy(false);} };
  return <div className={panel+" space-y-3"}><h2 className="text-lg font-semibold">Wishlist, collection goals and purchase costs</h2><p className="text-sm text-gray-400">Desired quantity is the total you want to own. Average acquisition cost is optional, per copy in USD, and applies to the current quantity. No purchase is performed.</p>
    <div className="flex flex-wrap gap-2">{["wishlist","owned","all"].map(v=><button className={view===v?primary:button} key={v} onClick={()=>{setView(v);setPage(1);}}>{v==="wishlist"?"Wishlist":v==="owned"?"Owned cards":"All variants"}</button>)}</div>
    <Paged items={rows.filter(r=>view==="all"||(view==="owned"?r.count>0:r.plan.desired>0)).sort((a,b)=>view==="wishlist"?["High","Normal","Low"].indexOf(a.plan.priority)-["High","Normal","Low"].indexOf(b.plan.priority):0)} page={page} setPage={setPage} render={r=><tr key={r.card.id+r.variant}><td className={cell}><CardLink card={r.card}/><span className="text-xs text-gray-400">{variantLabels[r.variant]}</span></td><td className={cell}>{r.count} owned<br/>{r.plan.desired} wanted · {r.plan.priority}</td><td className={cell}>{money(r.price)}<br/>{r.plan.targetUsd!==null&&<span className={r.price!==null&&r.price<=r.plan.targetUsd?"text-emerald-300":"text-gray-400"}>Target {money(r.plan.targetUsd)}{r.price!==null&&r.price<=r.plan.targetUsd?" · At target!":""}</span>}</td><td className={cell}>Cost {money(r.plan.averageCostUsd)}<br/>{r.plan.averageCostUsd!==null&&r.price!==null?money((r.price-r.plan.averageCostUsd)*r.count)+" P/L":""}</td><td className={cell}><button className={button} onClick={()=>select(r.card.id,r.variant)}>Edit</button></td></tr>}/>
    <div className="border-t border-gray-700 pt-3"><h3 className="font-semibold">Add / edit a card plan</h3><div className="flex flex-wrap gap-2 py-2"><select aria-label="Plan card" className={input+" max-w-full"} value={selected} onChange={e=>{const c=data.cards.find(c=>c.id===e.target.value);if(c){const v=availableInventoryVariants(c)[0];if(v)select(c.id,v);}else{setSelected("");setDraft(null);}}}><option value="">Select a card</option>{card&&!availableCards.some(c=>c.id===card.id)&&<option value={card.id}>{name(card)}</option>}{availableCards.map(c=><option value={c.id} key={c.id}>{name(c)} · {c.cardNumber}</option>)}</select>
      {card&&<select aria-label="Plan variant" className={input} value={variant} onChange={e=>select(card.id,e.target.value as InventoryVariant)}>{availableInventoryVariants(card).map(v=><option key={v} value={v}>{variantLabels[v]}</option>)}</select>}</div>
      {draft&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void save();}}><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{([["goal","Custom completion goal"],["desired","Desired total quantity"],["targetUsd","Target purchase price (USD)"],["averageCostUsd","Average cost per copy (USD)"]] as const).map(([k,label])=><label key={k} className="text-sm">{label}<input className={input+" block w-full"} type="number" min={0} step={k==="goal"||k==="desired"?1:"0.01"} value={draft[k]??""} placeholder={k==="goal"?"Use default": "Unknown"} required={k==="desired"} onChange={e=>update({[k]:e.target.value===""?k==="desired"?0:null:Number(e.target.value)})}/></label>)}<label className="text-sm">Priority<select className={input+" block w-full"} value={draft.priority} onChange={e=>update({priority:e.target.value as CollectorPlan["priority"]})}>{["Low","Normal","High"].map(p=><option key={p}>{p}</option>)}</select></label></div><button className={primary} disabled={busy}>Save card plan</button></form>}
      {status&&<p role="status" className="text-emerald-300">{status}</p>}{error&&<p role="alert" className="text-red-300">{error}</p>}
    </div>
  </div>;
}
function LedgerPanel({data,filtered,money,onChanged}:{data:CollectorData;filtered:CollectorCard[];money:Money;onChanged:()=>Promise<void>}) {
  const [id,setId]=useState(""),[variant,setVariant]=useState<InventoryVariant>("normal"),[kind,setKind]=useState<"BUY"|"SELL">("BUY"),[count,setCount]=useState("1"),[price,setPrice]=useState(""),[cost,setCost]=useState(""),[date,setDate]=useState(()=>new Date().toLocaleDateString("en-CA")),[note,setNote]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[page,setPage]=useState(1);
  const card=data.cards.find(c=>c.id===id);
  const purchases=data.ledger.filter(e=>e.kind==="BUY").reduce((s,e)=>s+e.quantity*e.unitUsd,0);
  const proceeds=data.ledger.filter(e=>e.kind==="SELL").reduce((s,e)=>s+e.quantity*e.unitUsd,0);
  const realised=data.ledger.filter(e=>e.kind==="SELL"&&e.unitCostUsd!==null).reduce((s,e)=>s+e.quantity*(e.unitUsd-e.unitCostUsd!),0);
  const add=async()=>{setBusy(true);setError("");try{await collector.addLedger({cardId:id,variant,kind,quantity:parseQuantity(count),unitUsd:Number(price),unitCostUsd:cost===""?null:Number(cost),occurredAt:new Date(date+"T00:00:00").toISOString(),note});setPrice("");setCost("");setNote("");await onChanged();}catch(e){setError(errorText(e));}finally{setBusy(false);}};
  const remove=async(entry:CollectorLedger)=>{if(!window.confirm("Delete this ledger record? Inventory is unaffected."))return;setBusy(true);try{await collector.deleteLedger(entry.id);await onChanged();}catch(e){setError(errorText(e));}finally{setBusy(false);}};
  return <div className="space-y-3"><div className="grid grid-cols-1 sm:grid-cols-3 gap-3"><Summary label="Recorded purchases" value={money(purchases)}/><Summary label="Recorded sale proceeds" value={money(proceeds)}/><Summary label="Realised P/L" value={money(realised)} detail="Sales with known cost basis only"/></div>
  <div className={panel}><h2 className="font-semibold">Private acquisition & sales ledger</h2><p className="text-sm text-gray-400">Record past purchases and sales. These bookkeeping records do not change inventory counts or automatically calculate average cost; manage counts and costs separately.</p><form className="space-y-3 pt-3" onSubmit={e=>{e.preventDefault();void add();}}><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"><label>Card<select required className={input+" block w-full"} value={id} onChange={e=>{setId(e.target.value);const c=data.cards.find(c=>c.id===e.target.value);if(c)setVariant(availableInventoryVariants(c)[0]??"normal");}}><option value="">Select card</option>{filtered.map(c=><option key={c.id} value={c.id}>{name(c)} · {c.cardNumber}</option>)}</select></label><label>Variant<select className={input+" block w-full"} value={variant} onChange={e=>setVariant(e.target.value as InventoryVariant)}>{card&&availableInventoryVariants(card).map(v=><option value={v} key={v}>{variantLabels[v]}</option>)}</select></label><label>Transaction<select className={input+" block w-full"} value={kind} onChange={e=>setKind(e.target.value as "BUY"|"SELL")}><option value="BUY">Purchase</option><option value="SELL">Sale</option></select></label><label>Copies<input required className={input+" block w-full"} type="number" min="1" value={count} onChange={e=>setCount(e.target.value)}/></label><label>Unit price (USD)<input required className={input+" block w-full"} type="number" min="0" step=".01" value={price} onChange={e=>setPrice(e.target.value)}/></label>{kind==="SELL"&&<label>Unit purchase cost (USD, optional)<input className={input+" block w-full"} type="number" min="0" step=".01" value={cost} onChange={e=>setCost(e.target.value)}/></label>}<label>Date<input type="date" required value={date} className={input+" block w-full"} onChange={e=>setDate(e.target.value)}/></label><label>Note<input className={input+" block w-full"} value={note} maxLength={500} onChange={e=>setNote(e.target.value)}/></label></div><button className={primary} disabled={busy||!id}>Record transaction</button></form>{error&&<p role="alert">{error}</p>}</div>
  <div className={panel}><h2 className="font-semibold">Transaction history</h2><Paged page={page} setPage={setPage} items={data.ledger.filter(e=>filtered.some(c=>c.id===e.cardId))} render={e=><tr key={e.id}><td className={cell}>{new Date(e.occurredAt).toLocaleDateString()}<br/>{e.kind}</td><td className={cell}>{data.cards.find(c=>c.id===e.cardId)?.name??e.cardId} · {variantLabels[e.variant]}<br/>{e.note}</td><td className={cell}>{e.quantity} × {money(e.unitUsd)}</td><td className={cell}>{money(e.unitUsd*e.quantity)}</td><td className={cell}><button disabled={busy} className={button} onClick={()=>remove(e)}>Delete</button></td></tr>}/></div></div>;
}

function DataHealth({onAccessRevoked}: {onAccessRevoked:()=>void}) {
  const [health,setHealth]=useState<{missingImages:number;uncachedImages:number;missingPrices:number;supplementalPromos:number}|null>(null);
  const [error,setError]=useState("");
  return <details className={panel}><summary className="cursor-pointer font-semibold">Catalog health (operator)</summary><p className="text-sm text-gray-400 mt-2">Missing source artwork, uncached artwork, cards without market prices, and supplemental promo coverage. Failed image requests are retried automatically.</p><button className={button+" my-2"} onClick={async()=>{setError("");try{setHealth(await collector.health());}catch(e){if((e as {status?:number})?.status===403)onAccessRevoked();else setError(errorText(e));}}}>Check catalog health</button>{error&&<p role="alert">{error}</p>}{health&&<div className="grid grid-cols-2 md:grid-cols-4 gap-2"><Summary label="Missing source art" value={health.missingImages}/><Summary label="Not yet cached" value={health.uncachedImages}/><Summary label="Missing market price" value={health.missingPrices}/><Summary label="Supplemental promos" value={health.supplementalPromos}/></div>}</details>;
}
