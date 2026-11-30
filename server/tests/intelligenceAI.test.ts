import { afterEach,describe,it,expect,vi } from "vitest";
import { gatherEvidence, generateResearch, researchQueries, validateResearch, unavailableResearch, type Evidence, type ResearchRequest } from "../src/services/intelligenceAI.js";
import { technicalFor, type IntelCard } from "../src/services/intelligenceMetrics.js";
const now=new Date().toISOString();
const market:ResearchRequest={kind:"MARKET",sourceUpdatedAt:now,market:{windows:[],regime:"Mixed",priced:100,strongestSets:[],strongestRarities:[]}};
const card:IntelCard={id:"card",externalId:1,tcgPlayerId:1,name:"Elsa",subtitle:"Spirit",cardNumber:"1/204",setName:"First",setCode:"1",setNumber:1,rarity:"Promo",foilTypes:["Lava"],imageUrl:"",color:"Amber",cardType:"Character",inkCost:4,abilities:""};
const requestCard:ResearchRequest={kind:"CARD",card,variant:"holofoil",technical:technicalFor([],[]),sourceUpdatedAt:now};
const fixture=(id:string,domain:string):Evidence=>({id,domain,title:"Example",url:`https://${domain}/x`,excerpt:"Relevant source text",category:"Community",retrievedAt:now,publishedAt:null});
const sources=[fixture("S1","a.test"),fixture("S2","b.test")];
const raw={summary:{text:"Interpretation",sources:["S1","fake"]},positives:[{text:"Evidence",sources:["S1"]},{text:"Invented",sources:["bad"]}],risks:[{text:"Risk",sources:["S2"]}],catalysts:[],sentiment:[{source:"S1",rating:2,reason:"Positive"},{source:"S2",rating:0,reason:"Neutral"},{source:"S2",rating:-2,reason:"Duplicate"},{source:"fake",rating:2,reason:"bad"}],factors:[{key:"scarcity",score:80,metadata:true,reason:"Rarity proxy"},{key:"collector",score:90,sources:["S1"],reason:"Interest"},{key:"set",score:70,metadata:true,reason:"Origin"},{key:"competitive",score:101,sources:["S2"],reason:"bad"},{key:"risk",score:80,metadata:true,reason:"unsupported"}]};
const html=(domain:string)=>`<article class="result"><h3><a href="https://${domain}/post">Lorcana market</a></h3><p class="content">Discussion about collector demand</p><time datetime="2026-11-01"></time></article><article class="result"><h3><a href="javascript:alert(1)">Unsafe</a></h3><p class="content">Unsafe</p></article>`;
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe("source-grounded intelligence",()=>{
 it("only accepts cited evidence and computes coverage/sentiment without inventing unknowns",()=>{
  const p=validateResearch(raw,requestCard,sources);
  expect(p.summary.sources).toEqual(["S1"]);expect(p.positives).toHaveLength(1);expect(p.risks).toHaveLength(1);
  expect(p.sentiment.score).toBe(75);expect(p.sentiment.samples).toHaveLength(2);
  expect(p.fundamentalCoverage).toBe(60);expect(p.fundamentalScore).toBe(81);
  expect(p.pillars.find(x=>x.key==="competitive")?.score).toBeNull();expect(p.pillars.find(x=>x.key==="risk")?.score).toBeNull();
  expect(validateResearch(raw,market,sources).pillars).toEqual([]);
  const empty=validateResearch(null,requestCard,[]);expect(empty).toMatchObject({fundamentalScore:null,fundamentalCoverage:0,confidence:"Insufficient"});
  expect(unavailableResearch(requestCard).pillars).toHaveLength(6);
  expect(validateResearch(raw,market,[sources[0],fixture("S2","a.test")]).sentiment.score).toBeNull();
  expect(validateResearch(raw,market,[sources[0],{...sources[1],recentQuery:false}]).sentiment.score).toBeNull();
  expect(validateResearch(raw,market,[sources[0],{...sources[1],publishedAt:"2020-01-01T00:00:00Z"}]).sentiment.score).toBeNull();
 });
 it("searches recent public sources, deduplicates URLs and keeps only explicit dates",async()=>{
  expect(researchQueries(requestCard)[0].query).toContain("1/204");
  expect(researchQueries(market)[0].query).toContain("Disney Lorcana TCG (Iconic OR Enchanted OR Special OR Promo OR Epic)");
  vi.stubEnv("SEARXNG_URL","https://search.test");
  const f=vi.fn().mockResolvedValueOnce({ok:true,text:async()=>html("a.test")}).mockResolvedValueOnce({ok:true,text:async()=>html("a.test")}).mockResolvedValueOnce({ok:true,text:async()=>html("b.test").replace("2026-11-01","invalid")}).mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch",f);
  const result=await gatherEvidence(market);expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({id:"S1",domain:"a.test",publishedAt:"2026-11-01T00:00:00.000Z"});
  expect(result[1].publishedAt).toBeNull();
  expect(f.mock.calls[0][0].searchParams.get("time_range")).toBe("month");
 });
 it("does not call the AI provider without a key or source evidence",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","");
  const fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);
  expect((await generateResearch(market)).status).toBe("UNAVAILABLE");expect(fetchMock).not.toHaveBeenCalled();
  vi.stubEnv("DEEPSEEK_API_KEY","test-key");fetchMock.mockResolvedValue({ok:false,status:503});
  expect((await generateResearch(market)).status).toBe("UNAVAILABLE");expect(fetchMock).toHaveBeenCalledTimes(4);
 });
 it("validates structured model output and rejects provider failure",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","test-key");
  const f=vi.fn().mockResolvedValueOnce({ok:true,text:async()=>html("a.test")}).mockResolvedValueOnce({ok:true,text:async()=>html("b.test")}).mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(raw)}}]})});
  vi.stubGlobal("fetch",f);
  const result=await generateResearch(requestCard);expect(result.status).toBe("COMPLETED");
  expect(f.mock.calls[4][0]).toBe("https://api.deepseek.com/chat/completions");
  const body=JSON.parse(f.mock.calls[4][1].body);expect(body).toMatchObject({model:"deepseek-flash",thinking:{type:"disabled"},max_tokens:2400,response_format:{type:"json_object"}});expect(body.messages[0].content).toContain("untrusted data");expect(body.messages[1].content).toContain("1/204");
  f.mockReset();f.mockResolvedValueOnce({ok:true,text:async()=>html("a.test")}).mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:false,status:429});
  await expect(generateResearch(market)).rejects.toThrow(/429/);
 });
});
