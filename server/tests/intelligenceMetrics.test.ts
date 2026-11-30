import { describe,it,expect } from "vitest";
import { buildMarket, cardSummary, comparableRun, DAY_MS, median, printKey, snapshotVariant, technicalFor, type IntelCard, type MarketRun, type SnapshotRow } from "../src/services/intelligenceMetrics.js";
import { buildAdvisor, matchesCategory, opportunityFor, rankOpportunities, type Opportunity, type ReportView } from "../src/services/intelligenceService.js";
import { validateResearch, type ResearchRequest, type Evidence } from "../src/services/intelligenceAI.js";

export function makeCard(id="a",overrides:Partial<IntelCard>={}):IntelCard{
 return {id,externalId:1,tcgPlayerId:1,name:"Elsa",subtitle:"Winter",cardNumber:"1/204",setName:"First",setCode:"1",setNumber:1,rarity:"Enchanted",foilTypes:["None","Silver","Lava"],imageUrl:"",color:"Amethyst",cardType:"Character",inkCost:8,abilities:"",...overrides};
}
const end=new Date("2026-11-30T00:00:00Z");
const runs:MarketRun[]=Array.from({length:91},(_,i)=>({id:i+1,sourceUpdatedAt:new Date(+end-(90-i)*DAY_MS)}));
const cards=[makeCard(),makeCard("b",{externalId:2,tcgPlayerId:2,foilTypes:["Lava"],name:"Stitch"}),makeCard("c",{externalId:3,tcgPlayerId:3,foilTypes:["None"],name:"Mickey"}),makeCard("dup",{externalId:-1,tcgPlayerId:1})];
const rows:SnapshotRow[]=runs.flatMap((r,i)=>[
 {runId:r.id,productId:1,variant:"Normal",marketPrice:100+i},
 {runId:r.id,productId:1,variant:"Cold Foil",marketPrice:100-i/2},
 {runId:r.id,productId:1,variant:"Holofoil",marketPrice:50},
 {runId:r.id,productId:2,variant:"Cold Foil",marketPrice:20+i/2},
 {runId:r.id,productId:3,variant:"Normal",marketPrice:i===90?null:40},
 {runId:r.id,productId:3,variant:"Foil",marketPrice:25},
 {runId:r.id,productId:999,variant:"Normal",marketPrice:99},
]);
const evidence:Evidence[]=[{id:"S1",title:"Source 1",url:"https://a.test/1",domain:"a.test",excerpt:"positive",category:"community",retrievedAt:end.toISOString(),publishedAt:null},{id:"S2",title:"Source 2",url:"https://b.test/1",domain:"b.test",excerpt:"positive",category:"competitive",retrievedAt:end.toISOString(),publishedAt:null}];
describe("deterministic market metrics",()=>{
 it("uses matched printings, excludes unknown prices and deduplicates aliases and products",()=>{
  const d=buildMarket(cards,runs,[...rows,{runId:91,productId:2,variant:"Holofoil",marketPrice:66},{runId:91,productId:1,variant:"Foil",marketPrice:5},{runId:91,productId:3,variant:"Normal",marketPrice:0}]);
  expect(d.priced).toBe(4);expect(d.byKey.get(printKey("a","normal"))!.technical.price).toBe(190);
  expect(d.byKey.get(printKey("a","foil"))!.technical.price).toBe(55);
  expect(d.byKey.get(printKey("b","holofoil"))!.technical.price).toBe(66);
  expect(d.byKey.get(printKey("dup","normal"))).toBeUndefined();
  expect(d.byKey.get(printKey("c","normal"))!.technical.price).toBeNull();
  expect(d.windows.map(w=>w.compared)).toEqual([4,4,4,4]);
  expect(d.windows[1]).toMatchObject({rising:2,falling:1,unchanged:1});
  expect(d.regime).toBe("Insufficient coverage");expect(d.index).toHaveLength(91);
  expect(d.strongestSets[0].compared).toBe(4);
  const t=d.byKey.get(printKey("a","normal"))!.technical;
  expect(t.average7).toBe(186.5);expect(t.median30).toBe(175);expect(t.high).toBe(190);expect(t.drawdown).toBe(0);
  expect(t.volatility).not.toBeNull();expect(t.relative7).not.toBeNull();
 });
 it("excludes ordinary and unknown rarities from price comparisons and the index",()=>{
  const excluded=makeCard("ordinary",{externalId:12,tcgPlayerId:12,rarity:"Legendary"});
  const unknown=makeCard("unknown",{externalId:13,tcgPlayerId:13,rarity:"Unknown"});
  const premium=makeCard("premium",{externalId:14,tcgPlayerId:14,rarity:"epic",foilTypes:["None"]});
  const r=runs.slice(-2);
  const d=buildMarket([excluded,unknown,premium],r,[{runId:r[0].id,productId:12,variant:"Normal",marketPrice:10},{runId:r[1].id,productId:12,variant:"Normal",marketPrice:1000},{runId:r[0].id,productId:14,variant:"Normal",marketPrice:10},{runId:r[1].id,productId:14,variant:"Normal",marketPrice:12}]);
  expect(d.cards.map(c=>c.id)).toEqual(["premium"]);
  expect(d).toMatchObject({priced:1,catalogPrintings:1});
  expect(d.windows[0]).toMatchObject({change:20,compared:1});
  expect(d.index.at(-1)?.index).toBe(120);
 });
 it("handles insufficient history, disjoint runs and unsupported finishes",()=>{
  expect(buildMarket(cards,[],[])).toMatchObject({priced:0,regime:"Insufficient history",index:[]});
  const recent=runs.slice(-2);
  const d=buildMarket(cards,recent,[{runId:90,productId:1,variant:"Normal",marketPrice:12},{runId:91,productId:2,variant:"Holofoil",marketPrice:20}]);
  expect(d.index).toHaveLength(1);expect(d.windows[0].change).toBeNull();
  expect(technicalFor([],recent).changes.every(c=>c.change===null)).toBe(true);
  expect(comparableRun(recent,recent[1],30)).toBeNull();
  expect(comparableRun(runs,runs.at(-1)!,7)?.id).toBe(84);
  expect(median([])).toBeNull();expect(median([5,3,4])).toBe(4);expect(median([3,5])).toBe(4);
  expect(snapshotVariant(cards[0],"Foil")).toEqual({variant:"foil",priority:1});
  expect(snapshotVariant(cards[1],"Normal")).toBeNull();
  expect(snapshotVariant(cards[2],"Holofoil")).toBeNull();
 });
 it("calculates bullish and bearish breadth only from comparable prices",()=>{
  const r=runs.slice(-8);
  const many=Array.from({length:32},(_,i)=>makeCard("c"+i,{tcgPlayerId:i+1,externalId:i+1}));
  const input=(price:number)=>many.flatMap(c=>[{runId:r[0].id,productId:c.tcgPlayerId!,variant:"Normal",marketPrice:10},{runId:r.at(-1)!.id,productId:c.tcgPlayerId!,variant:"Normal",marketPrice:price}]);
  expect(buildMarket(many,r,input(20)).regime).toBe("Bullish");
  expect(buildMarket(many,r,input(5)).regime).toBe("Bearish");
  expect(buildMarket(many,r,input(10)).regime).toBe("Mixed");
 });
});
describe("research screens and private budget",()=>{
 const d=buildMarket(cards,runs,rows);
 const printing=d.byKey.get(printKey("a","normal"))!;
 const req:ResearchRequest={kind:"CARD",card:cards[0],variant:"normal",technical:printing.technical,sourceUpdatedAt:end.toISOString()};
 const payload=validateResearch({summary:{text:"Sources",sources:["S1"]},sentiment:[{source:"S1",rating:2,reason:"Positive"},{source:"S2",rating:1,reason:"Positive"}],factors:["scarcity","collector","competitive","set","catalysts","risk"].map(key=>({key,score:90,reason:"Supported",sources:["S1"]}))},req,evidence);
 const report:ReportView={status:"COMPLETED",updatedAt:end.toISOString(),payload};
 it("requires evidence and price discount to qualify as buy candidate",()=>{
  const base={...printing,technical:{...printing.technical,price:80,median30:100,drawdown:-10}};
  const buy=opportunityFor(base,report);
  expect(buy).toMatchObject({category:"buy",discount:20,fundamentalScore:90,sentimentScore:88});
  expect(opportunityFor({...base,technical:{...base.technical,price:110}},report).category).toBe("hold");
  expect(opportunityFor({...base,technical:{...base.technical,drawdown:-30}},report).category).toBe("risk");
  expect(opportunityFor({...base,technical:{...base.technical,price:null}},report).category).toBe("research");
  expect(opportunityFor({...base,technical:{...base.technical,changes:base.technical.changes.map(w=>w.days===7?{...w,change:10}:w)}}).category).toBe("momentum");
  expect(opportunityFor(base).fundamentalScore).toBeNull();
  for(const category of ["all","collector","competitive","undervalued","buy"] as const)expect(matchesCategory(buy,category)).toBe(true);
  expect(matchesCategory(buy,"risk")).toBe(false);
  const unresearched=opportunityFor(base);
  expect(rankOpportunities([buy,unresearched],["buy","collector","research"])).toEqual([buy,unresearched]);
  expect(rankOpportunities([buy,unresearched],[])).toEqual(rankOpportunities([buy,unresearched],"all"));
  for(const category of ["risk","momentum","undervalued","competitive","all"] as const)expect(rankOpportunities([buy,opportunityFor(base)],category)).toBeInstanceOf(Array);
 });
 it("uses owned counts, wishlist targets, keep policy and exact cents without overspending",()=>{
  const candidate=opportunityFor({...printing,technical:{...printing.technical,price:12.35,median30:20,drawdown:-10}},report);
  const o:Opportunity={...candidate,card:cardSummary(cards[1]),variant:"holofoil",technical:{...candidate.technical,price:40}};
  const risk:Opportunity={...candidate,card:cardSummary(cards[2]),category:"risk",technical:{...candidate.technical,price:1}};
  const holdings=[{cardId:"a",quantity:3,foilQuantity:0,holofoilQuantity:0},{cardId:"c",quantity:8,foilQuantity:0,holofoilQuantity:0}];
  const plans=[{cardId:"a",variant:"normal",desired:6,targetUsd:15,priority:"High",goal:4},{cardId:"b",variant:"holofoil",desired:2,targetUsd:25,priority:"Normal",goal:null}];
  const targets={quantity:1,foilQuantity:1,holofoilQuantity:1};
  const result=buildAdvisor([candidate,o,risk],holdings,plans,null,[{cardId:"c",keepNormalQuantity:2}],30,"wishlist",targets);
  expect(result.shortlist).toHaveLength(1);expect(result.shortlist[0]).toMatchObject({quantity:2,total:24.7,owned:3,desired:3});
  expect(result).toMatchObject({spent:24.7,remaining:5.3,pricedCopies:11,unpricedCopies:0});
  expect(result.surplus[0].surplus).toBe(6);expect(result.risk).toHaveLength(1);expect(result.concentration[0].share).toBe(100);
  expect(result.wishlistAtTarget).toHaveLength(1);
  expect(buildAdvisor([candidate],holdings,plans,null,[],1,"wishlist",targets).shortlist).toHaveLength(0);
  expect(buildAdvisor([],holdings,plans,null,[],0,"collector",targets).unpricedCopies).toBe(11);
 });
});
