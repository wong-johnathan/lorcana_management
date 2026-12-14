import { afterEach,beforeEach,describe,it,expect,vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createIntelligenceService } from "../src/services/intelligenceService.js";
import { unavailableResearch, type generateResearch, type ResearchRequest } from "../src/services/intelligenceAI.js";
import { httpFailure } from "../src/services/researchFailure.js";
import { mockBulkJobs } from "./bulkJobMock";
import { prismaMock as db,resetPrismaMock } from "./prismaMock";
import { DAY_MS, INTELLIGENCE_RARITIES, type IntelCard } from "../src/services/intelligenceMetrics.js";
import { createAiSettings } from "../src/services/aiSettings.js";
const asOf=new Date("2026-11-30T00:00:00Z");
const runs=Array.from({length:32},(_,i)=>({id:i+1,sourceUpdatedAt:new Date(+asOf-(31-i)*DAY_MS)}));
const cards:IntelCard[]=Array.from({length:8},(_,i)=>({id:"card"+i,externalId:i+1,tcgPlayerId:i+1,name:"Card "+i,subtitle:"Variant",cardNumber:`${i+1}/204`,setName:"First",setCode:"1",setNumber:1,rarity:"Enchanted",foilTypes:["None"],imageUrl:"",color:"Amber",cardType:"Character",inkCost:4,abilities:""}));
function fixture(catalog=cards){
 const reports=new Map<string,any>();
 db.card.findMany.mockResolvedValue(catalog);
 db.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValue(runs.at(-1));
 db.tcgcsvPriceSnapshotRun.findMany.mockResolvedValue(runs);
 db.tcgcsvPriceSnapshot.findMany.mockImplementation(async ({where})=>runs.filter(r=>where.runId.in.includes(r.id)).flatMap(r=>catalog.map(c=>({runId:r.id,productId:c.tcgPlayerId,variant:"Normal",marketPrice:20+(c.externalId*r.id)/10}))));
 db.marketIntelligenceReport.findUnique.mockImplementation(async ({where})=>reports.get(where.key)??null);
 db.marketIntelligenceReport.findMany.mockImplementation(async ({where})=>[...reports.values()].filter(r=>r.kind===where.kind&&r.status===where.status&&(where.runId===undefined||r.runId===where.runId)&&(where.cardId===undefined||r.cardId===where.cardId)&&(where.variant===undefined||r.variant===where.variant)&&(where.key?.not===undefined||r.key!==where.key.not)&&(where.key?.startsWith===undefined||r.key.startsWith(where.key.startsWith))));
 db.marketIntelligenceReport.upsert.mockImplementation(async ({where,create,update})=>{
  const row=reports.get(where.key); const result={payload:null,createdAt:new Date(),...(row?{...row,...update}:create),updatedAt:new Date()};reports.set(where.key,result);return result;
 });
 db.marketIntelligenceReport.update.mockImplementation(async ({where,data})=>{const r={...reports.get(where.key),...data,updatedAt:new Date()};reports.set(where.key,r);return r});
 db.inventoryEntry.findMany.mockResolvedValue([{cardId:"card0",quantity:1,foilQuantity:0,holofoilQuantity:0}]);
 db.collectorPlan.findMany.mockResolvedValue([{cardId:"card0",variant:"normal",desired:3,targetUsd:30,priority:"High",goal:2}]);
 db.userInventoryPolicy.findUnique.mockResolvedValue(null);db.cardRetentionOverride.findMany.mockResolvedValue([]);
 const generate=vi.fn(async(req:ResearchRequest):ReturnType<typeof generateResearch>=>({status:"COMPLETED",payload:{...unavailableResearch(req),summary:{text:"Source-cited summary",sources:[]},confidence:"Low" as const}}));
 const service=createIntelligenceService(db as unknown as PrismaClient,{generate,configured:()=>true});
 return {service,reports,generate};
}
beforeEach(()=>{resetPrismaMock();vi.stubEnv("DEEPSEEK_API_KEY","test-key");vi.spyOn(console,"error").mockImplementation(()=>{});});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
describe("market intelligence service",()=>{
 it("prioritizes a collection using only the opted-in owner's saved private reports without any provider call",async()=>{
  const {service}=fixture();
  const printing=await service.card("card0","normal"),fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);
  db.personalAiReport.findMany.mockImplementation(async ({where})=>where.userId==="alice"?[{cardId:"card0",variant:"normal",status:"COMPLETED",updatedAt:new Date(),payload:{...unavailableResearch({kind:"CARD",card:cards[0],variant:"normal",technical:printing.technical,sourceUpdatedAt:asOf.toISOString()}),fundamentalScore:88,fundamentalCoverage:75}}]:[]);
  const targets={quantity:1,foilQuantity:1,holofoilQuantity:1};
  expect((await service.advisor("alice",50,"wishlist",targets)).shortlist[0].fundamentalScore).toBeNull();
  expect((await service.advisor("alice",50,"wishlist",targets,true)).shortlist[0].fundamentalScore).toBe(88);
  expect((await service.advisor("bob",50,"wishlist",targets,true)).shortlist[0].fundamentalScore).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
 });
 it("keeps a pending private exact-printing report and its credential separate from other accounts and shared reports",async()=>{
  const {service,reports}=fixture();
  vi.stubEnv("AI_ENCRYPTION_SECRET",Buffer.alloc(32,3).toString("base64"));
  const personal=new Map();
  db.personalAiSettings.upsert.mockImplementation(async ({create})=>personal.set(create.userId,create));
  db.personalAiSettings.findUnique.mockImplementation(async ({where})=>personal.get(where.userId));
  const reportsByOwner=new Map();
  const lookup=(key:{userId:string;cardId:string;variant:string})=>JSON.stringify([key.userId,key.cardId,key.variant]);
  db.personalAiReport.findUnique.mockImplementation(async ({where})=>reportsByOwner.get(lookup(where.userId_cardId_variant)));
  db.personalAiReport.upsert.mockImplementation(async ({create})=>{const row={...create,updatedAt:new Date()};reportsByOwner.set(lookup(create),row);return row;});
  db.personalAiReport.updateMany.mockImplementation(async ({where,data})=>{const row=reportsByOwner.get(lookup(where));if(row?.generation===where.generation)Object.assign(row,data);return {count:1};});
  const settings=createAiSettings(db as unknown as PrismaClient);
  await settings.savePersonal("alice",{key:"fixture-alice",settings:{provider:"deepseek",model:"deepseek-flash",effort:"low",search:"deepseek",depth:"deep"}});
  let release!:()=>void;const hold=new Promise<void>(resolve=>{release=resolve;});
  const fetchMock=vi.fn(async (url:string,_options:RequestInit)=>{
    await hold;
    return url.endsWith("/search")?{ok:true,json:async()=>({results:[{title:"Public",url:"https://public.test/post",summary:"Public evidence"}]})}:
      {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({summary:{text:"Private finding",sources:["S1"]}})}}]})};
  });vi.stubGlobal("fetch",fetchMock);
  expect(await service.refreshPersonal("alice","card0","normal",{depth:"standard",effort:"max"})).toMatchObject({status:"PENDING",payload:null});
  try{
    expect(await service.personalReport("bob","card0","normal")).toMatchObject({status:"NONE",payload:null});
    await expect(service.refreshPersonal("bob","card0","normal",{})).rejects.toMatchObject({status:409});
    await expect(service.refreshPersonal("alice","card1","normal",{})).rejects.toMatchObject({status:429,message:"Private research is busy. Try again shortly."});
    expect((await service.card("card0","normal")).report.status).toBe("NONE");
  }finally{release();await service.waitForJobs();}
  expect((await service.personalReport("alice","card0","normal")).payload?.summary.text).toBe("Private finding");
  expect((await service.personalReport("bob","card0","normal")).status).toBe("NONE");
  expect(reports.size).toBe(0);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls.every(([,init])=>new Headers(init.headers).get("Authorization")==="Bearer fixture-alice")).toBe(true);
  const modelBody=JSON.parse(String(fetchMock.mock.lastCall?.[1].body));
  expect(modelBody).toMatchObject({model:"deepseek-flash",thinking:{type:"enabled"},reasoning_effort:"max"});
  expect(JSON.stringify(modelBody)).not.toMatch(/alice|fixture-alice|owned|holdings/);
  });
  async function cachedPersonalFixture(){
   const state=fixture();
   vi.stubEnv("AI_ENCRYPTION_SECRET",Buffer.alloc(32,4).toString("base64"));
   db.personalAiSettings.upsert.mockImplementation(async ({create})=>{ db.personalAiSettings.findUnique.mockResolvedValue(create); return create; });
   await createAiSettings(db as unknown as PrismaClient).savePersonal("alice",{key:"fixture-private-key"});
   db.personalAiReport.upsert.mockImplementation(async ({create})=>({...create,updatedAt:new Date()}));
   const fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);
   return {...state,fetchMock};
  }
  it.each([["PENDING",1],["COMPLETED",1],["FAILED",10],["UNAVAILABLE",10],["PENDING",11]] as const)("does not spend on a %s private report last updated %i minute(s) ago",async(status,minutes)=>{
   const {service,fetchMock}=await cachedPersonalFixture();
   db.personalAiReport.findUnique.mockResolvedValue({status,updatedAt:new Date(Date.now()-minutes*60_000),payload:{}});
   const run=service.refreshPersonal("alice","card0","normal",undefined);
   if(status==="PENDING"&&minutes===1)await expect(run).resolves.toMatchObject({status:"PENDING",payload:null});
   else await expect(run).rejects.toMatchObject({status:429,message:"This printing is in its research cooldown."});
   expect(db.personalAiReport.upsert).not.toHaveBeenCalled();
   expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(["P2034","P2002"])("releases the private run reservation after a database conflict (%s) without spending",async code=>{
   const {service,fetchMock}=await cachedPersonalFixture();
   db.personalAiReport.findUnique.mockResolvedValue(null);
   db.personalAiReport.upsert.mockRejectedValueOnce({code});
   await expect(service.refreshPersonal("alice","card0","normal",{})).rejects.toMatchObject({status:429,message:"Research changed concurrently. Refresh its status before retrying."});
   expect(fetchMock).not.toHaveBeenCalled();
   await expect(service.refreshPersonal("alice","card0","normal",{})).resolves.toMatchObject({status:"PENDING"});
   await service.waitForJobs();
   expect(db.personalAiReport.updateMany).toHaveBeenCalledWith({where:{userId:"alice",cardId:"card0",variant:"normal",generation:expect.any(String)},data:{status:"UNAVAILABLE",payload:expect.objectContaining({evidence:[]})}});
   expect(fetchMock).not.toHaveBeenCalled();
  });
  it("does not search, reuse stale evidence, or expose an OpenAI response body on private billing failure",async()=>{
   const {service,reports,fetchMock}=await cachedPersonalFixture();
   await createAiSettings(db as unknown as PrismaClient).savePersonal("alice",{key:"fixture-private-openai",settings:{provider:"openai",model:"gpt-4.1-mini",effort:"none",search:"cached",depth:"standard"}});
   const evidence=[5,20,31].map((age,index)=>({id:`S${index+1}`,url:`https://public.test/${index}`,domain:"public.test",title:"Public evidence",excerpt:"Example",category:"Community",retrievedAt:new Date(Date.now()-age*DAY_MS).toISOString(),publishedAt:null}));
   reports.set("prior",{kind:"CARD",cardId:"card0",variant:"normal",status:"COMPLETED",updatedAt:new Date(),payload:{evidence}});
   const json=vi.fn().mockResolvedValue({error:"fixture-private-openai"});
   fetchMock.mockResolvedValue({ok:false,status:402,json});
   await expect(service.refreshPersonal("alice","card0","normal",{})).resolves.toMatchObject({status:"PENDING"});
   await service.waitForJobs();
   expect(fetchMock).toHaveBeenCalledTimes(1);
   const [url,init]=fetchMock.mock.calls[0];
   expect(url).toBe("https://api.openai.com/v1/chat/completions");
   expect(init.headers.Authorization).toBe("Bearer fixture-private-openai");
   const body=JSON.parse(init.body);
   expect(body).not.toHaveProperty("reasoning_effort");
   expect(body).toMatchObject({model:"gpt-4.1-mini",max_completion_tokens:2400,store:false});
   expect(JSON.parse(body.messages[1].content).evidence).toEqual([evidence[0],{...evidence[1],recentQuery:false}]);
   expect(json).not.toHaveBeenCalled();
   expect(db.personalAiReport.updateMany).toHaveBeenCalledExactlyOnceWith({where:{userId:"alice",cardId:"card0",variant:"normal",generation:expect.any(String)},data:{status:"FAILED",payload:{failure:{message:"OpenAI model returned HTTP 402 — Insufficient provider account balance. Check billing before retrying.",stop:true}}}});
   expect(reports.size).toBe(1);
  });
 it("scheduled runs honor stored credentials immediately and never fall back after disable or decryption failure",async()=>{
  fixture();
  vi.stubEnv("AI_ENCRYPTION_SECRET",Buffer.alloc(32,2).toString("base64"));
  vi.stubEnv("INTELLIGENCE_DAILY_CARDS","0");
  db.globalAiSettings.upsert.mockImplementation(async ({create})=>{db.globalAiSettings.findUnique.mockResolvedValue(create);return create;});
  const settings=createAiSettings(db as unknown as PrismaClient),service=createIntelligenceService(db as unknown as PrismaClient);
  const opts={provider:"openai",model:"gpt-5.4-mini",effort:"none",search:"searxng",depth:"standard"};
  const fetchMock=vi.fn(async (url:URL|string,_init?:RequestInit)=>typeof url==="string"?{ok:false,status:401}:{ok:true,text:async()=>'<article class="result"><h3><a href="https://source.test/post">Public evidence</a></h3><p class="content">Public excerpt</p></article>'});
  vi.stubGlobal("fetch",fetchMock);
  await settings.saveGlobal("operator",{mode:"stored",settings:opts,key:"fixture-operator"});
  await service.daily();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.lastCall?.[0]).toBe("https://api.openai.com/v1/chat/completions");
  expect(fetchMock.mock.lastCall?.[1]).toMatchObject({headers:{Authorization:"Bearer fixture-operator"}});
  vi.stubEnv("AI_ENCRYPTION_SECRET","");
  expect(await settings.globalRun()).toBeNull();
  await settings.saveGlobal("operator",{mode:"disabled"});
  await service.daily();expect(fetchMock).toHaveBeenCalledTimes(3);
 });
 it("loads one cached market dataset and computes data for all tabs",async()=>{
  const {service}=fixture();
  const overview=await service.overview();
  expect(overview.priced).toBe(8);expect(overview.report.status).toBe("NONE");
  expect(overview.windows.find(w=>w.days===7)?.compared).toBe(8);
  const screen=await service.screen({category:"all",search:"Card 0",rarity:"Enchanted",minPrice:1,maxPrice:100,page:1});
  expect(screen.total).toBe(1);
  expect((await service.search("1/204"))[0].id).toBe("card0");
  expect((await service.card("card0","normal")).technical.price).toBe(23.2);
  await expect(service.card("card0","foil")).rejects.toMatchObject({status:400});
  await expect(service.card("absent","normal")).rejects.toMatchObject({status:404});
  const advisor=await service.advisor("private-user",50,"wishlist",{quantity:1,foilQuantity:1,holofoilQuantity:1});
  expect(advisor.shortlist[0]).toMatchObject({owned:1,quantity:2,total:46.4});
  expect(db.inventoryEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{userId:"private-user"}}));
  expect(db.collectorPlan.findMany).toHaveBeenCalledWith({where:{userId:"private-user"}});
  expect(db.card.findMany).toHaveBeenCalledTimes(1);
 });
 it("restricts every intelligence tab and scheduled report to the five premium rarities",async()=>{
  const rarities=[...INTELLIGENCE_RARITIES,"Common","Uncommon","Rare","Super Rare","Legendary","Unknown"];
  const catalog=rarities.map((rarity,i)=>({...cards[0],id:"r"+i,name:rarity,rarity,externalId:i+1,tcgPlayerId:i+1}));
  catalog.push({...catalog[0],id:"unpriced",name:"Unpriced promo",rarity:"Promo",tcgPlayerId:null});
  const {service,generate}=fixture(catalog);
  db.inventoryEntry.findMany.mockResolvedValue([{cardId:"r0",quantity:1,foilQuantity:0,holofoilQuantity:0},{cardId:"unpriced",quantity:2,foilQuantity:0,holofoilQuantity:0},{cardId:"r9",quantity:50,foilQuantity:15,holofoilQuantity:0}]);
  db.collectorPlan.findMany.mockResolvedValue([{cardId:"r0",variant:"normal",desired:2,targetUsd:30,priority:"High",goal:2},{cardId:"r9",variant:"normal",desired:20,targetUsd:100,priority:"High",goal:20}]);
  const overview=await service.overview();
  expect(overview).toMatchObject({priced:5,catalogPrintings:6});
  expect(overview.windows[1].compared).toBe(5);
  expect(db.card.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{rarity:{in:[...INTELLIGENCE_RARITIES],mode:"insensitive"}}}));
  const filters={category:"all" as const,search:"",rarity:"",minPrice:0,maxPrice:1e6,page:1};
  const screen=await service.screen(filters);
  expect(screen.rarities).toEqual(INTELLIGENCE_RARITIES);
  expect(screen.items.map(o=>o.card.rarity).sort()).toEqual([...INTELLIGENCE_RARITIES].sort());
  const multi=await service.screen({...filters,category:["momentum","research"],rarity:"iconic, Promo"});
  expect(multi.items.map(o=>o.card.rarity).sort()).toEqual(["Iconic","Promo"]);expect(multi.total).toBe(2);
  expect((await service.screen({...filters,category:["buy","hold"],rarity:"Iconic,Promo"})).total).toBe(0);
  expect((await service.screen({...filters,rarity:"Legendary"})).total).toBe(0);
  expect((await service.search("Legendary"))).toEqual([]);
  expect((await service.search("Promo")).map(c=>c.id)).toEqual(["r3","unpriced"]);
  for(const id of ["r5","r6","r7","r8","r9","r10"]){
    await expect(service.card(id,"normal")).rejects.toMatchObject({status:404});
    await expect(service.refreshCard(id,"normal","user")).rejects.toMatchObject({status:404});
  }
  expect(generate).not.toHaveBeenCalled();
  const advisor=await service.advisor("user",500,"wishlist",{quantity:1,foilQuantity:1,holofoilQuantity:1});
  expect(advisor).toMatchObject({pricedCopies:1,unpricedCopies:2,concentration:[{share:100}]});
  expect(advisor.shortlist.map(o=>o.card.id)).toEqual(["r0"]);
  vi.stubEnv("INTELLIGENCE_DAILY_CARDS","5");
  await service.daily();
  expect(generate.mock.calls.map(([req])=>req.kind==="MARKET"?req.kind:req.card.rarity)).toEqual(["MARKET",...INTELLIGENCE_RARITIES]);
  await service.refreshCard("unpriced","normal","user");await service.waitForJobs();
  expect(generate.mock.calls.at(-1)?.[0]).toMatchObject({kind:"CARD",card:{id:"unpriced"}});
 });
 it("bulk research includes unpriced premium finishes, skips completed reports, and ignores the scheduled cap",async()=>{
  const catalog=[{...cards[0],rarity:"Iconic",foilTypes:["None","Lava"]},{...cards[1],rarity:"Promo",tcgPlayerId:null,foilTypes:["Lava"]},{...cards[2],rarity:"Legendary"}];
  const {service,generate,reports}=fixture(catalog);mockBulkJobs();
  vi.stubEnv("INTELLIGENCE_DAILY_CARDS","0");
  await service.refreshCard("card0","normal","user");await service.waitForJobs();
  generate.mockResolvedValueOnce({status:"UNAVAILABLE",payload:unavailableResearch({kind:"CARD",card:catalog[0],variant:"holofoil",technical:(await service.card("card0","holofoil")).technical,sourceUpdatedAt:asOf.toISOString()})});
  await service.bulk.start();await service.bulk.kick();
  expect(await service.bulk.status()).toMatchObject({job:{status:"COMPLETED",total:3,processed:3,skipped:1,completed:1,unavailable:1}});
  expect(generate.mock.calls.map(([r])=>r.kind==="CARD"?[r.card.id,r.variant]:null)).toEqual([["card0","normal"],["card0","holofoil"],["card1","holofoil"]]);
  expect(reports.get("CARD:32:card1:holofoil").status).toBe("COMPLETED");
  expect(reports.has("CARD:32:card2:normal")).toBe(false);
 });
 it("bulk waits for an orphaned pending report and retries that same printing after cooldown",async()=>{
  const {service,generate,reports}=fixture([cards[0]]);mockBulkJobs();
  const key="CARD:32:card0:normal";reports.set(key,{key,kind:"CARD",status:"PENDING",runId:32,cardId:"card0",variant:"normal",payload:null,updatedAt:new Date()});
  await service.bulk.start();await service.bulk.kick();
  expect(generate).not.toHaveBeenCalled();expect((await service.bulk.status()).job).toMatchObject({status:"RUNNING",processed:0});
  reports.get(key).updatedAt=new Date(Date.now()-16*60_000);
  await service.bulk.kick();expect(generate).toHaveBeenCalledTimes(1);expect((await service.bulk.status()).job).toMatchObject({status:"COMPLETED",completed:1});
 });
 it("does not count a recent cached failed report as a new bulk failure after restart",async()=>{
  const {service,generate,reports}=fixture([cards[0]]);mockBulkJobs();
  const key="CARD:32:card0:normal";reports.set(key,{key,kind:"CARD",status:"FAILED",runId:32,cardId:"card0",variant:"normal",payload:{failure:{message:"Previous provider failure",stop:true}},updatedAt:new Date()});
  await service.bulk.start();await service.bulk.kick();expect(generate).not.toHaveBeenCalled();expect((await service.bulk.status()).job).toMatchObject({status:"RUNNING",processed:0,failed:0,message:expect.stringContaining("cooldown")});
  reports.get(key).updatedAt=new Date(Date.now()-16*60_000);await service.bulk.kick();expect(generate).toHaveBeenCalledTimes(1);expect((await service.bulk.status()).job).toMatchObject({status:"COMPLETED",completed:1,failed:0});
 });
 it("persists safe provider diagnostics for failed reports and pauses bulk immediately",async()=>{
  const {service,generate,reports}=fixture([cards[0]]);mockBulkJobs();
  generate.mockRejectedValueOnce(httpFailure("DeepSeek Search",402));
  await service.bulk.start();await service.bulk.kick();
  const status=await service.bulk.status();expect(status.job).toMatchObject({status:"PAUSED",failed:1,processed:1,message:expect.stringContaining("HTTP 402")});
  const detail=await service.card("card0","normal");expect(detail.report).toMatchObject({status:"FAILED",payload:null,failure:{message:expect.stringContaining("Insufficient DeepSeek account balance"),stop:true}});
  expect(reports.get("CARD:32:card0:normal").payload.failure.message).toContain("HTTP 402");
 });
 it("stores exact printing reports and reuses shared completed research",async()=>{
  const {service,generate,reports}=fixture();
  expect((await service.refreshCard("card0","normal","user")).status).toBe("PENDING");
  await service.waitForJobs();
  const result=await service.card("card0","normal");expect(result.report.status).toBe("COMPLETED");
  expect((await service.refreshCard("card0","normal","other")).status).toBe("COMPLETED");
  expect(generate).toHaveBeenCalledTimes(1);
  expect(reports.get("CARD:32:card0:normal")).toMatchObject({kind:"CARD",runId:32,cardId:"card0",variant:"normal"});
  await service.refreshMarket("user");await service.waitForJobs();
  expect((await service.overview()).previous).toHaveLength(0);
  expect(reports.get("MARKET:premium-v1:32")).toMatchObject({kind:"MARKET",runId:32});
  reports.set("MARKET:31",{...reports.get("MARKET:premium-v1:32"),key:"MARKET:31",runId:31});
  expect((await service.overview()).previous).toHaveLength(0);
  reports.set("MARKET:premium-v1:31",{...reports.get("MARKET:premium-v1:32"),key:"MARKET:premium-v1:31",runId:31});
  expect((await service.overview()).previous).toHaveLength(1);
  const previous={...reports.get("CARD:32:card0:normal"),key:"CARD:31:card0:normal",runId:31};
  previous.payload={...previous.payload,technicalAtResearch:{...result.technical,price:20}};
  reports.set(previous.key,previous);
  expect((await service.card("card0","normal")).archive[0]).toMatchObject({key:previous.key,changeSince:16,opportunity:{technical:{price:20}}});
  const req=generate.mock.calls[0][0];
  expect(req).not.toHaveProperty("userId");expect(req).not.toHaveProperty("inventory");
 });
 it("deduplicates in-flight requests, throttles simultaneous and per-account research",async()=>{
  const {service,generate}=fixture();
  let release!:()=>void;const delay=new Promise<void>(r=>{release=r});
  generate.mockImplementation(async req=>{await delay;return {status:"COMPLETED",payload:{...unavailableResearch(req),confidence:"Low"}};});
  await Promise.all([service.refreshCard("card0","normal","a"),service.refreshCard("card0","normal","b")]);
  await service.refreshCard("card1","normal","a");
  await expect(service.refreshCard("card2","normal","a")).rejects.toMatchObject({status:429});
  expect(generate).toHaveBeenCalledTimes(2);release();await service.waitForJobs();
  // The same account can launch at most 6 new reports per hour; cached reports remain readable.
  for(let i=2;i<6;i++){await service.refreshCard("card"+i,"normal","a");await service.waitForJobs();}
  // Concurrent dedupe may attribute card0 to either account: make sure a reaches the cap.
  try{await service.refreshCard("card6","normal","a");await service.waitForJobs();}catch(e){expect(e).toMatchObject({status:429});}
  await expect(service.refreshCard("card7","normal","a")).rejects.toMatchObject({status:429});
  expect((await service.refreshCard("card0","normal","a")).status).toBe("COMPLETED");
 });
 it("persists failure, retries stale jobs, and does not call a disabled provider",async()=>{
  const {service,generate,reports}=fixture();generate.mockRejectedValueOnce(new Error("provider unavailable"));
  await service.refreshCard("card0","normal","u");await service.waitForJobs();
  expect((await service.card("card0","normal")).report.status).toBe("FAILED");
  expect((await service.refreshCard("card0","normal","u")).status).toBe("FAILED");
  reports.get("CARD:32:card0:normal").updatedAt=new Date(Date.now()-20*60000);
  await service.refreshCard("card0","normal","u");await service.waitForJobs();
  expect((await service.card("card0","normal")).report.status).toBe("COMPLETED");
  const pending={...reports.get("CARD:32:card0:normal"),status:"PENDING",updatedAt:new Date(Date.now()-20*60000)};reports.set("CARD:32:card0:normal",pending);
  expect((await service.card("card0","normal")).report.status).toBe("FAILED");
  const disabled=createIntelligenceService(db as unknown as PrismaClient,{generate,configured:()=>false});
  expect((await disabled.refreshCard("card1","normal","u")).status).toBe("NOT_CONFIGURED");
  await disabled.daily();
 });
 it("generates bounded daily research once per completed source build",async()=>{
  const {service,generate}=fixture();vi.stubEnv("INTELLIGENCE_DAILY_CARDS","2");
  await service.daily();
  expect(generate).toHaveBeenCalledTimes(3);expect(generate.mock.calls[0][0].kind).toBe("MARKET");
  await service.daily();expect(generate).toHaveBeenCalledTimes(3);
  vi.stubEnv("INTELLIGENCE_DAILY_CARDS","0");await service.daily();expect(generate).toHaveBeenCalledTimes(3);
 });
 it("handles an empty catalog and missing price snapshots without fabricating data",async()=>{
  const {service}=fixture();db.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValue(null);
  const data=await service.overview();expect(data.asOf).toBeNull();expect(data.priced).toBe(0);
  await expect(service.refreshMarket("u")).rejects.toMatchObject({status:409});
  const card=await service.card("card0","normal");expect(card.technical.price).toBeNull();
  await service.daily();expect(db.marketIntelligenceReport.upsert).not.toHaveBeenCalled();
 });
});
