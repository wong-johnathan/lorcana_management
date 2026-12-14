import { randomUUID } from "node:crypto";
import { PrismaClient, type Prisma, type MarketIntelligenceReport } from "@prisma/client";
import { availableInventoryVariants, type InventoryVariant } from "./inventoryVariants.js";
import { DEFAULT_INVENTORY_POLICY, resolveKeepCounts, type InventoryCounts } from "./inventoryPolicy.js";
import { createBulkResearch, type BulkOutcome } from "./intelligenceBulk.js";
import { IntelligenceError } from "./intelligenceErrors.js";
import { researchFailure, storedResearchFailure, type ResearchFailure } from "./researchFailure.js";
export { IntelligenceError } from "./intelligenceErrors.js";
import { generateResearch, type ResearchPayload, type ResearchRequest } from "./intelligenceAI.js";
import { createAiSettings } from "./aiSettings.js";
import {
  buildMarket, cardSummary, DAY_MS, INTELLIGENCE_RARITIES, intelligenceVariants, printKey, quantityFields, technicalFor,
  type IntelCard, type MarketData, type Printing, type SnapshotRow, type MarketRun,
} from "./intelligenceMetrics.js";

export const cardSelect = {
  id:true,externalId:true,tcgPlayerId:true,name:true,subtitle:true,cardNumber:true,setName:true,
  setCode:true,setNumber:true,rarity:true,foilTypes:true,imageUrl:true,color:true,cardType:true,inkCost:true,abilities:true,
} satisfies Prisma.CardSelect;

export type ReportView = { status:"NONE"|"PENDING"|"COMPLETED"|"UNAVAILABLE"|"FAILED"|"NOT_CONFIGURED"; updatedAt:string|null; payload:ResearchPayload|null; failure?:ResearchFailure };
export type Opportunity = {
  card: Printing["card"]; variant: InventoryVariant; technical: Printing["technical"];
  fundamentalScore:number|null; fundamentalCoverage:number; sentimentScore:number|null; confidence:string;
  referencePrice:number|null; discount:number|null; signal:string; category:string; reason:string;
  researchedAt:string|null; competitiveScore:number|null;
};
export const categories=["all","buy","hold","risk","momentum","collector","competitive","undervalued","research"] as const;
export type Category=typeof categories[number];
export const objectives=["collector","wishlist","momentum"] as const;
export type Objective=typeof objectives[number];
function reportView(report:Pick<MarketIntelligenceReport,"status"|"updatedAt"|"payload">|null|undefined, now=Date.now()):ReportView {
  if(!report)return {status:"NONE",updatedAt:null,payload:null};
  const status=report.status==="PENDING"&&now-+report.updatedAt>10*60_000?"FAILED":report.status as ReportView["status"];
  if(status==="FAILED")return {status,updatedAt:report.updatedAt.toISOString(),payload:null,failure:storedResearchFailure(report.payload)};
  return {status,updatedAt:report.updatedAt.toISOString(),payload:status==="PENDING"?null:report.payload as unknown as ResearchPayload|null};
}
const round=(v:number)=>Math.round(v*100)/100;
const payloadOf=(r:ReportView|undefined):ResearchPayload|null=>r?.status==="COMPLETED"?r.payload:null;
export function opportunityFor(printing:Printing, report?:ReportView):Opportunity {
  const t=printing.technical,p=payloadOf(report),score=p?.fundamentalScore??null,coverage=p?.fundamentalCoverage??0,sentiment=p?.sentiment.score??null;
  const reference=t.median30,discount=t.price!==null&&reference!==null&&reference>0?round((1-t.price/reference)*100):null;
  const trend=t.changes.find(c=>c.days===7)?.change??null;
  // Signals describe a research screen, not forecasts or executable orders.
  // A buy candidate requires sufficient fundamental, sentiment AND price data.
  let category="research",signal="Research needed",reason="Insufficient fundamental or price evidence for a buy/hold conclusion.";
  if(t.price!==null){
    if((t.drawdown!==null&&t.drawdown<=-25)||(trend!==null&&trend<=-10&&sentiment!==null&&sentiment<=40)){
      category="risk";signal="Risk watch";reason="Significant observed drawdown or weak price momentum with negative sampled sentiment.";
    }else if(score!==null&&coverage>=65&&score>=70&&sentiment!==null&&sentiment>=60&&discount!==null&&discount>=5){
      category="buy";signal="Buy candidate";reason="Positive source-cited fundamentals and sentiment, trading below its observed 30-day median.";
    }else if(score!==null&&coverage>=50&&score>=70){
      category="hold";signal="Watch / hold";reason="Favorable assessed fundamentals, but the complete entry-price/sentiment conditions are not met.";
    }else if(trend!==null&&trend>=5){
      category="momentum";signal="Momentum watch";reason="Observed seven-day price rise; fundamentals and liquidity may be unverified.";
    }
  }
  return {card:printing.card,variant:printing.variant,technical:t,fundamentalScore:score,fundamentalCoverage:coverage,sentimentScore:sentiment,confidence:p?.confidence??"Insufficient",referencePrice:reference,discount,signal,category,reason,researchedAt:report?.updatedAt??null,competitiveScore:p?.pillars.find(f=>f.key==="competitive")?.score??null};
}
export function matchesCategory(o:Opportunity, category:Category):boolean {
  if(category==="all")return true;
  if(category==="collector")return o.fundamentalScore!==null&&o.fundamentalScore>=70&&o.fundamentalCoverage>=50;
  if(category==="competitive")return o.competitiveScore!==null&&o.competitiveScore>=70;
  if(category==="undervalued")return o.fundamentalScore!==null&&o.fundamentalScore>=70&&o.discount!==null&&o.discount>=5;
  if(category==="momentum")return (o.technical.changes[1].change??0)>=5;
  return o.category===category;
}
const categoryRank:Record<string,number>={buy:5,hold:4,momentum:3,risk:2,research:1};
export function rankOpportunities(rows:Opportunity[],selection:Category|Category[]):Opportunity[] {
  const selected=typeof selection==="string"?[selection]:selection;
  // A single choice retains its specialist sort order. Multiple choices are
  // an OR union (no duplicate printings), ranked by the general opportunity score.
  const category=selected.length===1?selected[0]:"all";
  const trend=(o:Opportunity)=>o.technical.changes[1]?.change??0;
  return rows.filter(o=>!selected.length||selected.some(value=>matchesCategory(o,value))).sort((a,b)=>{
    const tie=()=>printKey(a.card.id,a.variant).localeCompare(printKey(b.card.id,b.variant));
    if(category==="risk")return (a.technical.drawdown??0)-(b.technical.drawdown??0)||trend(a)-trend(b)||tie();
    if(category==="momentum")return trend(b)-trend(a)||tie();
    if(category==="undervalued")return (b.discount??0)-(a.discount??0)||tie();
    if(category==="competitive")return (b.competitiveScore??0)-(a.competitiveScore??0)||tie();
    return categoryRank[b.category]-categoryRank[a.category]||(b.fundamentalScore??-1)-(a.fundamentalScore??-1)||(b.sentimentScore??-1)-(a.sentimentScore??-1)||trend(b)-trend(a)||tie();
  });
}
type StoredPlan={cardId:string;variant:string;desired:number;targetUsd:number|null;priority:string;goal:number|null};
type Holding=InventoryCounts&{cardId:string};
type Policy={keepNormalQuantity:number;keepFoilQuantity:number;keepHolofoilQuantity:number};
type Override={cardId:string;keepNormalQuantity?:number|null;keepFoilQuantity?:number|null;keepHolofoilQuantity?:number|null};
export function buildAdvisor(rows:Opportunity[],holdings:Holding[],plans:StoredPlan[],policy:Policy|null,overrides:Override[],budget:number,objective:Objective,targets:InventoryCounts){
  const owned=new Map(holdings.map(h=>[h.cardId,h])),planByKey=new Map(plans.map(p=>[p.cardId+":"+p.variant,p]));
  const byOverride=new Map(overrides.map(o=>[o.cardId,o]));
  const priced=rows.filter(o=>o.technical.price!==null);
  const info=priced.map(o=>{
    const count=owned.get(o.card.id)?.[quantityFields[o.variant]]??0,plan=planByKey.get(printKey(o.card.id,o.variant));
    const goal=plan?.goal??targets[quantityFields[o.variant]],desired=Math.max(0,(plan?.desired??0)-count),missing=Math.max(0,goal-count);
    const target=plan?.targetUsd??null,atTarget=target!==null&&o.technical.price!<=target,keep=resolveKeepCounts(policy??DEFAULT_INVENTORY_POLICY,byOverride.get(o.card.id))[quantityFields[o.variant]];
    return {...o,owned:count,desired,missing,target,atTarget,priority:plan?.priority??"Normal",surplus:Math.max(0,count-keep)};
  });
  const shortlisted=info.filter(o=>o.category!=="risk"&&(
    objective==="wishlist"?o.desired>0:
    objective==="momentum"?(o.technical.changes[1].change??0)>=5:
    (o.desired>0||o.missing>0)&&(o.category==="buy"||o.category==="hold"||o.atTarget)
  )).sort((a,b)=>{
    if(objective==="momentum")return (b.technical.changes[1].change??0)-(a.technical.changes[1].change??0);
    const priority=(p:string)=>p==="High"?2:p==="Low"?0:1;
    return Number(b.atTarget)-Number(a.atTarget)||priority(b.priority)-priority(a.priority)||Number(b.desired>0)-Number(a.desired>0)||(b.fundamentalScore??-1)-(a.fundamentalScore??-1)||(b.discount??-Infinity)-(a.discount??-Infinity)||a.technical.price!-b.technical.price!;
  });
  let remainingCents=Math.round(budget*100);
  const shortlist=[];
  for(const o of shortlisted){
    const unit=Math.round(o.technical.price!*100);
    if(unit<=0||unit>remainingCents||(o.target!==null&&!o.atTarget&&objective==="wishlist"))continue;
    const wanted=objective==="wishlist"?o.desired:objective==="momentum"?1:Math.max(o.desired,o.missing,1);
    const quantity=Math.min(wanted,Math.floor(remainingCents/unit));
    if(quantity<=0)continue;
    const total=quantity*unit;remainingCents-=total;
    shortlist.push({...o,quantity,total:total/100,advisorReason:o.atTarget?"At or below your wishlist target.":o.desired>0?"Matches your wanted quantity.":o.missing>0&&objective==="collector"?"Fills your collection goal with researched or target-price evidence.":o.reason});
    if(shortlist.length>=20)break;
  }
  const sets=new Map<string,number>();let valued=0,pricedCopies=0;
  for(const o of info){if(o.owned>0){const value=o.owned*o.technical.price!;valued+=value;pricedCopies+=o.owned;sets.set(o.card.setName,(sets.get(o.card.setName)??0)+value);}}
  const totalCopies=holdings.reduce((s,h)=>s+h.quantity+h.foilQuantity+h.holofoilQuantity,0);
  const concentration=[...sets].map(([name,value])=>({name,value:round(value),share:valued?round(value/valued*100):0})).sort((a,b)=>b.value-a.value).slice(0,5);
  return {budget,objective,shortlist,spent:round(budget-remainingCents/100),remaining:remainingCents/100,pricedCopies,unpricedCopies:Math.max(0,totalCopies-pricedCopies),
    concentration,wishlistAtTarget:info.filter(o=>o.desired>0&&o.atTarget).slice(0,20),
    surplus:info.filter(o=>o.surplus>0&&(o.category==="risk"||(o.technical.changes[1].change??0)>=5)).sort((a,b)=>b.surplus*b.technical.price!-a.surplus*a.technical.price!).slice(0,20),
    risk:info.filter(o=>o.owned>0&&o.category==="risk").slice(0,20)};
}

export function createIntelligenceService(db:PrismaClient, dependencies?:{generate:typeof generateResearch;configured:()=>boolean}){
  const settings=createAiSettings(db);
  const configured=async()=>dependencies?dependencies.configured():(await settings.globalView()).configured;
  let cached:{runId:number|null;expiresAt:number;data:MarketData}|null=null,loading:Promise<MarketData>|null=null;
  const active=new Map<string,Promise<void>>();
  const userStarts=new Map<string,number[]>();
  const privateJobs=new Map<string,Promise<void>>();
  const privateStarts=new Map<string,number[]>();
  function limitStarts(users:Map<string,number[]>,userId:string){
    const now=Date.now(),cutoff=now-3600000;
    for(const [id,times] of users){const recent=times.filter(t=>t>cutoff);if(recent.length)users.set(id,recent);else users.delete(id);}
    const times=users.get(userId)??[];
    if(times.length>=6)throw new IntelligenceError(429,"Research limit reached (6 new reports per hour). Existing reports remain available.");
    users.set(userId,[...times,now]);
  }
  let dailyRunning=false;
  // Broad-market reports from earlier releases must not appear as premium briefings.
  const marketKeyPrefix="MARKET:premium-v1:";
  const getKey=(kind:"MARKET"|"CARD",run:MarketRun|null,cardId?:string,variant?:InventoryVariant)=>`${kind==="MARKET"?marketKeyPrefix:"CARD:"}${run?.id??new Date().toISOString().slice(0,10)}${cardId?":"+cardId+":"+variant:""}`;
  async function loadMarket(latest:MarketRun|null):Promise<MarketData>{
    const cards=await db.card.findMany({where:{rarity:{in:[...INTELLIGENCE_RARITIES],mode:"insensitive"}},select:cardSelect});
    const runs=latest?await db.tcgcsvPriceSnapshotRun.findMany({
      where:{categoryId:71,status:"COMPLETED",sourceUpdatedAt:{gte:new Date(+latest.sourceUpdatedAt-91*DAY_MS),lte:latest.sourceUpdatedAt}},
      orderBy:{sourceUpdatedAt:"asc"},select:{id:true,sourceUpdatedAt:true},
    }):[];
    const productIds=[...new Set(cards.flatMap(c=>c.tcgPlayerId===null?[]:[c.tcgPlayerId]))];
    const rows:SnapshotRow[]=[];
    for(let start=0;productIds.length&&start<runs.length;start+=14){
      const snapshots=await db.tcgcsvPriceSnapshot.findMany({where:{runId:{in:runs.slice(start,start+14).map(r=>r.id)},productId:{in:productIds}},select:{runId:true,productId:true,variant:true,marketPrice:true}});
      for(const s of snapshots)rows.push({...s,marketPrice:s.marketPrice===null?null:Number(s.marketPrice)});
    }
    return buildMarket(cards,runs,rows);
  }
  async function market():Promise<MarketData>{
    const latest=await db.tcgcsvPriceSnapshotRun.findFirst({where:{categoryId:71,status:"COMPLETED"},orderBy:{sourceUpdatedAt:"desc"},select:{id:true,sourceUpdatedAt:true}});
    if(cached&&cached.runId===(latest?.id??null)&&cached.expiresAt>Date.now())return cached.data;
    if(loading)return loading;
    loading=(async()=>{
      const data=await loadMarket(latest);cached={runId:latest?.id??null,expiresAt:Date.now()+300000,data};return data;
    })();
    try{return await loading;}finally{loading=null;}
  }
  const marketRequest=(m:MarketData):ResearchRequest=>({kind:"MARKET",sourceUpdatedAt:m.run?.sourceUpdatedAt.toISOString()??null,market:{windows:m.windows,regime:m.regime,priced:m.priced,strongestSets:m.strongestSets,strongestRarities:m.strongestRarities}});
  function cardRequest(m:MarketData,card:IntelCard,variant:InventoryVariant):ResearchRequest{
    return {kind:"CARD",card,variant,technical:m.byKey.get(printKey(card.id,variant))?.technical??technicalFor([],m.runs,m.windows[1].change),sourceUpdatedAt:m.run?.sourceUpdatedAt.toISOString()??null};
  }
  async function getReport(key:string){return reportView(await db.marketIntelligenceReport.findUnique({where:{key}}));}
  async function reportsFor(m:MarketData){
    const reports=await db.marketIntelligenceReport.findMany({where:{kind:"CARD",runId:m.run?.id??null,status:"COMPLETED"},orderBy:{updatedAt:"asc"}});
    return new Map(reports.flatMap(r=>r.cardId&&r.variant?[[r.cardId+":"+r.variant,reportView(r)] as const]:[]));
  }
  async function opportunities(m:MarketData,privateOwner?:string){
    const reports=await reportsFor(m);
    if(privateOwner){
      const rows=await db.personalAiReport.findMany({where:{userId:privateOwner,status:"COMPLETED",updatedAt:{gte:new Date(Date.now()-30*DAY_MS)}},orderBy:{updatedAt:"desc"},take:500});
      for(const row of rows)reports.set(row.cardId+":"+row.variant,reportView(row));
    }
    return [...m.byKey.values()].filter(p=>p.technical.price!==null).map(p=>opportunityFor(p,reports.get(printKey(p.card.id,p.variant))));
  }
  async function start(req:ResearchRequest,run:MarketRun|null,userId?:string):Promise<ReportView>{
    const key=getKey(req.kind,run,req.kind==="CARD"?req.card.id:undefined,req.kind==="CARD"?req.variant:undefined);
    const credential=dependencies?null:await settings.globalRun();
    const existing=await db.marketIntelligenceReport.findUnique({where:{key}});
    const view=reportView(existing);
    if(view.status==="COMPLETED"||view.status==="PENDING")return view;
    if(active.has(key))return {status:"PENDING",updatedAt:new Date().toISOString(),payload:null};
    if(dependencies?!dependencies.configured():!credential)return {status:"NOT_CONFIGURED",updatedAt:null,payload:null};
    if(existing&&Date.now()-+existing.updatedAt<15*60_000)return view;
    if(active.size>=2)throw new IntelligenceError(429,"AI research is busy. Try again shortly.");
    if(userId)limitStarts(userStarts,userId);
    const scope={key,kind:req.kind,runId:run?.id??null,cardId:req.kind==="CARD"?req.card.id:null,variant:req.kind==="CARD"?req.variant:null};
    // Reserve the key before awaiting the database write to avoid duplicate
    // provider requests when multiple logged-in users request the same card.
    let finish!:()=>void;
    const completion=new Promise<void>(resolve=>{finish=resolve;});active.set(key,completion);
    try{
      await db.marketIntelligenceReport.upsert({where:{key},create:{...scope,status:"PENDING"},update:{status:"PENDING",payload:{}}});
    }catch(e){active.delete(key);finish();throw e;}
    void (async()=>{
      try{
        const cached=credential?.settings.search==="cached"?await sharedEvidence(req):[];
        const result=dependencies?await dependencies.generate(req):await generateResearch(req,credential,cached);
        await db.marketIntelligenceReport.update({where:{key},data:{status:result.status,payload:result.payload as unknown as Prisma.InputJsonValue}});
      }catch(err){
        const failure=researchFailure(err);
        console.error("Market intelligence generation failed:",failure.message);
        try{await db.marketIntelligenceReport.update({where:{key},data:{status:"FAILED",payload:{failure}}});}catch{console.error("Unable to save intelligence status");}
      }finally{active.delete(key);finish();}
    })();
    return {status:"PENDING",updatedAt:new Date().toISOString(),payload:null};
  }
  async function sharedEvidence(req:ResearchRequest){
    const rows=await db.marketIntelligenceReport.findMany({where:{kind:req.kind,status:"COMPLETED",...(req.kind==="CARD"?{cardId:req.card.id,variant:req.variant}:{key:{startsWith:marketKeyPrefix}})},orderBy:{updatedAt:"desc"},take:1});
    return (reportView(rows[0]).payload?.evidence??[]).filter(e=>Date.now()-Date.parse(e.retrievedAt)<=30*DAY_MS)
      .map(e=>!e.publishedAt&&Date.now()-Date.parse(e.retrievedAt)>15*DAY_MS?{...e,recentQuery:false}:e);
  }
  const bulk=createBulkResearch(db,{
    configured,
    latest:market,
    // Freeze the source build for the job, even if the nightly price sync
    // happens while it runs. Earlier reports remain in the printing archive.
    pinned:run=>cached?.runId===run.id?Promise.resolve(cached.data):loadMarket(run),
    async research(m,task):Promise<BulkOutcome>{

      const card=m.cards.find(c=>c.id===task.cardId);
      if(!card||!availableInventoryVariants(card).has(task.variant))return "unavailable";
      const key=getKey("CARD",m.run,card.id,task.variant);
      const existing=await db.marketIntelligenceReport.findUnique({where:{key}});
      if(existing?.status==="COMPLETED")return "skipped";
      // A request interrupted by a restart can be retried after the normal
      // cooldown; never count it as finished just because its lease is stale.
      // A previously failed/unavailable report within the retry cooldown is
      // not a NEW failure. Wait automatically instead of immediately pausing a
      // restarted bulk run based on cached errors from the old configuration.
      if(existing&&!active.has(key)&&Date.now()-+existing.updatedAt<15*60_000)return "waiting";
      let report:ReportView;
      try{report=await start(cardRequest(m,card,task.variant),m.run);}
      catch(e){if(e instanceof IntelligenceError&&e.status===429)return "waiting";throw e;}
      if(report.status==="COMPLETED")return "skipped";
      if(report.status==="PENDING"){
        const pending=active.get(key);
        if(pending)await pending;
        report=await getReport(key);
      }
      if(report.status==="NOT_CONFIGURED")return "disabled";
      if(report.status==="PENDING")return "waiting";
      return report.status==="COMPLETED"?"completed":report.status==="UNAVAILABLE"?"unavailable":report.failure?{status:"failed",failure:report.failure}:"failed";
    },
  });
  async function selectedCard(id:string,variant:InventoryVariant){
    const m=await market(),card=m.cards.find(c=>c.id===id);
    if(!card)throw new IntelligenceError(404,"Card not found in the premium research catalog (Iconic, Enchanted, Special, Promo, Epic)");
    if(!availableInventoryVariants(card).has(variant))throw new IntelligenceError(400,"Finish unavailable for this card");
    const printing=m.byKey.get(printKey(id,variant))??{card:cardSummary(card),variant,technical:technicalFor([],m.runs,m.windows[1].change),points:[]};
    return {m,card,printing};
  }
  const personalWhere=(userId:string,cardId:string,variant:InventoryVariant)=>({userId_cardId_variant:{userId,cardId,variant}});
  async function personalReport(userId:string,cardId:string,variant:InventoryVariant){
    return reportView(await db.personalAiReport.findUnique({where:personalWhere(userId,cardId,variant)}));
  }
  async function refreshPersonal(userId:string,cardId:string,variant:InventoryVariant,overrides:unknown){
    const {m,card}=await selectedCard(cardId,variant);
    const credential=await settings.personalRun(userId,overrides);
    const where=personalWhere(userId,cardId,variant),scope=where.userId_cardId_variant;
    const req=cardRequest(m,card,variant),generation=randomUUID();
    if(privateJobs.has(userId)||privateJobs.size>=4)throw new IntelligenceError(429,"Private research is busy. Try again shortly.");
    let finish!:()=>void;
    const completion=new Promise<void>(resolve=>{finish=resolve;});privateJobs.set(userId,completion);
    const release=()=>{privateJobs.delete(userId);finish();};
    let reserved;
    try{
      reserved=await db.$transaction(async tx=>{
        const previous=await tx.personalAiReport.findUnique({where}),view=reportView(previous);
        if(view.status==="PENDING")return {view,launch:false};
        if(previous&&Date.now()-+previous.updatedAt<(view.status==="COMPLETED"?2:15)*60_000)throw new IntelligenceError(429,"This printing is in its research cooldown.");
        limitStarts(privateStarts,userId);
        const record={generation,status:"PENDING",payload:{}};
        return {view:reportView(await tx.personalAiReport.upsert({where,create:{...scope,...record},update:record})),launch:true};
      },{isolationLevel:"Serializable"});
    }catch(e){
      release();
      const code=(e as {code?:unknown}|null)?.code;
      if(code==="P2034"||code==="P2002")throw new IntelligenceError(429,"Research changed concurrently. Refresh its status before retrying.");
      throw e;
    }
    if(!reserved.launch){release();return reserved.view;}
    void (async()=>{
      try{
        const result=await generateResearch(req,credential,await sharedEvidence(req));
        await db.personalAiReport.updateMany({where:{...scope,generation},data:{status:result.status,payload:result.payload as unknown as Prisma.InputJsonValue}});
      }catch(e){
        try{await db.personalAiReport.updateMany({where:{...scope,generation},data:{status:"FAILED",payload:{failure:researchFailure(e)}}});}
        catch{console.error("Unable to save private research status");}
      }finally{release();}
    })();
    return reserved.view;
  }
  return {
    market,bulk,personalReport,refreshPersonal,
    async overview(){
      const m=await market(),top=rankOpportunities(await opportunities(m),"all").filter(o=>o.technical.price!>=1).slice(0,6);
      const key=getKey("MARKET",m.run),report=await getReport(key);
      const previous=await db.marketIntelligenceReport.findMany({where:{kind:"MARKET",status:"COMPLETED",key:{not:key,startsWith:marketKeyPrefix}},orderBy:{createdAt:"desc"},take:14});
      return {asOf:m.run?.sourceUpdatedAt.toISOString()??null,priced:m.priced,catalogPrintings:m.catalogPrintings,regime:m.regime,windows:m.windows,index:m.index,strongestSets:m.strongestSets,strongestRarities:m.strongestRarities,
        report,previous:previous.map(r=>({key:r.key,report:reportView(r)})),top};
    },
    async screen(filters:{category:Category|Category[];search:string;rarity:string;minPrice:number;maxPrice:number;page:number}){
      const rarities=filters.rarity.split(",").map(r=>r.trim().toLowerCase()).filter(Boolean);
      const m=await market(),rows=rankOpportunities(await opportunities(m),filters.category).filter(o=>{
        const name=`${o.card.name} ${o.card.subtitle} ${o.card.cardNumber} ${o.card.setName}`.toLowerCase();
        return name.includes(filters.search.toLowerCase())&&(!rarities.length||rarities.includes(o.card.rarity.toLowerCase()))&&o.technical.price!>=filters.minPrice&&o.technical.price!<=filters.maxPrice;
      });
      return {asOf:m.run?.sourceUpdatedAt.toISOString()??null,items:rows.slice((filters.page-1)*40,filters.page*40),total:rows.length,page:filters.page,limit:40,rarities:[...INTELLIGENCE_RARITIES]};
    },
    async search(search:string){
      const m=await market(),q=search.toLowerCase();
      return m.cards.filter(c=>`${c.name} ${c.subtitle} ${c.cardNumber} ${c.setName}`.toLowerCase().includes(q)).slice(0,30).map(cardSummary);
    },
    async card(id:string,variant:InventoryVariant){
      const {m,printing}=await selectedCard(id,variant);
      const key=getKey("CARD",m.run,id,variant);
      const [report,older]=await Promise.all([
        getReport(key),
        db.marketIntelligenceReport.findMany({where:{kind:"CARD",cardId:id,variant,status:"COMPLETED",key:{not:key}},orderBy:{createdAt:"desc"},take:14}),
      ]);
      const archive=older.map(row=>{
        const view=reportView(row),past=view.payload?.technicalAtResearch,oldPrice=past?.price??null,now=printing.technical.price;
        return {key:row.key,report:view,opportunity:past?opportunityFor({...printing,technical:past},view):null,
          changeSince:oldPrice!==null&&oldPrice>0&&now!==null?round((now/oldPrice-1)*100):null};
      });
      return {...printing,asOf:m.run?.sourceUpdatedAt.toISOString()??null,report,opportunity:opportunityFor(printing,report),archive};
    },
    async refreshCard(id:string,variant:InventoryVariant,userId:string){
      const {m,card}=await selectedCard(id,variant);return start(cardRequest(m,card,variant),m.run,userId);
    },
    async refreshMarket(userId:string){const m=await market();if(!m.run)throw new IntelligenceError(409,"No completed price snapshot yet.");return start(marketRequest(m),m.run,userId);},
    async advisor(userId:string,budget:number,objective:Objective,targets:InventoryCounts,usePrivateReports=false){
      const m=await market();
      const [rows,holdings,plans,policy,overrides]=await Promise.all([
        opportunities(m,usePrivateReports?userId:undefined),db.inventoryEntry.findMany({where:{userId},select:{cardId:true,quantity:true,foilQuantity:true,holofoilQuantity:true}}),
        db.collectorPlan.findMany({where:{userId}}),db.userInventoryPolicy.findUnique({where:{userId}}),db.cardRetentionOverride.findMany({where:{userId}}),
      ]);
      const eligibleIds=new Set(m.cards.map(c=>c.id));
      return {asOf:m.run?.sourceUpdatedAt.toISOString()??null,...buildAdvisor(rows,holdings.filter(h=>eligibleIds.has(h.cardId)),plans,policy,overrides,budget,objective,targets)};
    },
    async daily(){
      if(dailyRunning)return;
      dailyRunning=true;
      try{
        if(!await configured())return;
        const m=await market();if(!m.run)return;
        const key=getKey("MARKET",m.run);
        try{await start(marketRequest(m),m.run);await active.get(key);}catch(e){if(!(e instanceof IntelligenceError))throw e;return;}
        // Keep automatic research bounded. Prefer one eligible printing from
        // each premium rarity (in collector priority order) before filling
        // remaining slots with discounted, trending, risk and high-value picks.
        // The price/history gate is not a claim about actual liquidity.
        const dailyLimit=Number(process.env.INTELLIGENCE_DAILY_CARDS??"6");
        const limit=Number.isFinite(dailyLimit)?Math.max(0,Math.min(20,Math.floor(dailyLimit))):6;
        if(!limit)return;
        const all=[...m.byKey.values()].filter(p=>p.technical.price!==null&&p.technical.price>=5&&p.technical.observations>=4).map(p=>opportunityFor(p));
        const trend=rankOpportunities(all,"momentum"),risk=rankOpportunities(all,"risk"),discounted=[...all].filter(o=>o.discount!==null&&o.discount>=5&&o.category!=="risk").sort((a,b)=>(b.discount??0)-(a.discount??0)||printKey(a.card.id,a.variant).localeCompare(printKey(b.card.id,b.variant)));
        const featured=[...all].sort((a,b)=>b.technical.price!-a.technical.price!||printKey(a.card.id,a.variant).localeCompare(printKey(b.card.id,b.variant)));
        const picks=new Map<string,Opportunity>();
        for(const rarity of INTELLIGENCE_RARITIES){
          const candidate=[discounted,trend,risk,featured].flat().find(o=>o.card.rarity.toLowerCase()===rarity.toLowerCase());
          if(candidate&&picks.size<limit)picks.set(printKey(candidate.card.id,candidate.variant),candidate);
        }
        for(let i=0;i<limit&&picks.size<limit;i++)for(const list of [discounted,trend,risk,featured]){
          const item=list[i];if(item&&picks.size<limit)picks.set(printKey(item.card.id,item.variant),item);
        }
        for(const item of picks.values()){
          const card=m.cards.find(c=>c.id===item.card.id)!;
          const cardKey=getKey("CARD",m.run,card.id,item.variant);
          try{await start(cardRequest(m,card,item.variant),m.run);await active.get(cardKey);}catch(e){if(e instanceof IntelligenceError)break;else throw e;}
        }
      }finally{dailyRunning=false;}
    },
    // A deterministic completion boundary for tests and scheduled work.
    async waitForJobs(){await Promise.all([...active.values(),...privateJobs.values()]);},
  };
}
export const intelligenceService=createIntelligenceService(new PrismaClient());
