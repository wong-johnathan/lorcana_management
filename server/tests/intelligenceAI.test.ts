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
 it("does not use the shared SearXNG endpoint when personal web search is not explicitly configured",async()=>{
  vi.stubEnv("SEARXNG_URL","https://shared-search.test");
  vi.stubEnv("AI_PERSONAL_SEARXNG_URL","");
  const fetchMock=vi.fn().mockResolvedValue({ok:false,status:503});vi.stubGlobal("fetch",fetchMock);
  await expect(generateResearch(requestCard,{key:"personal-fixture",private:true,settings:{provider:"openai",model:"gpt-5.4-mini",effort:"none",search:"searxng",depth:"standard"}},sources)).rejects.toThrow("Personal SearXNG is not configured");
  expect(fetchMock).not.toHaveBeenCalled();
 });
 it("does not downgrade failed private web search to a cached-only analysis",async()=>{
  vi.stubEnv("SEARXNG_URL","https://shared-search.test");
  vi.stubEnv("AI_PERSONAL_SEARXNG_URL"," https://private-search.test/searxng/ ");vi.stubEnv("DEEPSEEK_API_KEY","shared-fixture");
  const f=vi.fn().mockResolvedValue({ok:false,status:503});vi.stubGlobal("fetch",f);
  await expect(generateResearch(requestCard,{key:"personal-fixture",private:true,settings:{provider:"openai",model:"gpt-5.4-mini",effort:"none",search:"searxng",depth:"deep"}},sources)).rejects.toThrow(/SearXNG/);
  expect(f).toHaveBeenCalledTimes(4);
  for(const [url,init] of f.mock.calls){
   expect(url.origin).toBe("https://private-search.test");
   expect(url.pathname).toBe("/searxng/search");
   expect(init.redirect).toBe("error");
   expect(new Headers(init.headers).has("Authorization")).toBe(false);
  }
 });
 it("uses only the supplied OpenAI credential and cached public evidence",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","shared-fixture");
  const f=vi.fn().mockResolvedValue({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(raw)}}]})});vi.stubGlobal("fetch",f);
  const result=await generateResearch(requestCard,{key:"personal-fixture",settings:{provider:"openai",model:"gpt-5.4-mini",effort:"xhigh",search:"cached",depth:"standard"}},sources);
  expect(f).toHaveBeenCalledTimes(1);
  const [url,init]=f.mock.calls[0]; expect(url).toBe("https://api.openai.com/v1/chat/completions");
  expect(init.headers.Authorization).toBe("Bearer personal-fixture");expect(init.redirect).toBe("error");
  expect(JSON.parse(init.body)).toMatchObject({model:"gpt-5.4-mini",reasoning_effort:"xhigh",max_completion_tokens:12288,store:false,response_format:{type:"json_object"}});
  expect(result.payload).toMatchObject({model:"gpt-5.4-mini",searchProvider:"cached",sentiment:{score:75}});
 });
 it("rejects DeepSeek web search for an OpenAI run before any outbound request",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","fixture-shared");
  const fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);
  await expect(generateResearch(requestCard,{key:"fixture-private",private:true,settings:{provider:"openai",model:"gpt-5.4-mini",effort:"none",search:"deepseek",depth:"standard"}},sources)).rejects.toMatchObject({failure:{message:"DeepSeek Search requires a DeepSeek key.",stop:true}});
  expect(fetchMock).not.toHaveBeenCalled();
 });
 it("filters credentials from model evidence and rejects echoed credentials in the response",async()=>{
  const key="fixture-private-echo";
  const run={key,private:true,settings:{provider:"openai",model:"gpt-5.4-mini",effort:"none",search:"cached",depth:"standard"}} as const;
  const contaminated={...sources[1],excerpt:`Public snippet with ${key}`};
  const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({summary:{text:key,sources:["S1"]}})}}]})});
  vi.stubGlobal("fetch",fetchMock);
  await expect(generateResearch(requestCard,run,[contaminated])).resolves.toMatchObject({status:"UNAVAILABLE",payload:{evidence:[]}});
  expect(fetchMock).not.toHaveBeenCalled();
  await expect(generateResearch(requestCard,run,[sources[0],contaminated,sources[0]])).rejects.toMatchObject({failure:{message:"OpenAI model returned a report that could not be safely stored. Retry after a short wait.",stop:false}});
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [,init]=fetchMock.mock.calls[0];
  expect(init.body).not.toContain(key);
  expect(JSON.parse(JSON.parse(init.body).messages[1].content).evidence).toEqual([sources[0]]);
 });
 it("sanitizes private provider failures without falling back to shared reasoning",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","fixture-shared");
  const run={key:"fixture-private",private:true,settings:{provider:"openai",model:"gpt-5.4-mini",effort:"none",search:"cached",depth:"standard"}} as const;
  const fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);
  const timeout=new DOMException("fixture-private", "TimeoutError");
  const invalid=new Error("fixture-private");
  fetchMock.mockRejectedValueOnce(timeout).mockRejectedValueOnce(invalid)
    .mockResolvedValueOnce({ok:true,json:async()=>{throw timeout;}})
    .mockResolvedValueOnce({ok:true,json:async()=>{throw invalid;}});
  for(const message of ["timed out.","could not connect (network or DNS error).","timed out.","returned invalid JSON."]){
    await expect(generateResearch(requestCard,run,sources)).rejects.toMatchObject({failure:{message:expect.stringContaining(`OpenAI model ${message}`),stop:false}});
  }
  expect(fetchMock).toHaveBeenCalledTimes(4);
  for(const [url,init] of fetchMock.mock.calls){
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer fixture-private");
  }
 });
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
  vi.stubEnv("AI_SEARCH_PROVIDER","searxng");
  vi.stubEnv("SEARXNG_URL","https://search.test");
  const f=vi.fn().mockResolvedValueOnce({ok:true,text:async()=>html("a.test")}).mockResolvedValueOnce({ok:true,text:async()=>html("a.test")}).mockResolvedValueOnce({ok:true,text:async()=>html("b.test").replace("2026-11-01","invalid")}).mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch",f);
  const result=await gatherEvidence(market);expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({id:"S1",domain:"a.test",publishedAt:"2026-11-01T00:00:00.000Z"});
  expect(result[1].publishedAt).toBeNull();
  expect(f.mock.calls[0][0].searchParams.get("time_range")).toBe("month");
 });
 it("does not call the AI provider without a key or source evidence",async()=>{
  vi.stubEnv("AI_SEARCH_PROVIDER","searxng");
  vi.stubEnv("DEEPSEEK_API_KEY","");
  const fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);
  expect((await generateResearch(market)).status).toBe("UNAVAILABLE");expect(fetchMock).not.toHaveBeenCalled();
  vi.stubEnv("DEEPSEEK_API_KEY","test-key");fetchMock.mockResolvedValue({ok:false,status:503});
  expect((await generateResearch(market)).status).toBe("UNAVAILABLE");expect(fetchMock).toHaveBeenCalledTimes(4);
 });
 it("defaults to DeepSeek structured search and V4 Pro, preserving citations and provider timestamps",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","test-key");vi.stubEnv("AI_SEARCH_PROVIDER","");vi.stubEnv("DEEPSEEK_MODEL","");
  const searchResult=(domain:string)=>({title:"Lorcana collector discussion",url:`https://${domain}/post`,summary:"Discussion about collector demand",date:now});
  const f=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({results:[searchResult("a.test")]})})
    .mockResolvedValueOnce({ok:true,json:async()=>({results:[searchResult("a.test"),searchResult("b.test")]})})
    .mockResolvedValueOnce({ok:false,status:503}).mockResolvedValueOnce({ok:true,json:async()=>({results:[]})})
    .mockResolvedValueOnce({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(raw)}}]})});
  vi.stubGlobal("fetch",f);
  const result=await generateResearch(requestCard);
  expect(result.status).toBe("COMPLETED");
  expect(result.payload).toMatchObject({model:"deepseek-v4-pro",searchProvider:"deepseek",evidence:[{id:"S1",domain:"a.test",publishedAt:now,recentQuery:true},{id:"S2",domain:"b.test",publishedAt:now}]});
  for(const [index,[url,options]] of f.mock.calls.slice(0,4).entries()){
    expect(url).toBe("https://api.deepseek.com/v1/tools/search");expect(options.headers.Authorization).toBe("Bearer test-key");
    const body=JSON.parse(options.body);expect(body).toMatchObject({count:8,need_content:false});expect(body.query).toContain('"1/204"');
    expect([...body.query].length).toBeLessThanOrEqual(128);if(index)expect(body.query).toMatch(/after:\d{4}-\d{2}-\d{2}/);else expect(body.query).not.toContain("after:");
  }
  expect(f.mock.calls[4][0]).toBe("https://api.deepseek.com/chat/completions");
  expect(JSON.parse(f.mock.calls[4][1].body)).toMatchObject({model:"deepseek-v4-pro",thinking:{type:"disabled"},max_tokens:2400,response_format:{type:"json_object"}});
 });
 it("distinguishes provider errors from successful searches with no evidence",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","test-key");vi.stubEnv("AI_SEARCH_PROVIDER","deepseek");vi.stubEnv("DEEPSEEK_MODEL","");
  const f=vi.fn().mockResolvedValue({ok:false,status:402});vi.stubGlobal("fetch",f);
  await expect(generateResearch(market)).rejects.toThrow(/DeepSeek Search returned HTTP 402/);
  expect(f).toHaveBeenCalledTimes(4);
  f.mockClear().mockResolvedValue({ok:true,json:async()=>({results:[]})});
  expect((await generateResearch(market)).status).toBe("UNAVAILABLE");expect(f).toHaveBeenCalledTimes(4);
 });
 it("identifies truncated, empty and invalid model reports without exposing provider output",async()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","test-key");vi.stubEnv("AI_SEARCH_PROVIDER","deepseek");vi.stubEnv("DEEPSEEK_MODEL","");
  const search={ok:true,json:async()=>({results:[{title:"Lorcana",url:"https://a.test/post",summary:"Collector evidence",date:now}]})};
  for(const [choice,expected] of [[{finish_reason:"length",message:{content:"secret partial"}},"truncated"],[{message:{content:"  "}},"empty report"],[{message:{content:"secret invalid"}},"invalid report JSON"]] as const){
    const f=vi.fn().mockResolvedValueOnce(search).mockResolvedValueOnce(search).mockResolvedValueOnce(search).mockResolvedValueOnce(search).mockResolvedValueOnce({ok:true,json:async()=>({choices:[choice]})});vi.stubGlobal("fetch",f);
    await expect(generateResearch(requestCard)).rejects.toThrow(expected);
  }
 });
 it("validates structured model output and rejects provider failure",async()=>{
  vi.stubEnv("AI_SEARCH_PROVIDER","searxng");
  vi.stubEnv("DEEPSEEK_MODEL","deepseek-flash");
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
