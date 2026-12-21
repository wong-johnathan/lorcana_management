import { afterEach, describe, expect, it, vi } from "vitest";
import { detectBinder } from "../src/services/binderVision.js";
import { ResearchProviderError } from "../src/services/researchFailure.js";

const key = "private-test-key";
const image = "data:image/jpeg;base64,/9j/2Q==";
const card = { name: "Hiro Hamada", subtitle: "Armor Designer", setCode: "P2", number: "24A", uncertain: false };
const unknown = { name: "", subtitle: "", setCode: "", number: "", uncertain: true };

function mockCompletion(content: unknown, finish_reason = "stop") {
  const response = Response.json({ choices: [{ message: { content }, finish_reason }] });
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("DeepSeek binder vision", () => {
  it("uses Flash vision on one page and preserves duplicate pockets and unknowns in order", async () => {
    const fetch = mockCompletion(JSON.stringify({
      cards: [{ ...card, name: " Hiro Hamada ", setCode: "p2", number: "24a" }, { ...unknown, uncertain: false }, card],
    }));
    const controller = new AbortController();
    expect(await detectBinder(image, key, controller.signal)).toEqual([card, unknown, card]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    expect(options).toMatchObject({ method: "POST", headers: { Authorization: `Bearer ${key}` }, redirect: "error", cache: "no-store" });
    expect(options!.body).not.toContain(key);
    expect(JSON.parse(String(options!.body))).toMatchObject({
      model: "deepseek-flash", thinking: { type: "disabled" }, response_format: { type: "json_object" },
      messages: [
        { role: "system", content: expect.stringContaining("gallery thumbnails") },
        { role: "user", content: [{ type: "text" }, { type: "image_url", image_url: { url: image, detail: "high" } }] },
      ],
    });
    controller.abort();
    expect(options!.signal!.aborted).toBe(true);
  });

  it("accepts a genuinely empty binder page", async () => {
    mockCompletion('{"cards":[]}');
    expect(await detectBinder(image, key)).toEqual([]);
  });

  it.each([
    [JSON.stringify({ cards: [card] }), "length"],
    [null, "stop"],
    ["bad JSON", "stop"],
    ['{"cards":null}', "stop"],
  ] as const)("rejects incomplete model responses (%s, %s)", async (content, reason) => {
    mockCompletion(content, reason);
    await expect(detectBinder(image, key)).rejects.toThrow(/invalid card list/);
  });

  it.each([
    { cards: Array(37).fill(card) },
    { cards: [card], count: 3 },
    { cards: [null] },
    { cards: [1] },
    { cards: [{ ...card, count: 3 }] },
    { cards: [{ ...card, subtitle: "x".repeat(101) }] },
    { cards: [{ ...card, name: "untrusted\ntext" }] },
    { cards: [{ ...card, name: key }] },
  ])("fails the whole page on malformed or unsafe detections (#%#)", async result => {
    mockCompletion(JSON.stringify(result));
    await expect(detectBinder(image, key)).rejects.toThrow("DeepSeek binder scan returned an invalid card list");
  });

  it("keeps other pockets intact and flags unreliable identifiers or confidence for review", async () => {
    mockCompletion(JSON.stringify({ cards: [
      card, { ...card, setCode: "P/2" }, { ...card, number: "24A/P2" }, { ...card, number: 24 },
      { name: "Unknown" }, { ...card, uncertain: "false" },
    ] }));
    const [first, ...uncertain] = await detectBinder(image, key);
    expect(first).toEqual(card);
    expect(uncertain).toHaveLength(5);
    expect(uncertain.every(p => p.uncertain)).toBe(true);
    expect(uncertain[1]).toEqual({ ...card, number: "", setCode: "", uncertain: true });
  });

  it("reports provider status without echoing the API key, photo or provider body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(key + image, { status: 429 })));
    const error = await detectBinder(image, key).catch(error => error);
    expect(error).toBeInstanceOf(ResearchProviderError);
    expect(error.failure).toMatchObject({ stop: true, message: expect.stringContaining("HTTP 429") });
    expect(error.message).not.toContain(key);
    expect(error.message).not.toContain(image);
  });
});
