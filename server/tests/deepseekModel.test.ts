import { afterEach, describe, expect, it, vi } from "vitest";
import { aiSearchProvider, deepseekChatOptions, deepseekQuery, searchDeepSeek } from "../src/services/deepseek.js";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const card = {name: "Elsa", subtitle: "Spirit", color: "Amethyst", rarity: "Enchanted", setName: "The First Chapter", setCode: "1", cardNumber: "1/204", inkCost: 8, cardType: "Character", types: [], abilities: ""};
const completion = {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({summary:"Research complete",investmentScore:75})}}]})};
describe("DeepSeek model and search configuration", () => {
  it("uses Pro and DeepSeek Search by default, supports Flash and SearXNG, and rejects unsupported settings", () => {
    vi.stubEnv("DEEPSEEK_MODEL", ""); vi.stubEnv("AI_SEARCH_PROVIDER", "");
    expect(deepseekChatOptions()).toEqual({model:"deepseek-v4-pro",thinking:{type:"disabled"}});expect(aiSearchProvider()).toBe("deepseek");
    vi.stubEnv("DEEPSEEK_MODEL", " deepseek-flash "); vi.stubEnv("AI_SEARCH_PROVIDER", " searxng ");
    expect(deepseekChatOptions().model).toBe("deepseek-flash");expect(aiSearchProvider()).toBe("searxng");
    vi.stubEnv("DEEPSEEK_MODEL", "deepseek-chat");vi.stubEnv("AI_SEARCH_PROVIDER", "other");
    expect(()=>deepseekChatOptions()).toThrow(/DEEPSEEK_MODEL/);expect(()=>aiSearchProvider()).toThrow(/AI_SEARCH_PROVIDER/);
  });
  it("compacts long Unicode queries while preserving quoted exact printing and date/site constraints", () => {
    const query='Disney Lorcana "Graveyard of Christmas Future – Lonely Resting Place" "210/204" The First Chapter holofoil collector discussion announcements site:reddit.com/r/Lorcana';
    const compact=deepseekQuery(query,true);
    expect([...compact].length).toBeLessThanOrEqual(128);expect(compact).toContain('"Graveyard of Christmas Future – Lonely Resting Place"');expect(compact).toContain('"210/204"');expect(compact).toContain('site:reddit.com/r/Lorcana');expect(compact).toMatch(/after:\d{4}-\d{2}-\d{2}/);
    expect(deepseekQuery('Lorcana "Elsa"',false)).toBe('Lorcana "Elsa"');
    expect(()=>deepseekQuery("  ",true)).toThrow(/empty/);expect(()=>deepseekQuery('"'+"x".repeat(130)+'"',false)).toThrow(/128-character/);
  });
  it("uses structured search results, safe URLs, source dates and bounded result counts",async()=>{
    vi.stubEnv("DEEPSEEK_API_KEY","mock-key");
    const result=(patch:object)=>({title:" Card ",url:"https://example.com/card#fragment",summary:"Long summary",snippet:"Short excerpt",date:"2026-01-01T00:00:00Z",...patch});
    const f=vi.fn().mockResolvedValue({ok:true,json:async()=>({results:[result({}),result({url:"https://a.test/card",summary:"",date:null}),result({url:"javascript:alert(1)"}),result({url:"https://user:pass@example.com/"}),result({url:"not a url"}),result({url:"http://localhost/"}),result({url:"https://b.test/",date:"2099-01-01T00:00:00Z"}),result({title:""}),result({url:"https://too-many.test"})]})});
    vi.stubGlobal("fetch", f);
    expect(await searchDeepSeek('Lorcana "Elsa"')).toEqual([{title:"Card",url:"https://example.com/card",content:"Long summary",publishedAt:"2026-01-01T00:00:00.000Z"},{title:"Card",url:"https://a.test/card",content:"Short excerpt",publishedAt:null},{title:"Card",url:"https://b.test/",content:"Long summary",publishedAt:null}]);
    expect(f.mock.calls[0][0]).toBe("https://api.deepseek.com/v1/tools/search");expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({query:'Lorcana "Elsa"',count:8,need_content:false});
    f.mockResolvedValueOnce({ok:true,json:async()=>({results:[null,[],"wrong",{title:"x",url:2,summary:"text"},{title:"x",url:"https://a.test",summary:7},{title:"x",url:"https://a.test",summary:"text",date:"2026-xx-xxT00:00:00Z"}]})});
    expect(await searchDeepSeek("Lorcana")).toEqual([{title:"x",url:"https://a.test/",content:"text",publishedAt:null}]);
    f.mockResolvedValueOnce({ok:true,json:async()=>({unexpected:[]})});await expect(searchDeepSeek("Lorcana")).rejects.toThrow(/invalid results/);
    f.mockResolvedValueOnce({ok:false,status:401});await expect(searchDeepSeek("Lorcana")).rejects.toThrow(/HTTP 401/);
    vi.stubEnv("DEEPSEEK_API_KEY","");await expect(searchDeepSeek("Lorcana")).rejects.toThrow(/not configured/);
  });
  it.each([{model:"deepseek-v4-pro",provider:"deepseek"},{model:"deepseek-flash",provider:"searxng"}])("applies the $model / $provider settings to legacy card analysis", async ({model,provider}) => {
    vi.stubEnv("DEEPSEEK_API_KEY", "mock-key");vi.stubEnv("DEEPSEEK_MODEL",model);vi.stubEnv("AI_SEARCH_PROVIDER",provider);
    vi.stubEnv("SEARXNG_URL", "https://search.test");vi.resetModules();
    const { analyzeCardMarket } = await import("../src/services/analysis.js");
    const f = vi.fn(async (url: string | URL, options?: RequestInit) => {
      if (provider==="searxng"&&String(url).startsWith("https://search.test/")) return {ok:true,text:async()=>""};
      if (provider==="deepseek"&&url==="https://api.deepseek.com/v1/tools/search"){
        expect(JSON.parse(String(options?.body)).query).toContain('"1/204"');return {ok:true,json:async()=>({results:[]})};
      }
      expect(url).toBe("https://api.deepseek.com/chat/completions");expect(options?.headers).toMatchObject({Authorization:"Bearer mock-key"});
      expect(JSON.parse(String(options?.body))).toMatchObject({model,thinking:{type:"disabled"},max_tokens:3500,response_format:{type:"json_object"}});
      return completion;
    });
    vi.stubGlobal("fetch", f);
    expect(JSON.parse(await analyzeCardMarket(card))).toMatchObject({summary:"Research complete",investmentScore:75});expect(f).toHaveBeenCalledTimes(4);
  });
});
