import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import FilterSheet from "../components/FilterSheet";
import { AiSettingsFields, aiDefault, modelLabel, searchLabel } from "../components/AiSettingsFields";
import { DESKTOP_QUERY, useMediaQuery } from "../hooks/useMediaQuery";
import { INTELLIGENCE_RARITIES } from "../utils/intelligenceRarities";
import { intelligence } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { displayUsd, getDisplayQuote } from "../utils/currency";
import { availableInventoryVariants, type InventoryVariant } from "../utils/cardVariants";
import { cardArtUrl, fallbackCardImage } from "../utils/cardImages";
import type { InventoryCountSet } from "../types";
import type { AdvisorCard, AdvisorRequest, AdvisorResult, AiConnectionCheck, AiSettings, BulkAction, CardResearch, Claim, GlobalAiSettings, IntelCard, Objective, Opportunity, Overview, ReportView, ResearchPayload } from "../types/intelligence";

const panel="rounded-xl border border-gray-800 bg-gray-900 p-4 min-w-0";
const button="rounded-md bg-gray-800 border border-gray-700 px-3 py-2 text-sm hover:bg-gray-700 disabled:opacity-40";
const primary="rounded-md bg-amber-500 px-3 py-2 text-sm font-semibold text-gray-950 hover:bg-amber-400 disabled:opacity-40";
const field="rounded-md border border-gray-700 bg-gray-950 p-2 text-sm text-gray-100 max-w-full";
const mobileField=field.replace("text-sm","text-base md:text-sm");
const cell="border-b border-gray-800 p-3 align-top";
const variants:Record<InventoryVariant,string>={normal:"Normal",foil:"Cold Foil",holofoil:"Holofoil"};
const sections=[["overview","Overview"],["opportunities","Opportunities"],["research","Card research"],["advisor","My collection advisor"]] as const;
type Section=typeof sections[number][0];
type OpenResearch=(id:string,variant:InventoryVariant)=>void;
const windowLabel=(days:number)=>days===1?"24h":days+"D";
const errorText=(error:unknown)=>error instanceof Error?error.message:"Request failed";
const title=(c:IntelCard)=>[c.name,c.subtitle].filter(Boolean).join(" – ");
const money=(v:number|null)=>v===null?"Unpriced":displayUsd(v,true);
const score=(v:number|null)=>v===null?"Unknown":v+"/100";
const date=(v:string|null)=>v?new Date(v).toLocaleDateString():"Unavailable";
const dateTime=(v:string|null)=>v?new Date(v).toLocaleString():"Unavailable";
const change=(v:number|null)=>v===null?"—":(v>0?"+":"")+v.toFixed(2)+"%";
const tone=(v:number|null)=>v===null||v===0?"text-gray-300":v>0?"text-emerald-300":"text-red-300";
const daysLabel=(from:string|null,to:string|null)=>from&&to?`${date(from)} – ${date(to)}`:"No comparable snapshot";
function useResource<T>(loader:()=>Promise<T>){
 const [data,setData]=useState<T|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[version,setVersion]=useState(0);
 const reload=useCallback(()=>setVersion(v=>v+1),[]);
 useEffect(()=>{let alive=true;setLoading(true);setError("");loader().then(d=>{if(alive)setData(d);}).catch(e=>{if(alive)setError(errorText(e));}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[loader,version]);
 return {data,loading,error,reload,setData};
}
function useDebouncedValue<T>(value:T):T{
 const [debounced,setDebounced]=useState(value);
 useEffect(()=>{const timer=setTimeout(()=>setDebounced(value),300);return()=>clearTimeout(timer);},[value]);
 return debounced;
}
function usePending(status:ReportView["status"]|undefined,reload:()=>void){
 useEffect(()=>{if(status!=="PENDING")return;const timer=setInterval(reload,4000);return()=>clearInterval(timer);},[status,reload]);
}
function Loading({children="Loading…"}:{children?:ReactNode}){return <div role="status" className={panel+" text-sm text-gray-400"}>{children}</div>;}
function ErrorBox({error,retry}:{error:string;retry?:()=>void}){return <div role="alert" className={panel+" text-red-300 space-y-2"}><p>{error}</p>{retry&&<button className={button} onClick={retry}>Retry</button>}</div>;}
function Stat({label,value,detail,color=""}:{label:string;value:ReactNode;detail?:ReactNode;color?:string}){return <div className={panel}><p className="text-xs text-gray-400">{label}</p><p className={"mt-2 text-xl md:text-2xl font-semibold tabular-nums "+color}>{value}</p>{detail&&<p className="text-xs text-gray-400 mt-1">{detail}</p>}</div>;}
function Signal({item}:{item:Opportunity}){return <span className={"inline-block whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium "+(item.category==="buy"?"bg-emerald-950 text-emerald-300":item.category==="risk"?"bg-red-950 text-red-300":item.category==="momentum"?"bg-sky-950 text-sky-300":"bg-amber-950 text-amber-300")}>{item.signal}</span>;}
function CardName({card,variant}:{card:IntelCard;variant:InventoryVariant}){return <div><p className="font-semibold text-gray-100">{title(card)}</p><p className="text-xs text-gray-400">{card.setName} · {card.cardNumber} · {card.rarity} · {variants[variant]}</p></div>;}
function OpportunityPrinting({card,variant}:{card:IntelCard;variant:InventoryVariant}){
 return <Link to={`/database/${encodeURIComponent(card.id)}`} target="_blank" rel="noopener noreferrer" aria-label={`View card: ${title(card)} (opens in new tab)`} className="group flex min-w-0 items-start gap-3 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
   <img key={`${card.id}:${card.imageUrl}`} src={cardArtUrl(card)||"/card-unavailable.svg"} onError={event=>fallbackCardImage(event,card)} alt={`${title(card)} card`} loading="lazy" decoding="async" width={48} height={67} className="h-[67px] w-12 shrink-0 rounded border border-gray-700 bg-gray-950 object-contain"/>
   <div className="min-w-0 break-words"><CardName card={card} variant={variant}/><span className="mt-1 inline-block text-xs font-medium text-amber-300 group-hover:underline">View card ↗</span></div>
 </Link>;
}
function ResearchButton({item,open}:{item:Opportunity;open:OpenResearch}){return <button className={button+" whitespace-nowrap"} onClick={()=>open(item.card.id,item.variant)}>Research →</button>;}
function Graph({points,format,label}:{points:{date:string;value:number;detail?:string}[];format:(value:number)=>string;label:string}){
 const chartRef=useRef<HTMLDivElement>(null),[width,setWidth]=useState(750);
 useEffect(()=>{const node=chartRef.current;if(!node)return;const measure=()=>{if(node.clientWidth)setWidth(Math.max(250,node.clientWidth));};measure();if(typeof ResizeObserver==="undefined")return;const observer=new ResizeObserver(measure);observer.observe(node);return()=>observer.disconnect();},[points.length]);
 if(points.length<2)return <p className="py-12 text-center text-gray-400 text-sm">Not enough comparable price observations for a chart.</p>;
 const min0=Math.min(...points.map(p=>p.value)),max0=Math.max(...points.map(p=>p.value)),pad=Math.max((max0-min0)*.10,Math.abs(max0)*.005,.01);
 const min=min0-pad,max=max0+pad,t0=Date.parse(points[0].date),t1=Date.parse(points.at(-1)!.date);
 const left=width<450?69:88,right=width-16;
 const x=(p:{date:string})=>left+(Date.parse(p.date)-t0)/Math.max(1,t1-t0)*(right-left),y=(v:number)=>180-(v-min)/(max-min)*145;
 return <div ref={chartRef} className="w-full"><svg viewBox={`0 0 ${width} 215`} className="w-full max-h-72" role="img" aria-label={label}><title>{label}</title>{[min,(min+max)/2,max].map((v,i)=><g key={i}><line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="#334155"/><text x={left-7} y={y(v)+4} textAnchor="end" fill="#9ca3af" fontSize="13">{format(v)}</text></g>)}<path d={`M${left} 180 L${points.map(p=>`${x(p)} ${y(p.value)}`).join(" L")} L${right} 180 Z`} fill="#f59e0b" fillOpacity=".10"/><polyline points={points.map(p=>`${x(p)},${y(p.value)}`).join(" ")} stroke="#fbbf24" strokeWidth="3" fill="none"/>{points.map(p=><circle key={p.date} cx={x(p)} cy={y(p.value)} r="3.5" fill="#fbbf24"><title>{date(p.date)}: {format(p.value)} {p.detail??""}</title></circle>)}<text x={left} y="204" fill="#9ca3af" fontSize="13">{date(points[0].date)}</text><text x={right} y="204" fill="#9ca3af" textAnchor="end" fontSize="13">{date(points.at(-1)!.date)}</text></svg></div>;
}
function Cite({ids,payload}:{ids:string[];payload:ResearchPayload}){
 return <>{ids.map(id=>{const source=payload.evidence.find(e=>e.id===id);return source?<a key={id} href={source.url} target="_blank" rel="noopener noreferrer" title={source.title} className="ml-1 rounded px-1 bg-gray-800 text-amber-300 text-xs no-underline">[{id}]</a>:null;})}</>;
}
function ClaimList({claims,payload,label,color}:{claims:Claim[];payload:ResearchPayload;label:string;color:string}){
 return <div><h3 className={"text-sm font-semibold "+color}>{label}</h3>{claims.length?<ul className="space-y-2 mt-2">{claims.map((c,i)=><li key={i} className="text-sm text-gray-300">{c.text}<Cite ids={c.sources} payload={payload}/></li>)}</ul>:<p className="text-xs text-gray-400 mt-1">No verified supporting excerpts.</p>}</div>;
}
function EvidenceList({payload}:{payload:ResearchPayload}){
 return <details className={panel}><summary className="cursor-pointer font-semibold text-amber-300">Source evidence ({payload.evidence.length}) and sentiment classifications</summary><p className="text-xs text-gray-400 mt-2">AI classifications of search excerpts, not verified transactions or a representative sentiment survey. Publication date is shown only when supplied by the source.</p>{payload.evidence.length===0&&<p className="text-sm text-gray-400 mt-3">No source evidence available.</p>}<div className="divide-y divide-gray-800">{payload.evidence.map(e=>{const sentiment=payload.sentiment.samples.find(s=>s.source===e.id);return <article className="py-3 space-y-1 break-words" key={e.id}><a className="text-amber-300 font-medium hover:underline" href={e.url} target="_blank" rel="noopener noreferrer">[{e.id}] {e.title} ↗</a><p className="text-xs text-gray-400">{e.category} · {e.domain} · Published {e.publishedAt?date(e.publishedAt):"unknown"} · Retrieved {dateTime(e.retrievedAt)}</p><p className="text-sm text-gray-300">{e.excerpt}</p>{sentiment&&<p className={"text-xs "+tone(sentiment.rating)}>Sentiment {sentiment.rating>0?"+":""}{sentiment.rating} / ±2 · {sentiment.reason}</p>}</article>;})}</div></details>;
}
function ReportStatus({report,configured,onRefresh,busy,error}:{report:ReportView;configured:boolean;onRefresh:()=>void;busy:boolean;error:string}){
 const messages:Record<ReportView["status"],string>={NONE:"No research report for this price snapshot yet.",PENDING:"AI research is running. This page updates automatically.",COMPLETED:"Source-cited research saved for this price snapshot.",UNAVAILABLE:"Not enough usable evidence was returned. Calculated price statistics are still available.",FAILED:"AI research could not complete. Retry after the 15-minute cooldown.",NOT_CONFIGURED:"AI provider is not configured. Market statistics are still available."};
 return <div className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-gray-400" role="status">{messages[report.status]}</p>{configured&&report.status!=="COMPLETED"&&<button className={primary} onClick={onRefresh} disabled={busy||report.status==="PENDING"}>{busy||report.status==="PENDING"?"Researching…":report.status==="NONE"?"Generate AI research":"Retry research"}</button>}</div>{report.failure&&<p role="alert" className="text-sm text-red-300">{report.failure.message}</p>}{error&&<p role="alert" className="text-sm text-red-300">{error}</p>}{report.updatedAt&&<p className="text-xs text-gray-500">Report updated {dateTime(report.updatedAt)}</p>}</div>;
}
function ReportBody({payload}:{payload:ResearchPayload}){
 return <div className="space-y-4">{payload.model&&<p className="text-xs text-gray-400">Analysis: {modelLabel(payload.model)}{payload.effort?` · Reasoning: ${payload.effort}`:""}{payload.searchProvider?` · Search: ${searchLabel[payload.searchProvider]}`:""}{payload.searchDepth&&payload.searchProvider!=="cached"?` (${payload.searchDepth})`:""}</p>}<div className="border-l-2 border-amber-500 pl-3"><p className="text-sm text-gray-300">{payload.summary.text}<Cite ids={payload.summary.sources} payload={payload}/></p></div><ClaimList label="Positive drivers / bull case" color="text-emerald-300" claims={payload.positives} payload={payload}/><ClaimList label="Risks / bear case" color="text-red-300" claims={payload.risks} payload={payload}/><ClaimList label="Potential catalysts" color="text-amber-300" claims={payload.catalysts} payload={payload}/></div>;
}
function OpportunitiesTable({items,open,compact=false}:{items:Opportunity[];open:OpenResearch;compact?:boolean}){
 const desktop=useMediaQuery(DESKTOP_QUERY);
 if(!items.length)return <p className="text-gray-400 text-sm py-5">No priced printings match these criteria. Try another category or wait for more evidence.</p>;
 if(!desktop)return <div className="space-y-3 mt-3" aria-label="Opportunity results">{items.map(o=><article key={o.card.id+o.variant} className="rounded-lg border border-gray-700 bg-gray-950/60 p-3 space-y-3 min-w-0">
   <OpportunityPrinting card={o.card} variant={o.variant}/>
   <div className="flex flex-wrap items-center gap-2"><Signal item={o}/><span className="text-xs text-gray-400">{o.confidence} confidence</span></div>
   <dl className="grid grid-cols-2 gap-2 text-sm"><div><dt className="text-xs text-gray-400">Market price</dt><dd className="font-semibold tabular-nums">{money(o.technical.price)}</dd></div><div><dt className="text-xs text-gray-400">7-day change</dt><dd className={"font-semibold tabular-nums "+tone(o.technical.changes[1].change)}>{change(o.technical.changes[1].change)}</dd></div>{!compact&&<><div><dt className="text-xs text-gray-400">Fundamentals</dt><dd>{score(o.fundamentalScore)} <span className="text-xs text-gray-500">({o.fundamentalCoverage}% assessed)</span></dd></div><div><dt className="text-xs text-gray-400">Sentiment</dt><dd>{score(o.sentimentScore)}</dd></div><div><dt className="text-xs text-gray-400">30-day median</dt><dd>{o.referencePrice===null?"—":money(o.referencePrice)}</dd></div></>}</dl>
   <button type="button" className={button+" w-full min-h-[44px]"} onClick={()=>open(o.card.id,o.variant)}>Research →</button>
 </article>)}</div>;
 return <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs text-gray-400 text-left"><tr><th className={cell}>Printing</th><th className={cell}>Market</th><th className={cell}>7D</th>{!compact&&<><th className={cell}>Fundamentals</th><th className={cell}>Sentiment</th><th className={cell}>30D median</th></>}<th className={cell}>Signal</th><th className={cell}>Details</th></tr></thead><tbody>{items.map(o=><tr key={o.card.id+o.variant}><td className={cell+" min-w-[235px]"}><OpportunityPrinting card={o.card} variant={o.variant}/></td><td className={cell+" whitespace-nowrap"}>{money(o.technical.price)}</td><td className={cell+" "+tone(o.technical.changes[1].change)}>{change(o.technical.changes[1].change)}</td>{!compact&&<><td className={cell}>{score(o.fundamentalScore)}<p className="text-xs text-gray-500 whitespace-nowrap">{o.fundamentalCoverage}% assessed</p></td><td className={cell}>{score(o.sentimentScore)}</td><td className={cell}>{o.referencePrice===null?"—":money(o.referencePrice)}</td></>}<td className={cell}><Signal item={o}/><p className="text-xs text-gray-400 mt-1">{o.confidence} confidence</p></td><td className={cell}><ResearchButton item={o} open={open}/></td></tr>)}</tbody></table></div>;
}
function Leaders({title:label,rows}:{title:string;rows:Overview["strongestSets"]}){return <div className={panel}><h2 className="font-semibold">{label}</h2><p className="text-xs text-gray-400">7D median price change · at least 3 compared printings</p>{rows.length?rows.map(r=><div key={r.name} className="flex justify-between gap-2 py-2 border-b border-gray-800 text-sm"><span>{r.name}<small className="block text-gray-500">{r.compared} compared</small></span><span className={tone(r.change)}>{change(r.change)}</span></div>):<p className="py-3 text-gray-400 text-sm">Insufficient history.</p>}</div>;}
function BulkResearchPanel({catalogPrintings,asOf,onFinished}:{catalogPrintings:number;asOf:string|null;onFinished:()=>void}){
 const {data,error,loading,reload}=useResource(intelligence.bulkStatus);
 const [busy,setBusy]=useState(false),[actionError,setActionError]=useState("");
 const [checking,setChecking]=useState(false),[connection,setConnection]=useState<AiConnectionCheck|null>(null);
 const configuration=data?.configuration;
 const job=data?.job,active=job?.status==="RUNNING",paused=job?.status==="PAUSED";
 const previous=useRef(job?.status);
 useEffect(()=>{
   if(previous.current==="RUNNING"&&job?.status==="COMPLETED")onFinished();
   previous.current=job?.status;
 },[job?.status,onFinished]);
 useEffect(()=>{const timer=setInterval(reload,active?4000:12000);return()=>clearInterval(timer);},[active,reload]);
 const mutate=async(action:"start"|BulkAction)=>{
   setBusy(true);setActionError("");
   try{if(action==="start")await intelligence.bulkStart();else if(job)await intelligence.bulkControl(action,job.generation);}
   catch(e){setActionError(errorText(e));}finally{reload();setBusy(false);}
 };
 const check=async()=>{
   setChecking(true);setConnection(null);
   try{setConnection(await intelligence.checkAiConnection());}catch(e){setConnection({ok:false,message:errorText(e)});}finally{setChecking(false);}
 };
 const percent=job&&job.total?Math.floor(job.processed/job.total*100):0;
 const states={RUNNING:"Running",PAUSED:"Paused",COMPLETED:"Finished",CANCELLED:"Cancelled"};
 return <section className={panel+" space-y-3"} aria-label="Bulk collectible analysis">
   <div className="flex flex-wrap justify-between gap-2 items-start"><div><p className="text-xs uppercase tracking-widest text-amber-400">Operator tools</p><h2 className="text-lg font-semibold">Bulk collectible analysis</h2><p className="text-sm text-gray-400">Research every available finish of the five premium rarities, including unpriced cards. The server continues after you close this page.</p></div>{job&&<span className="rounded-full bg-gray-800 px-3 py-1 text-xs text-amber-200">{states[job.status]}</span>}</div>
   <p className="text-xs text-gray-400">Up to {catalogPrintings.toLocaleString()} printing reports in the current catalog. Completed reports for the same source snapshot are skipped; the scheduled daily limit does not apply. AI usage depends on your provider plan.</p>
   {configuration&&<div className="rounded-lg border border-gray-700 bg-gray-950/70 p-3 space-y-2">
     <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs uppercase tracking-wide text-gray-400">Effective AI configuration</p><p className="text-sm text-gray-200">Model: {configuration.model??"Invalid setting"} · Search: {configuration.searchProvider??"Invalid setting"} · API key: {configuration.hasApiKey?"Set (not verified)":"Missing"}</p></div><button type="button" className={button} disabled={checking} onClick={()=>void check()}>{checking?"Checking…":"Check AI connection"}</button></div>
     <p className="text-xs text-gray-400">Checks your API key, balance and model availability without paid search or generation. Pro and DeepSeek Search are defaults; optional environment overrides are not required.</p>
     {configuration.error&&<p role="alert" className="text-sm text-red-300">{configuration.error}</p>}
     {connection&&<p role="status" className={"text-sm "+(connection.ok?"text-emerald-300":"text-red-300")}>{connection.message}</p>}
   </div>}
   {error&&<ErrorBox error={error} retry={reload}/>}{actionError&&<p role="alert" className="text-sm text-red-300">{actionError}</p>}
   {job&&<div className="space-y-2" role="status" aria-live="polite">
     <div className="flex flex-wrap justify-between text-sm"><span>{job.processed.toLocaleString()} / {job.total.toLocaleString()} printings processed</span><strong>{percent}%</strong></div>
     <progress aria-label="Bulk research progress" max={job.total} value={job.processed} className="block w-full h-3 accent-amber-500"/>
     <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm"><span className="text-emerald-300">{job.completed} completed</span><span className="text-gray-300">{job.skipped} skipped</span><span className="text-amber-300">{job.unavailable} no evidence</span><span className="text-red-300">{job.failed} failed</span></div>
     <p className="text-xs text-gray-400">Source snapshot {dateTime(job.sourceUpdatedAt)}{job.finishedAt?` · ended ${dateTime(job.finishedAt)}`:""}</p>
     {job.current&&<p className="text-sm text-gray-300 break-words">Current: {job.current.label} · {variants[job.current.variant]}</p>}
     {job.message&&<p className="text-sm text-amber-200">{job.message}</p>}
     {job.sourceUpdatedAt!==asOf&&<p className="text-xs text-gray-400">The latest price snapshot has changed. This run stays on its original snapshot; its reports remain in each card’s research archive.</p>}
   </div>}
   <div className="flex flex-wrap gap-2">
     {(!job||(!active&&!paused))&&<button className={primary} disabled={busy||loading||!data?.configured||!asOf||!catalogPrintings} onClick={()=>void mutate("start")}>✦ Analyse All Collectibles</button>}
     {active&&<button className={button} disabled={busy||loading} onClick={()=>void mutate("pause")}>Pause</button>}
     {paused&&<button className={primary} disabled={busy||loading||!data?.configured} onClick={()=>void mutate("resume")}>Resume</button>}
     {(active||paused)&&<button className={button+" text-red-300"} disabled={busy||loading} onClick={()=>void mutate("cancel")}>Cancel</button>}
   </div>
   {(active||paused)&&<p className="text-xs text-gray-400">Pause or cancel stops new requests; the in-flight report may finish. Saved research is retained.</p>}
   {!!job?.failed&&<p className="text-xs text-gray-400">Resume continues remaining printings. To retry failed printings after correcting the provider, cancel and start again; the queue waits automatically for the 15-minute retry cooldown and skips completed reports for the same snapshot.</p>}
   {data&&!data.configured&&<p className="text-sm text-gray-400">Configure the AI provider to start or resume analysis.</p>}
 </section>;
}
function OverviewPanel({open,goScreen}:{open:OpenResearch;goScreen:()=>void}){
 const {data:overview,loading,error,reload}=useResource(intelligence.overview),[period,setPeriod]=useState(30),[previous,setPrevious]=useState(""),[busy,setBusy]=useState(false),[reportError,setReportError]=useState("");
 const data=overview?{...overview,aiConfigured:overview.isOperator===true&&overview.aiConfigured}:null;
 const [manage,setManage]=useState(false),[settingsRevision,setSettingsRevision]=useState(0);
 usePending(data?.report.status,reload);
 if(!data)return error?<ErrorBox error={error} retry={reload}/>:<Loading>Loading market indicators…</Loading>;
 const latest=data.windows.find(w=>w.days===7),breadth=latest?.compared?latest.rising/latest.compared*100:null;
 const report=previous?data.previous.find(r=>r.key===previous)?.report??data.report:data.report;
 const filtered=data.index.filter(p=>data.asOf&&Date.parse(p.date)>=Date.parse(data.asOf)-(period+0.1)*86400000);
 const baseline=filtered[0]?.index;
 const points=baseline?filtered.map(p=>({date:p.date,value:p.index/baseline*100,detail:`${p.compared} matched printings`})):[];
 const refresh=async()=>{setBusy(true);setReportError("");try{await intelligence.briefing();setPrevious("");reload();}catch(e){setReportError(errorText(e));}finally{setBusy(false);}};
 return <div className="space-y-4">
 {error&&<ErrorBox error={error} retry={reload}/>}
 {data.asOf&&Date.now()-Date.parse(data.asOf)>2*86400000&&<p role="status" className="rounded border border-amber-700/50 bg-amber-950/30 p-3 text-sm text-amber-200">The latest completed price snapshot is more than two days old. Treat market signals as historical research until the next successful sync.</p>}
 <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400"><span>TCGCSV completed source snapshot · {dateTime(data.asOf)}</span><button className={button} onClick={reload} disabled={loading}>{loading?"Refreshing…":"Refresh prices"}</button></div>
 {data.isOperator===true&&<><button type="button" className={button} aria-expanded={manage} onClick={()=>setManage(v=>!v)}>Shared AI settings</button>{manage&&<GlobalSettingsPanel onSaved={()=>{setSettingsRevision(v=>v+1);reload();}}/>}<BulkResearchPanel key={settingsRevision} catalogPrintings={data.catalogPrintings} asOf={data.asOf} onFinished={reload}/></>}
 <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat label="Market regime" value={data.regime} detail="Based on comparable 7D breadth and median" color={data.regime==="Bullish"?"text-emerald-300":data.regime==="Bearish"?"text-red-300":"text-gray-100"}/><Stat label="AI sentiment index" value={score(data.report.payload?.sentiment.score??null)} detail={data.report.payload?`${data.report.payload.sentiment.samples.length} classified excerpts · ${data.report.payload.sentiment.confidence} confidence`:"No source-cited reading yet"}/><Stat label="7D median price change" value={change(latest?.change??null)} detail={daysLabel(latest?.from??null,data.asOf)} color={tone(latest?.change??null)}/><Stat label="Market breadth" value={breadth===null?"—":breadth.toFixed(1)+"%"} detail={latest?.compared?`${latest.rising} rising · ${latest.falling} falling · ${latest.unchanged} unchanged`:"No comparable printings"}/></div>
 <div className="grid grid-cols-1 lg:grid-cols-[1.65fr_1fr] gap-3"><div className={panel+" space-y-3"}><div className="flex items-start justify-between flex-wrap gap-2"><div><h2 className="font-semibold text-lg">Premium Lorcana market index</h2><p className="text-xs text-gray-400">Chained median returns of matched printings · normalized to 100</p></div><div className="flex gap-1">{[7,30,90].map(p=><button className={p===period?primary:button} key={p} onClick={()=>setPeriod(p)} aria-pressed={p===period}>{p}D</button>)}</div></div>{points.length>1&&<p className="text-2xl font-semibold">{points.at(-1)!.value.toFixed(2)} <span className={"text-sm "+tone(points.at(-1)!.value-100)}>{change(points.at(-1)!.value-100)} over displayed span</span></p>}<Graph points={points} format={v=>v.toFixed(1)} label="Normalized Lorcana market price index"/><p className="text-xs text-gray-400">{data.priced.toLocaleString()} latest priced printings of {data.catalogPrintings.toLocaleString()} premium catalog finishes. Actual dates and matched coverage vary; this is not a volume-weighted market index.</p><div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{data.windows.map(w=><div key={w.days} className="rounded-md border border-gray-700 bg-gray-950 p-2"><p className="text-xs text-gray-400">{windowLabel(w.days)} median</p><strong className={tone(w.change)}>{change(w.change)}</strong><p className="text-xs text-gray-500">{w.compared} compared</p></div>)}</div></div>
 <div className={panel+" space-y-3"}><div className="flex items-center justify-between gap-2 flex-wrap"><h2 className="text-lg font-semibold">AI daily briefing</h2><span className="rounded-full border border-gray-700 px-2 py-1 text-xs text-gray-400">{report.payload?.confidence??"Insufficient"} confidence</span></div>{data.previous.length>0&&<label className="block text-xs text-gray-400">Report archive <select className={field+" block w-full mt-1"} value={previous} onChange={e=>setPrevious(e.target.value)}><option value="">Latest snapshot</option>{data.previous.map(r=><option key={r.key} value={r.key}>{dateTime(r.report.payload?.sourceUpdatedAt??r.report.updatedAt)}</option>)}</select></label>}{!previous&&<ReportStatus report={report} configured={data.aiConfigured&&!!data.asOf} onRefresh={refresh} busy={busy} error={reportError}/>} {report.payload&&<><p className="text-xs text-gray-400">Price snapshot {dateTime(report.payload.sourceUpdatedAt)} · generated {dateTime(report.payload.generatedAt)}</p><ReportBody payload={report.payload}/></>}</div></div>
 {report.payload&&<EvidenceList payload={report.payload}/>}
 <div className={panel}><div className="flex justify-between items-center flex-wrap gap-2"><h2 className="text-lg font-semibold">Research opportunities</h2><button className={button} onClick={goScreen}>View screener →</button></div><OpportunitiesTable items={data.top} open={open} compact/></div>
 <div className="grid gap-3 md:grid-cols-2"><Leaders title="Strongest sets" rows={data.strongestSets}/><Leaders title="Strongest rarities" rows={data.strongestRarities}/></div>
 </div>;
}
const filterLabels=[
 ["all","All opportunities","Every currently priced premium printing, regardless of research status or signal."],
 ["buy","Buy candidates","Not on risk watch; fundamentals ≥70/100, evidence coverage ≥65%, sentiment ≥60/100, and price at least 5% below its observed 30-day median."],
 ["hold","Watch / hold","Fundamentals ≥70/100 with at least 50% evidence coverage, but not a risk watch or full buy candidate."],
 ["risk","Risk watchlist","At least 25% below the recorded price high, or a 7-day decline of at least 10% combined with sentiment ≤40/100."],
 ["momentum","Momentum opportunities","Price rose at least 5% over seven days. This is a price signal, not proof of strong fundamentals."],
 ["collector","Long-term collectibles","Fundamentals ≥70/100 and evidence coverage ≥50%. Can overlap with other categories; not a price forecast."],
 ["competitive","Competitive opportunities","Competitive-demand factor assessed at ≥70/100 from source evidence."],
 ["undervalued","Potential value","Fundamentals ≥70/100 and price at least 5% below its observed 30-day median; does not require the full buy-candidate criteria."],
 ["research","Research needed","No qualifying buy, hold, risk or momentum signal yet; more evidence or price history may be needed."],
] as const;
const screenerDefaults={category:"all",search:"",rarity:"",minPrice:"1",maxPrice:"",page:1};
const csv=(value:string)=>value.split(",").filter(Boolean);
const categoryOptions=filterLabels.filter(([key])=>key!=="all");
type PriceInputs={minPrice:string;maxPrice:string};
function priceError(prices:PriceInputs){
 const min=prices.minPrice===""?0:Number(prices.minPrice),max=prices.maxPrice===""?1e9:Number(prices.maxPrice);
 if(!Number.isFinite(min)||!Number.isFinite(max)||min<0||max<0||min>1e9||max>1e9)return "Enter prices from 0 to 1,000,000,000 USD.";
 return min>max?"Minimum price cannot exceed maximum price.":"";
}
type DropdownOption={value:string;label:string;description?:string};
function ScreenerMultiSelect({label,emptyLabel,options,selected,onToggle}:{label:string;emptyLabel:string;options:DropdownOption[];selected:string[];onToggle:(value:string)=>void}){
 const id=useId(),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),[expanded,setExpanded]=useState(false);
 useEffect(()=>{
   if(!expanded)return;
   const outside=(event:MouseEvent)=>{if(!root.current?.contains(event.target as Node))setExpanded(false);};
   document.addEventListener("click",outside);
   return()=>document.removeEventListener("click",outside);
 },[expanded]);
 const summary=selected.length===0?emptyLabel:selected.length===1?options.find(option=>option.value===selected[0])?.label??selected[0]:`${selected.length} selected`;
 return <div ref={root} className="relative min-w-0" onKeyDown={event=>{if(expanded&&event.key==="Escape"){event.stopPropagation();event.preventDefault();setExpanded(false);trigger.current?.focus();}}}>
   <span id={id+"-label"} className="block text-xs font-medium text-gray-400 mb-1">{label}</span>
   <button ref={trigger} type="button" className={mobileField+" flex w-full min-h-[44px] items-center justify-between gap-2 text-left hover:border-gray-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"} aria-labelledby={id+"-label "+id+"-summary"} aria-expanded={expanded} aria-controls={expanded?id+"-options":undefined} onClick={()=>setExpanded(value=>!value)}>
     <span id={id+"-summary"} className="truncate">{summary}</span><svg aria-hidden="true" className={"h-4 w-4 shrink-0 text-gray-400 "+(expanded?"rotate-180":"")} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m5 7.5 5 5 5-5"/></svg>
   </button>
   {expanded&&<div id={id+"-options"} role="group" aria-labelledby={id+"-label"} className="mt-1 rounded-lg border border-gray-700 bg-gray-900 p-2 shadow-lg md:absolute md:inset-x-0 md:top-full md:z-30 md:min-w-[220px]">
     <p className="px-2 pb-1 text-xs text-gray-400">{selected.length?"Matches any selected option.":"Choose any combination."}</p>
     <div className="max-h-72 overflow-y-auto">{options.map(({value,label:optionLabel,description},index)=><label key={value} className="flex min-h-[44px] items-center gap-2 rounded-md px-2 py-1.5 text-sm cursor-pointer hover:bg-gray-800" title={description}>
       <input type="checkbox" checked={selected.includes(value)} onChange={()=>onToggle(value)} aria-label={optionLabel} aria-describedby={description?id+"-hint-"+index:undefined} className="accent-amber-500 w-4 h-4 shrink-0"/><span>{optionLabel}</span>{description&&<span id={id+"-hint-"+index} className="sr-only">{description}</span>}
     </label>)}</div>
   </div>}
 </div>;
}
function Screener({open}:{open:OpenResearch}){
 const desktop=useMediaQuery(DESKTOP_QUERY),[sheetOpen,setSheetOpen]=useState(false),filterTrigger=useRef<HTMLButtonElement>(null);
 const [draftSearch,setDraftSearch]=useState(""),[prices,setPrices]=useState<PriceInputs>({minPrice:screenerDefaults.minPrice,maxPrice:screenerDefaults.maxPrice});
 const [filters,setFilters]=useState(screenerDefaults);
 const debouncedSearch=useDebouncedValue(draftSearch.trim()),debouncedPrices=useDebouncedValue(prices);
 useEffect(()=>setFilters(f=>f.search===debouncedSearch?f:{...f,search:debouncedSearch,page:1}),[debouncedSearch]);
 useEffect(()=>{
   if(priceError(debouncedPrices))return;
   const minPrice=debouncedPrices.minPrice||"0",maxPrice=debouncedPrices.maxPrice;
   setFilters(f=>f.minPrice===minPrice&&f.maxPrice===maxPrice?f:{...f,minPrice,maxPrice,page:1});
 },[debouncedPrices]);
 useEffect(()=>{if(desktop)setSheetOpen(false);},[desktop]);
 const closeSheet=useCallback(()=>{setSheetOpen(false);filterTrigger.current?.focus();},[]);
 const load=useCallback(()=>intelligence.opportunities(filters),[filters]);
 const {data,error,loading,reload}=useResource(load);
 const selectedCategories=filters.category==="all"?[]:csv(filters.category),selectedRarities=csv(filters.rarity);
 const invalidPrices=priceError(prices);
 const pending=draftSearch.trim()!==filters.search||(!invalidPrices&&((prices.minPrice||"0")!==filters.minPrice||prices.maxPrice!==filters.maxPrice));
 const filterCount=selectedCategories.length+selectedRarities.length+Number(prices.minPrice!==screenerDefaults.minPrice)+Number(prices.maxPrice!==screenerDefaults.maxPrice);
 const selectedSummary=[selectedCategories.length?`${selectedCategories.length} ${selectedCategories.length===1?"category":"categories"}`:"All opportunities",selectedRarities.length?`${selectedRarities.length} ${selectedRarities.length===1?"rarity":"rarities"}`:"All premium rarities"].join(" · ");
 const toggleCategory=(value:string)=>setFilters(f=>{
   const values=new Set(f.category==="all"?[]:csv(f.category));if(values.has(value))values.delete(value);else values.add(value);
   return {...f,category:categoryOptions.filter(([key])=>values.has(key)).map(([key])=>key).join(",")||"all",page:1};
 });
 const toggleRarity=(value:string)=>setFilters(f=>{
   const values=new Set(csv(f.rarity));if(values.has(value))values.delete(value);else values.add(value);
   return {...f,rarity:INTELLIGENCE_RARITIES.filter(rarity=>values.has(rarity)).join(","),page:1};
 });
 const resetFilters=()=>{setPrices({minPrice:screenerDefaults.minPrice,maxPrice:screenerDefaults.maxPrice});setFilters(f=>({...f,category:"all",rarity:"",minPrice:screenerDefaults.minPrice,maxPrice:screenerDefaults.maxPrice,page:1}));};
 const filterFields=<div className="space-y-4">
   <div className="flex items-center justify-between gap-2"><p className="text-xs text-gray-400">Filters apply automatically. Choose any combination.</p><button type="button" className={button+" shrink-0"} onClick={resetFilters} disabled={!filterCount}>Clear filters</button></div>
   <div className="grid items-start gap-3 md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
     <ScreenerMultiSelect label="Opportunity categories" emptyLabel="All opportunities" options={categoryOptions.map(([value,label,description])=>({value,label,description}))} selected={selectedCategories} onToggle={toggleCategory}/>
     <ScreenerMultiSelect label="Rarity" emptyLabel="All premium rarities" options={INTELLIGENCE_RARITIES.map(value=>({value,label:value}))} selected={selectedRarities} onToggle={toggleRarity}/>
     <div className="grid grid-cols-2 gap-2 min-w-0 md:col-span-2 lg:col-span-1"><label className="text-xs font-medium text-gray-400 min-w-0">Min price (USD)<input className={mobileField+" block w-full mt-1 min-h-[44px]"} type="number" inputMode="decimal" min="0" max="1000000000" step=".01" value={prices.minPrice} onChange={e=>setPrices(p=>({...p,minPrice:e.target.value}))}/></label><label className="text-xs font-medium text-gray-400 min-w-0">Max price (USD)<input className={mobileField+" block w-full mt-1 min-h-[44px]"} type="number" inputMode="decimal" min="0" max="1000000000" step=".01" value={prices.maxPrice} onChange={e=>setPrices(p=>({...p,maxPrice:e.target.value}))} placeholder="No max"/></label>{invalidPrices&&<p role="alert" className="col-span-2 text-red-300 text-xs">{invalidPrices} Showing the last valid price range.</p>}</div>
   </div>
   <details className="rounded-md border border-gray-700 bg-gray-950 p-3"><summary className="cursor-pointer text-sm text-amber-300 font-medium">ⓘ About research categories</summary><dl className="grid gap-3 mt-3 md:grid-cols-2">{filterLabels.map(([value,label,description])=><div key={value}><dt className="text-sm font-semibold text-gray-200">{label}</dt><dd className="text-xs text-gray-400 mt-1">{description}</dd></div>)}</dl><p className="text-xs text-gray-500 mt-3">Historical prices and cited evidence are research inputs, not guaranteed returns. Some filters can overlap.</p></details>
 </div>;
 return <div className="space-y-3"><div className={panel+" space-y-3"}><h2 className="text-lg font-semibold">Opportunity screener</h2><p className="text-sm text-gray-400"><span className="md:hidden">Price signals for premium printings, with AI fundamentals and sentiment when available.</span><span className="hidden md:inline">Price statistics across premium collectible printings. Buy candidates require researched fundamentals, sentiment and a historical-price discount. Unresearched printings remain price-only.</span></p>
   <div className="flex items-end gap-2"><label className="text-xs text-gray-400 flex-1 min-w-0">Search card / set<input type="search" className={mobileField+" block w-full mt-1 min-h-[44px]"} value={draftSearch} maxLength={160} onChange={e=>setDraftSearch(e.target.value)} placeholder="Card name, set or number"/></label>{!desktop&&<button ref={filterTrigger} type="button" aria-haspopup="dialog" aria-expanded={sheetOpen} className={button+" shrink-0 min-h-[44px] font-semibold"} onClick={()=>setSheetOpen(true)}>Filters{filterCount?` (${filterCount})`:""}</button>}</div>
   <p className="text-xs text-gray-400" aria-live="polite">{selectedSummary}{pending?" · Updating…":""}</p>
   {desktop?filterFields:<FilterSheet open={sheetOpen} onClose={closeSheet} title="Opportunity filters" resultCount={!loading&&!pending&&!error?data?.total:undefined}>{filterFields}</FilterSheet>}
 </div>
 {error&&<ErrorBox error={error} retry={reload}/>}
 {!data?(error?null:<Loading>Loading opportunities…</Loading>):<div className={panel} aria-busy={loading||pending}><p className="text-xs text-gray-400">{data.total.toLocaleString()} matched printings · source {dateTime(data.asOf)} {(loading||pending)&&"· Updating…"}</p><OpportunitiesTable open={open} items={data.items}/><div className="flex items-center justify-between gap-2 pt-3"><button className={button} disabled={loading||pending||filters.page<=1} onClick={()=>setFilters(f=>({...f,page:f.page-1}))}>Previous</button><p className="text-sm text-gray-400 text-center">Page {data.page} of {Math.max(1,Math.ceil(data.total/data.limit))}</p><button className={button} disabled={loading||pending||data.page*data.limit>=data.total} onClick={()=>setFilters(f=>({...f,page:f.page+1}))}>Next</button></div></div>}
 </div>;
}
function GlobalSettingsPanel({onSaved}:{onSaved:()=>void}){
 const {data,error,reload}=useResource(intelligence.globalSettings);
 const [settings,setSettings]=useState<AiSettings|null>(null),[mode,setMode]=useState<GlobalAiSettings["mode"]|null>(null),[key,setKey]=useState("");
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[failure,setFailure]=useState("");
 if(!data)return error?<ErrorBox error={error} retry={reload}/>:<Loading>Loading shared AI settings…</Loading>;
 const draft=settings??data.settings??aiDefault,selected=mode??data.mode;
 const save=async(e:FormEvent)=>{
   e.preventDefault();setBusy(true);setNotice("");setFailure("");const value=key;setKey("");
   try{await intelligence.saveGlobalSettings(selected==="stored"?{mode:selected,settings:draft,...(value?{key:value}:{})}:{mode:selected});setMode(null);setSettings(null);setNotice("Shared AI settings saved for new runs.");reload();onSaved();}
   catch(e){setFailure(errorText(e));}finally{setBusy(false);}
 };
 return <form className={panel+" space-y-3 text-sm"} onSubmit={save}>
   <h2 className="font-semibold">Shared AI credentials and defaults</h2>
   <p>Operators can use shared credentials manually. Scheduled jobs use the current settings for each new report.</p>
   {error&&<ErrorBox error={error} retry={reload}/>}{failure&&<p role="alert">{failure}</p>}{notice&&<p role="status">{notice}</p>}
   {!data.storageAvailable&&<p>Deployment encryption is unavailable. Stored credentials cannot be used.</p>}
   <fieldset disabled={busy} className="space-y-3">
   <label>Credential source<select className={field+" block"} value={selected} onChange={e=>{setMode(e.target.value as GlobalAiSettings["mode"]);setKey("");}}><option value="environment">Use server environment (remove stored key)</option><option value="stored">Use an encrypted stored key (no fallback)</option><option value="disabled">Disable shared AI and remove stored key</option></select></label>
   {selected==="stored"&&<><AiSettingsFields settings={draft} metadata={data} onChange={setSettings} chooseProvider personal={false}/><label>New shared provider key<input className={field+" block w-full"} type="password" autoComplete="off" maxLength={512} value={key} onChange={e=>setKey(e.target.value)} placeholder={data.mode==="stored"&&data.hasKey?"Blank keeps the current key":"Required for stored mode"}/></label></>}
   <button className={primary} disabled={selected==="stored"&&!data.storageAvailable}>Save shared AI settings</button>
   </fieldset>
 </form>;
}
function PersonalResearchPanel({cardId,variant}:{cardId:string;variant:InventoryVariant}){
 const settingsResource=useResource(intelligence.personalSettings);
 const load=useCallback(()=>intelligence.personalReport(cardId,variant),[cardId,variant]);
 const {data:view,error:reportError,loading:reportLoading,reload:poll,setData:setReport}=useResource(load);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const [defaults,setDefaults]=useState<AiSettings|null>(null),[overrides,setOverrides]=useState<AiSettings|null>(null),[key,setKey]=useState("");
 usePending(view?.status,poll);
 const data=settingsResource.data,draft=defaults??data?.settings,run=overrides??data?.settings;
 const save=async(remove=false)=>{
   setBusy(true);setError("");setNotice("");const value=key;setKey("");
   try{await intelligence.savePersonalSettings(remove?{key:null}:{settings:draft,...(value?{key:value}:{})});setDefaults(null);setOverrides(null);settingsResource.reload();setNotice(remove?"Personal key removed. Saved reports remain readable.":"Personal defaults saved.");}
   catch(e){setError(errorText(e));}finally{setBusy(false);}
 };
 const start=async()=>{
   if(!run)return;
   const {model,effort,search,depth}=run;
   setBusy(true);setError("");setNotice("");
   try{setReport(await intelligence.personalResearch(cardId,variant,{model,effort,search,depth}));}
   catch(e){setError(errorText(e));}finally{setBusy(false);}
 };
 return <section className={panel+" space-y-3 text-sm"}>
   <h2 className="text-lg font-semibold">Private exact-printing analysis</h2>
   <p>Only your key pays for private model calls. No holdings, wishlist, or account details are sent. Public evidence from existing shared reports can be reused without a new search.</p>
   {settingsResource.error&&<ErrorBox error={settingsResource.error} retry={settingsResource.reload}/>}{reportError&&<ErrorBox error={reportError} retry={poll}/>}
   {error&&<p role="alert" className="text-red-300">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {data&&draft&&run&&<>
   {!data.storageAvailable&&<p>Personal key storage is unavailable. Saved reports remain readable.</p>}
   <details open={!data.hasKey||undefined} className="rounded border border-gray-700 p-3">
   <summary className="cursor-pointer">Personal AI defaults and key</summary>
   <form className="mt-3" onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy} className="space-y-3">
    <AiSettingsFields settings={draft} metadata={data} onChange={setDefaults} chooseProvider/>
    <label>New personal provider key<input className={field+" block w-full"} type="password" autoComplete="off" maxLength={512} value={key} onChange={e=>setKey(e.target.value)} placeholder={data.hasKey?"Blank keeps the current key":"Enter your provider key"}/></label>
    <div className="flex flex-wrap gap-2"><button className={button} disabled={!data.storageAvailable}>Save personal defaults</button>{data.hasKey&&<button type="button" className={button} onClick={()=>void save(true)}>Delete personal key</button>}</div>
   </fieldset></form></details>
   {data.hasKey&&data.storageAvailable&&<fieldset disabled={busy||reportLoading||view?.status==="PENDING"} className="space-y-3"><legend>Overrides for this run ({run.provider})</legend>
    <AiSettingsFields settings={run} metadata={data} onChange={setOverrides}/>
    <button type="button" className={primary} onClick={()=>void start()}>Run private analysis</button>
   </fieldset>}
   </>}
   {view&&<ReportStatus report={view} configured={false} onRefresh={poll} busy={busy} error=""/>}
   {view?.payload&&<><ReportBody payload={view.payload}/><EvidenceList payload={view.payload}/></>}
 </section>;
}
function ResearchPanel({cardId,variant,open,personal}:{cardId:string;variant:InventoryVariant;open:OpenResearch;personal:boolean}){
 const [draft,setDraft]=useState("");
 const search=useDebouncedValue(draft.trim());
 const searchLoader=useCallback(()=>intelligence.search(search),[search]);
 const suggestions=useResource(searchLoader);
 const cardLoader=useCallback(()=>cardId?intelligence.card(cardId,variant):Promise.resolve(null),[cardId,variant]);
 const resource=useResource(cardLoader);
 const current=resource.data?.card.id===cardId&&resource.data.variant===variant?resource.data:null;
 const data=current?{...current,aiConfigured:current.isOperator===true&&current.aiConfigured}:null;
 const [showPrivate,setShowPrivate]=useState(personal);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[period,setPeriod]=useState(30);
 usePending(data?.report.status,resource.reload);
 useEffect(()=>{setError("");},[cardId,variant]);
 const choose=(c:IntelCard)=>{const v=availableInventoryVariants(c)[0];if(v)open(c.id,v);};
 const refresh=async()=>{setBusy(true);setError("");try{await intelligence.research(cardId,variant);resource.reload();}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 return <div className="space-y-3">
 <div className={panel+" space-y-3"}><h2 className="text-lg font-semibold">Exact-printing card research</h2><p className="text-sm text-gray-400">Search premium printings by card name, set or collector number. Choose the actual finish to keep different values and research separate.</p><input type="search" aria-label="Search research cards" className={mobileField+" w-full min-h-[44px]"} value={draft} maxLength={160} onChange={e=>setDraft(e.target.value)} placeholder="Search name, set or collector number"/>{(draft.trim()!==search||(suggestions.loading&&suggestions.data))&&<p role="status" className="text-xs text-gray-400">Searching…</p>}{suggestions.error&&<ErrorBox error={suggestions.error} retry={suggestions.reload}/>}
 {suggestions.loading&&!suggestions.data?<p role="status" className="text-gray-400 text-sm">Searching…</p>:<label className="text-xs text-gray-400 block">Matching printings <select className={field+" w-full mt-1"} aria-label="Select research card" disabled={draft.trim()!==search||suggestions.loading} value={cardId} onChange={e=>{const c=suggestions.data?.find(c=>c.id===e.target.value);if(c)choose(c);}}><option value="">Select a card</option>{data&&!suggestions.data?.some(c=>c.id===data.card.id)&&<option value={data.card.id}>{title(data.card)} · {data.card.cardNumber}</option>}{suggestions.data?.map(c=><option key={c.id} value={c.id}>{title(c)} · {c.setName} · {c.cardNumber}</option>)}</select></label>}
 {suggestions.data?.length===0&&<p className="text-sm text-gray-400">No matching premium cards.</p>}</div>
 {resource.error&&<ErrorBox error={resource.error} retry={resource.reload}/>}
 {cardId&&!data&&resource.loading&&<Loading>Loading printing research…</Loading>}
 {!cardId&&<div className={panel+" text-gray-400 text-sm"}>Select an exact card printing to see its research and price history.</div>}
 {data&&<><div className={panel+" space-y-3"}><div className="flex items-center justify-between flex-wrap gap-3"><div><p className="text-xs uppercase tracking-widest text-amber-400">Exact-printing research</p><h2 className="text-2xl font-semibold">{title(data.card)}</h2><p className="text-sm text-gray-400">{data.card.setName} · {data.card.cardNumber} · {data.card.rarity}</p></div><label className="text-xs text-gray-400">Finish<select className={field+" block mt-1"} value={variant} onChange={e=>open(cardId,e.target.value as InventoryVariant)}>{availableInventoryVariants(data.card).map(v=><option value={v} key={v}>{variants[v]}</option>)}</select></label></div><div className="flex items-center flex-wrap gap-2"><Signal item={data.opportunity}/><span className="text-sm text-gray-400">{data.opportunity.reason}</span></div><div className="grid grid-cols-2 lg:grid-cols-4 gap-2"><Stat label="Latest market price" value={money(data.technical.price)} detail={dateTime(data.technical.sourceUpdatedAt)}/><Stat label="30D historical median" value={data.technical.median30===null?"—":money(data.technical.median30)} detail="Reference only, not a price forecast"/><Stat label="Fundamental score" value={score(data.opportunity.fundamentalScore)} detail={data.opportunity.fundamentalCoverage+"% evidence weight assessed"}/><Stat label="AI sentiment score" value={score(data.opportunity.sentimentScore)} detail={data.report.payload?`${data.report.payload.sentiment.samples.length} classified excerpts`:"Awaiting source evidence"}/></div><Link to={`/database/${data.card.id}`} className="text-amber-300 text-sm hover:underline">View card in database →</Link></div>
 <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr] gap-3"><div className={panel+" space-y-3"}><h2 className="text-lg font-semibold">Fundamental scorecard</h2><p className="text-xs text-gray-400">Weighted assessed factors. No assumed print run, grade population or guaranteed return.</p>{data.report.payload?.pillars.length?data.report.payload.pillars.map(p=><div key={p.key}><div className="flex justify-between gap-2 text-sm"><span>{p.label} <span className="text-gray-500">({p.weight}%)</span></span><span className="font-semibold">{score(p.score)}</span></div><div className="h-2 rounded bg-gray-800 mt-1"><div className="h-2 rounded bg-amber-500" style={{width:(p.score??0)+"%"}}/></div><p className="text-xs text-gray-400 mt-1">{p.reason}<Cite payload={data.report.payload!} ids={p.sources}/></p></div>):<p className="py-4 text-sm text-gray-400">Generate AI card research to assess these factors.</p>}</div><div className={panel+" space-y-3"}><h2 className="text-lg font-semibold">Research thesis · {data.opportunity.confidence} confidence</h2><ReportStatus report={data.report} configured={data.aiConfigured} onRefresh={refresh} busy={busy} error={error}/>{data.report.payload&&<ReportBody payload={data.report.payload}/>}</div></div>
 <button type="button" className={button} aria-expanded={showPrivate} onClick={()=>setShowPrivate(v=>!v)}>Private AI analysis and settings</button>
 {showPrivate&&<PersonalResearchPanel key={`${cardId}:${variant}`} cardId={cardId} variant={variant}/>}
 {data.report.payload&&<EvidenceList payload={data.report.payload}/>}
 {!!data.archive?.length&&<div className={panel+" space-y-3"}><h2 className="text-lg font-semibold">Previous card research</h2><p className="text-xs text-gray-400">Compare saved research with today's price. Observed price change is not a realised return.</p>{data.archive.map(a=><details className="border-t border-gray-800 pt-2" key={a.key}><summary className="cursor-pointer text-sm text-amber-300">{dateTime(a.report.payload?.generatedAt??a.report.updatedAt)} · {a.opportunity?.signal??"Historical research"} · {change(a.changeSince)} since report</summary>{a.opportunity&&<p className="text-xs text-gray-400 my-2">Price then {money(a.opportunity.technical.price)} · Fundamentals {score(a.opportunity.fundamentalScore)} · Sentiment {score(a.opportunity.sentimentScore)}</p>}{a.report.payload&&<div className="mt-2 space-y-3"><ReportBody payload={a.report.payload}/><EvidenceList payload={a.report.payload}/></div>}</details>)}</div>}
 <div className={panel+" space-y-3"}><div className="flex justify-between gap-2 flex-wrap"><div><h2 className="text-lg font-semibold">Technical price analysis</h2><p className="text-xs text-gray-400">{data.technical.observations} positive priced observations, completed TCGCSV snapshots only</p></div><div className="flex gap-1">{[7,30,90].map(p=><button key={p} className={p===period?primary:button} aria-pressed={p===period} onClick={()=>setPeriod(p)}>{p}D</button>)}</div></div><Graph points={data.points.filter(p=>data.asOf&&Date.parse(p.date)>=Date.parse(data.asOf)-period*86400000).map(p=>({date:p.date,value:p.price}))} format={v=>money(v)} label="Historical exact-printing market price"/><div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{data.technical.changes.map(w=><Stat key={w.days} label={windowLabel(w.days)+" price change"} value={change(w.change)} color={tone(w.change)} detail={daysLabel(w.from,data.asOf)}/>)}</div><div className="grid grid-cols-2 md:grid-cols-3 gap-2">{[["7D observed average",money(data.technical.average7)],["30D observed average",money(data.technical.average30)],["Recorded range",data.technical.low===null?"—":money(data.technical.low)+" – "+money(data.technical.high)],["Drawdown from recorded high",change(data.technical.drawdown)],["Daily volatility (30D)",data.technical.volatility===null?"—":data.technical.volatility.toFixed(2)+"%"],["7D relative market performance",data.technical.relative7===null?"—":data.technical.relative7.toFixed(2)+" pp"]].map(([l,v])=><div key={l} className="rounded border border-gray-800 bg-gray-950 px-3 py-2"><p className="text-xs text-gray-400">{l}</p><p className="font-medium">{v}</p></div>)}</div><p className="text-xs text-gray-400">Missing observations are not filled with assumed prices. The recorded high/low is the available historical range, not guaranteed support or resistance.</p></div>
 </>}
 </div>;
}
function readTargets(userId:string|undefined):InventoryCountSet{
 const defaults={quantity:1,foilQuantity:1,holofoilQuantity:1};
 try{const t=JSON.parse(localStorage.getItem("collectorTargets:"+(userId??""))??"null");return t&&Object.keys(defaults).every(k=>Number.isSafeInteger(t[k])&&t[k]>=0&&t[k]<=2147483647)?{quantity:t.quantity,foilQuantity:t.foilQuantity,holofoilQuantity:t.holofoilQuantity}:defaults;}catch{return defaults;}
}
function AdvisorRows({items,open,mode}:{items:AdvisorCard[];open:OpenResearch;mode:"target"|"surplus"|"risk"}){
 if(!items.length)return <p className="text-sm text-gray-400 py-3">No matching currently priced holdings or wishlist entries.</p>;
 return <div className="divide-y divide-gray-800">{items.map(o=><div key={o.card.id+o.variant} className="flex flex-wrap items-center justify-between gap-2 py-3"><CardName card={o.card} variant={o.variant}/><div className="text-sm"><p>{money(o.technical.price)} · {mode==="target"?`Target ${money(o.target)} · Want ${o.desired}`:mode==="surplus"?`${o.surplus} copies beyond keep policy`:`${o.owned} owned`}</p><Signal item={o}/></div><ResearchButton item={o} open={open}/></div>)}</div>;
}
function AdvisorPanel({open}:{open:OpenResearch}){
 const {user}=useAuth(),quote=getDisplayQuote(),currency=quote?.currency??"USD",rate=quote?.usdRate??1;
 const [budget,setBudget]=useState("500"),[objective,setObjective]=useState<Objective>("collector"),[request,setRequest]=useState<AdvisorRequest>(()=>({budget:Math.floor(500/rate*100)/100,objective:"collector",targets:readTargets(user?.id)}));
 const loader=useCallback(()=>intelligence.advisor(request),[request]),{data,loading,error,reload}=useResource(loader);
 const submit=(e:FormEvent)=>{e.preventDefault();const n=Number(budget);if(Number.isFinite(n)&&n>=0)setRequest(r=>({...r,budget:Math.floor(n/rate*100)/100,objective,targets:readTargets(user?.id)}));};
 return <div className="space-y-3"><div className={panel+" space-y-3"}><p className="text-xs uppercase tracking-widest text-amber-400">Your portfolio</p><h2 className="text-xl font-semibold">Personal collection advisor</h2><p className="text-sm text-gray-400">Uses only your premium inventory, wishlist, collection targets and shared AI card research. Other rarities are excluded. The budget shortlist is calculated locally on the server; no personal inventory is sent to the AI provider.</p><form onSubmit={submit} className="flex flex-wrap items-end gap-3"><label className="text-xs text-gray-400">Budget ({currency})<input className={field+" block mt-1 w-36"} type="number" required min="0" max={Math.floor(1000000*rate)} step=".01" value={budget} onChange={e=>setBudget(e.target.value)}/></label><label className="text-xs text-gray-400">Objective<select className={field+" block mt-1"} value={objective} onChange={e=>setObjective(e.target.value as Objective)}><option value="collector">Long-term collection</option><option value="wishlist">Wishlist completion</option><option value="momentum">Momentum research</option></select></label><button className={primary} disabled={loading}>Build shortlist</button></form><p className="text-xs text-gray-400">Uses estimated market prices, excluding shipping, tax and fees. Wishlist targets are respected in the wishlist objective. Research only; no purchases or sales are made.</p></div>
 {error&&<ErrorBox error={error} retry={reload}/>}
 <label className={panel+" block text-sm"}><input type="checkbox" checked={!!request.usePrivateReports} onChange={e=>setRequest(r=>({...r,usePrivateReports:e.target.checked}))}/> Include my recent private reports in the shortlist (no model calls)</label>
 {!data?(error?null:<Loading>Evaluating your collection…</Loading>):<>
 <div className="grid grid-cols-2 md:grid-cols-4 gap-2"><Stat label="Budget" value={money(data.budget)}/><Stat label="Estimated allocation" value={money(data.spent)}/><Stat label="Remaining" value={money(data.remaining)}/><Stat label="Priced premium copies" value={data.pricedCopies.toLocaleString()} detail={data.unpricedCopies+" without price"}/></div>
 <div className={panel}><h2 className="text-lg font-semibold">Ranked acquisition shortlist</h2><p className="text-xs text-gray-400">Source snapshot {dateTime(data.asOf)} · greedy budget allocation, not a guaranteed valuation or optimal portfolio.</p>{loading&&<p role="status" className="text-sm text-gray-400">Refreshing…</p>}{data.shortlist.length===0?<p className="text-sm text-gray-400 py-5">No researched or qualifying candidates fit this goal and budget. Try wishlist completion or research more cards.</p>:<div className="divide-y divide-gray-800">{data.shortlist.map(o=><div key={o.card.id+o.variant} className="py-3"><div className="flex flex-wrap justify-between items-center gap-2"><CardName card={o.card} variant={o.variant}/><div><p className="font-medium">{money(o.total)} <span className="text-xs text-gray-400">{o.quantity} × {money(o.technical.price)}</span></p><Signal item={o}/></div><ResearchButton item={o} open={open}/></div><p className="text-sm text-gray-300 mt-2">{o.advisorReason} {o.owned} owned; {o.fundamentalScore===null?"fundamentals not assessed":`fundamental score ${o.fundamentalScore}/100`}.</p></div>)}</div>}</div>
 <div className={panel}><h2 className="font-semibold">Wishlist at target price</h2><AdvisorRows items={data.wishlistAtTarget} open={open} mode="target"/></div>
 <div className="grid lg:grid-cols-2 gap-3"><div className={panel}><h2 className="font-semibold">Surplus review / sell candidates</h2><p className="text-xs text-gray-400">Copies above keep policy with notable price change or risk.</p><AdvisorRows items={data.surplus} mode="surplus" open={open}/></div><div className={panel}><h2 className="font-semibold">Owned risk watchlist</h2><AdvisorRows items={data.risk} mode="risk" open={open}/></div></div>
 <div className={panel}><h2 className="font-semibold">Collection concentration by set</h2><p className="text-xs text-gray-400">Share of priced premium holdings, unpriced copies excluded.</p>{data.concentration.length?data.concentration.map(s=><div key={s.name} className="my-3"><div className="flex justify-between gap-2 text-sm"><span>{s.name}</span><span>{s.share.toFixed(1)}% · {money(s.value)}</span></div><div className="h-2 bg-gray-800 rounded mt-1"><div className="h-2 bg-amber-500 rounded" style={{width:s.share+"%"}}/></div></div>):<p className="text-sm py-3 text-gray-400">No priced premium holdings available.</p>}</div>
 </>}
 </div>;
}
export default function IntelligencePage(){
 const {user}=useAuth();
 const [params,setParams]=useSearchParams();
 const section=sections.find(([id])=>id===params.get("section"))?.[0]??"overview";
 const variant=(Object.keys(variants).includes(params.get("variant")??"")?params.get("variant"):"normal") as InventoryVariant;
 const go=(s:Section)=>setParams(s==="overview"?{}:{section:s});
 const open:OpenResearch=(id,v)=>setParams({section:"research",card:id,variant:v,...(params.get("personal")==="1"?{personal:"1"}:{})});
 return <main className="mx-auto w-full max-w-7xl min-w-0 space-y-4 p-3 md:p-6">
 <header className="flex flex-wrap justify-between items-start gap-2"><div><p className="text-xs uppercase tracking-widest text-amber-400">✦ AI Market Intelligence</p><h1 className="text-2xl md:text-3xl font-bold">Lorcana market radar</h1><p className="text-sm text-gray-400">Price history, source-cited sentiment and exact-printing research for premium collectibles.</p><div className="flex flex-wrap gap-1.5 mt-2" aria-label="Research rarities">{INTELLIGENCE_RARITIES.map(rarity=><span key={rarity} className="rounded-full bg-amber-950/40 border border-amber-700/40 px-2 py-0.5 text-xs text-amber-300">{rarity}</span>)}</div></div><div className="rounded-full border border-gray-700 px-3 py-1 text-xs text-gray-400">Members only · {getDisplayQuote()?.currency??"USD"}</div></header>
 <nav role="tablist" aria-label="Market intelligence sections" className="flex flex-wrap gap-2 border-b border-gray-800 pb-3">{sections.map(([s,label])=><button type="button" role="tab" aria-controls="intel-panel" id={`intel-tab-${s}`} aria-selected={s===section} className={s===section?primary:button} key={s} onClick={()=>go(s)}>{label}</button>)}</nav>
 <div key={user?.id} role="tabpanel" id="intel-panel" aria-labelledby={`intel-tab-${section}`} className="min-w-0">{section==="overview"?<OverviewPanel open={open} goScreen={()=>go("opportunities")}/>:section==="opportunities"?<Screener open={open}/>:section==="research"?<ResearchPanel cardId={params.get("card")??""} variant={variant} open={open} personal={params.get("personal")==="1"}/>:<AdvisorPanel open={open}/>}</div>
 <footer className="text-xs text-gray-500 border-t border-gray-800 pt-3">Market prices are estimates, not verified completed sales. Research signals are conditional and evidence-limited; no automatic trading or guaranteed returns.</footer>
 </main>;
}
