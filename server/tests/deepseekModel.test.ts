import { afterEach, describe, expect, it, vi } from "vitest";
import { aiSearchProvider, deepseekChatOptions, deepseekQuery, searchDeepSeek } from "../src/services/deepseek.js";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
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
});
