import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("legacy card analysis DeepSeek model", () => {
  it("requests the current Flash model without thinking and retains JSON output", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "mock-key");
    vi.stubEnv("SEARXNG_URL", "https://search.test");
    vi.resetModules();
    const { analyzeCardMarket } = await import("../src/services/analysis.js");
    const f = vi.fn(async (url: string | URL, options?: RequestInit) => {
      if (String(url).startsWith("https://search.test/")) return {ok: true, text: async () => ""};
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      expect(options?.headers).toMatchObject({Authorization: "Bearer mock-key"});
      expect(JSON.parse(String(options?.body))).toMatchObject({
        model: "deepseek-flash", thinking: {type: "disabled"},
        max_tokens: 3500, response_format: {type: "json_object"},
      });
      return {ok: true, json: async () => ({choices: [{message: {content: JSON.stringify({summary: "Research complete", investmentScore: 75})}}]})};
    });
    vi.stubGlobal("fetch", f);
    const result = await analyzeCardMarket({name: "Elsa", subtitle: "Spirit", color: "Amethyst", rarity: "Enchanted", setName: "The First Chapter", setCode: "1", cardNumber: "1/204", inkCost: 8, cardType: "Character", types: [], abilities: ""});
    expect(JSON.parse(result)).toMatchObject({summary: "Research complete", investmentScore: 75});
    expect(f).toHaveBeenCalledTimes(4);
  });
});
