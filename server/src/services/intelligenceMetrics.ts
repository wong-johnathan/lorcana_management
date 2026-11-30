import { availableInventoryVariants, type InventoryVariant } from "./inventoryVariants.js";

// Investment research is deliberately limited to these catalog rarities.
// Keep the client list in client/src/utils/intelligenceRarities.ts in sync.
export const INTELLIGENCE_RARITIES = ["Iconic", "Enchanted", "Special", "Promo", "Epic"] as const;
export function isIntelligenceRarity(rarity: string): boolean {
  return INTELLIGENCE_RARITIES.some(value => value.toLowerCase() === rarity.toLowerCase());
}
export const DAY_MS = 86400000;
export const intelligenceVariants = ["normal", "foil", "holofoil"] as const;
export const quantityFields = { normal: "quantity", foil: "foilQuantity", holofoil: "holofoilQuantity" } as const;
export const variantLabels = { normal: "Normal", foil: "Cold Foil", holofoil: "Holofoil" } as const;
export const printKey = (cardId: string, variant: InventoryVariant) => cardId + ":" + variant;
export type IntelCard = {
  id: string; externalId: number; tcgPlayerId: number | null; name: string; subtitle: string;
  cardNumber: string; setName: string; setCode: string; setNumber: number | null; rarity: string;
  foilTypes: string[]; imageUrl: string; color: string; cardType: string; inkCost: number; abilities: string;
};
export type CardSummary = Pick<IntelCard, "id"|"name"|"subtitle"|"cardNumber"|"setName"|"setCode"|"rarity"|"foilTypes"|"imageUrl">;
export function cardSummary(card: IntelCard): CardSummary {
  const { id, name, subtitle, cardNumber, setName, setCode, rarity, foilTypes, imageUrl } = card;
  return { id, name, subtitle, cardNumber, setName, setCode, rarity, foilTypes, imageUrl };
}
export type MarketRun = { id: number; sourceUpdatedAt: Date };
export type SnapshotRow = { runId: number; productId: number; variant: string; marketPrice: unknown };
export type PricePoint = { runId: number; date: string; price: number };
export type PriceWindow = { days: number; from: string | null; to: string | null; change: number | null; compared: number; rising: number; falling: number; unchanged: number };
const windows = [1, 7, 30, 90] as const;
const round = (n: number) => Math.round(n * 100) / 100;
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x-y), mid = Math.floor(a.length/2);
  return a.length % 2 ? a[mid] : (a[mid-1]+a[mid])/2;
}
export function comparableRun(runs: MarketRun[], latest: MarketRun, days: number): MarketRun | null {
  const target = latest.sourceUpdatedAt.getTime() - days * DAY_MS;
  const candidates = runs.filter(r => r.id !== latest.id && r.sourceUpdatedAt < latest.sourceUpdatedAt)
    .sort((a,b) => Math.abs(+a.sourceUpdatedAt-target)-Math.abs(+b.sourceUpdatedAt-target) || +a.sourceUpdatedAt-+b.sourceUpdatedAt);
  const chosen = candidates[0];
  return chosen && Math.abs(+chosen.sourceUpdatedAt-target) <= DAY_MS && +latest.sourceUpdatedAt-+chosen.sourceUpdatedAt >= (days===1 ? DAY_MS/2 : (days-1)*DAY_MS) ? chosen : null;
}
export function snapshotVariant(card: IntelCard, raw: string): { variant: InventoryVariant; priority: number } | null {
  const available = availableInventoryVariants(card), value = raw.trim().toLowerCase();
  if (value==="normal" && available.has("normal")) return {variant:"normal",priority:3};
  if (value==="holofoil" && available.has("holofoil")) return {variant:"holofoil",priority:3};
  if (value==="cold foil" || value==="foil") {
    if (available.has("foil")) return {variant:"foil",priority:value==="cold foil"?2:1};
    if (available.has("holofoil")) return {variant:"holofoil",priority:value==="cold foil"?2:1};
  }
  return null;
}
export type Technical = {
  price: number | null; sourceUpdatedAt: string | null; observations: number;
  changes: { days: number; from: string | null; change: number | null }[];
  low: number | null; high: number | null; average7: number | null; average30: number | null;
  median30: number | null; volatility: number | null; drawdown: number | null; relative7: number | null;
};
export type Printing = { card: CardSummary; variant: InventoryVariant; technical: Technical; points: PricePoint[] };
export type MarketData = {
  run: MarketRun | null; runs: MarketRun[]; cards: IntelCard[]; byKey: Map<string, Printing>;
  windows: PriceWindow[]; index: { date: string; index: number; compared: number }[];
  priced: number; catalogPrintings: number; regime: string; strongestSets: {name:string;change:number;compared:number}[];
  strongestRarities: {name:string;change:number;compared:number}[];
};
function change(current: number, prior: number) { return round((current/prior-1)*100); }
function rawReturn(current: number, prior: number) {return current/prior-1;}
export function technicalFor(points: PricePoint[], runs: MarketRun[], relative: number | null = null, selectedRuns?: (MarketRun|null)[]): Technical {
  const latest = runs.at(-1), current = points.find(p=>p.runId===latest?.id), byRun = new Map(points.map(p=>[p.runId,p]));
  const changes = windows.map((days,i)=>{
    const prior=selectedRuns?selectedRuns[i]:latest?comparableRun(runs,latest,days):null, point=prior?byRun.get(prior.id):undefined;
    return {days,from:prior?.sourceUpdatedAt.toISOString()??null,change:current&&point?change(current.price,point.price):null};
  });
  const span=(days:number)=>latest?points.filter(p=>Date.parse(p.date)>=+latest.sourceUpdatedAt-days*DAY_MS):[];
  const enough=(ps:PricePoint[],minimum:number,days:number)=>ps.length>=minimum && Date.parse(ps.at(-1)!.date)-Date.parse(ps[0].date)>=(days-1)*DAY_MS;
  const p7=span(7),p30=span(30),range=points.map(p=>p.price);
  const avg=(ps:PricePoint[])=>round(ps.reduce((sum,p)=>sum+p.price,0)/ps.length);
  const within30=enough(p30,15,21),within7=enough(p7,4,5);
  const dailyReturns=p30.slice(1).flatMap((p,i)=>Date.parse(p.date)-Date.parse(p30[i].date)<=DAY_MS*1.5?[rawReturn(p.price,p30[i].price)*100]:[]);
  const mean=dailyReturns.length?dailyReturns.reduce((a,b)=>a+b,0)/dailyReturns.length:0;
  const high=range.length?Math.max(...range):null,low=range.length?Math.min(...range):null,change7=changes.find(c=>c.days===7)!.change;
  return {price:current?.price??null,sourceUpdatedAt:current?.date??null,observations:points.length,changes,low,high,
    average7:within7?avg(p7):null,average30:within30?avg(p30):null,median30:within30?round(median(p30.map(p=>p.price))!):null,
    volatility:dailyReturns.length>=7?round(Math.sqrt(dailyReturns.reduce((sum,v)=>sum+(v-mean)**2,0)/dailyReturns.length)):null,
    drawdown:current&&high!==null?change(current.price,high):null,relative7:change7!==null&&relative!==null?round(change7-relative):null};
}
export function buildMarket(catalog: IntelCard[], runsInput: MarketRun[], rows: SnapshotRow[]): MarketData {
  const cards=catalog.filter(c=>isIntelligenceRarity(c.rarity));
  const runs=[...runsInput].sort((a,b)=>+a.sourceUpdatedAt-+b.sourceUpdatedAt),run=runs.at(-1)??null;
  const productCards=new Map<number,IntelCard>(),byCard=new Map(cards.map(c=>[c.id,c]));
  // One upstream product contributes once. Prefer the canonical LorcanaJSON row
  // over supplemental IDs if the catalog still has both.
  for(const c of [...cards].sort((a,b)=>Number(b.externalId>0)-Number(a.externalId>0)||a.id.localeCompare(b.id))) {
    if(c.tcgPlayerId!==null&&!productCards.has(c.tcgPlayerId))productCards.set(c.tcgPlayerId,c);
  }
  const dates=new Map(runs.map(r=>[r.id,r.sourceUpdatedAt.toISOString()]));
  const buckets=new Map<string,Map<number,PricePoint&{priority:number}>>();
  for(const row of rows){
    const card=productCards.get(row.productId),date=dates.get(row.runId),price=Number(row.marketPrice);
    if(!card||!date||row.marketPrice===null||!Number.isFinite(price)||price<=0)continue;
    const match=snapshotVariant(card,row.variant);if(!match)continue;
    const key=printKey(card.id,match.variant), bucket=buckets.get(key)??new Map();
    const old=bucket.get(row.runId);
    if(!old||match.priority>old.priority)bucket.set(row.runId,{runId:row.runId,date,price,priority:match.priority});
    buckets.set(key,bucket);
  }
  const priceByRun=new Map<number, Map<string,number>>(runs.map(r=>[r.id,new Map()]));
  for(const [key,bucket] of buckets)for(const p of bucket.values())priceByRun.get(p.runId)!.set(key,p.price);
  const current=run?priceByRun.get(run.id)!:new Map<string,number>();
  const seriesReturns=(from:Map<string,number>,to:Map<string,number>)=>[...to].flatMap(([key,p])=>from.has(key)?[rawReturn(p,from.get(key)!)]:[]);
  const selectedRuns=windows.map(days=>run?comparableRun(runs,run,days):null);
  const comparisons:PriceWindow[]=windows.map((days,i)=>{
    const prior=selectedRuns[i];
    const returns=prior?seriesReturns(priceByRun.get(prior.id)!,current):[];
    const rising=returns.filter(r=>r>0).length,falling=returns.filter(r=>r<0).length,m=median(returns);
    return {days,from:prior?.sourceUpdatedAt.toISOString()??null,to:run?.sourceUpdatedAt.toISOString()??null,change:m===null?null:round(m*100),compared:returns.length,rising,falling,unchanged:returns.length-rising-falling};
  });
  const w7=comparisons[1],breadth=w7.compared?w7.rising/w7.compared:0;
  const regime=w7.change===null?"Insufficient history":w7.compared<30||w7.compared<current.size*0.25?"Insufficient coverage":breadth>=0.55&&w7.change>0?"Bullish":w7.falling/w7.compared>=0.55&&w7.change<0?"Bearish":"Mixed";
  const byKey=new Map<string,Printing>(),setMoves=new Map<string,number[]>(),rarityMoves=new Map<string,number[]>();
  for(const [key,bucket] of buckets){
    const cut=key.lastIndexOf(":"),card=byCard.get(key.slice(0,cut))!,variant=key.slice(cut+1) as InventoryVariant;
    const points=[...bucket.values()].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)).map(({priority,...point})=>point);
    const technical=technicalFor(points,runs,w7.change,selectedRuns);
    byKey.set(key,{card:cardSummary(card),variant,technical,points});
    const seven=technical.changes[1].change;
    if(seven!==null){
      for(const [map,name] of [[setMoves,card.setName],[rarityMoves,card.rarity]] as const){
        const a=map.get(name)??[];a.push(seven);map.set(name,a);
      }
    }
  }
  let level=100;
  const index:MarketData["index"]=[];
  for(let i=0;i<runs.length;i++){
    const r=runs[i],before=runs[i-1],price=priceByRun.get(r.id)!;
    if(i===0){if(price.size)index.push({date:r.sourceUpdatedAt.toISOString(),index:100,compared:price.size});continue;}
    const returns=seriesReturns(priceByRun.get(before.id)!,price),m=median(returns);
    if(m===null){index.length=0;level=100;if(price.size)index.push({date:r.sourceUpdatedAt.toISOString(),index:100,compared:price.size});continue;}
    level*=1+m;
    if(index.length===0)index.push({date:before.sourceUpdatedAt.toISOString(),index:100,compared:returns.length});
    index.push({date:r.sourceUpdatedAt.toISOString(),index:round(level),compared:returns.length});
  }
  const leaders=(map:Map<string,number[]>)=>[...map].map(([name,values])=>({name,change:round(median(values)!),compared:values.length})).filter(v=>v.compared>=3).sort((a,b)=>b.change-a.change).slice(0,5);
  return {run,runs,cards,byKey,windows:comparisons,index,priced:current.size,catalogPrintings:cards.reduce((sum,c)=>sum+availableInventoryVariants(c).size,0),regime,strongestSets:leaders(setMoves),strongestRarities:leaders(rarityMoves)};
}
