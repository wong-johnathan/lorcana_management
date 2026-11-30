/** Current supported models and structured Search API.
 * https://api-docs.deepseek.com/quick_start/pricing/
 * https://api-docs.deepseek.com/guides/search/
 */
export const DEEPSEEK_CHAT_URL = "https://api.deepseek.com/chat/completions";
export const DEEPSEEK_SEARCH_URL = "https://api.deepseek.com/v1/tools/search";
export type DeepSeekModel = "deepseek-v4-pro" | "deepseek-flash";
export type SearchProvider = "deepseek" | "searxng";

export function deepseekChatOptions() {
  const model = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-v4-pro";
  if (model !== "deepseek-v4-pro" && model !== "deepseek-flash") {
    throw new Error("DEEPSEEK_MODEL must be deepseek-v4-pro or deepseek-flash");
  }
  // Retain the previous non-thinking token budgets, latency and JSON behavior.
  return {model, thinking: {type: "disabled"}} as const;
}
export function aiSearchProvider(): SearchProvider {
  const provider = process.env.AI_SEARCH_PROVIDER?.trim() || "deepseek";
  if (provider !== "deepseek" && provider !== "searxng") {
    throw new Error("AI_SEARCH_PROVIDER must be deepseek or searxng");
  }
  return provider;
}
export type StructuredSearchResult = {title:string;url:string;content:string;publishedAt:string|null};
const MAX_QUERY_LENGTH = 128;
const length = (value: string) => [...value].length;

/** DeepSeek limits queries to 128 Unicode characters. Preserve exact quoted
 * card name/collector number, site restrictions and recency operators; remove
 * trailing generic search terms first rather than cutting an identifier. */
export function deepseekQuery(query: string, recent: boolean): string {
  const terms: string[] = query.trim().match(/"[^"]*"|\S+/gu) ?? [];
  if (!terms.length) throw new Error("DeepSeek Search query cannot be empty");
  if (recent) terms.push(`after:${new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)}`);
  const protectedTerm = (term: string) => term.startsWith('"') || /^(?:-?site:|after:|before:|lang:)/i.test(term);
  for (let i = terms.length - 1; i >= 0 && length(terms.join(" ")) > MAX_QUERY_LENGTH; i--) {
    if (!protectedTerm(terms[i])) terms.splice(i, 1);
  }
  const result = terms.join(" ");
  if (!result || length(result) > MAX_QUERY_LENGTH) throw new Error("DeepSeek Search query does not fit the 128-character limit without dropping exact printing identifiers");
  return result;
}
function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && stamp <= Date.now() ? new Date(stamp).toISOString() : null;
}
const cleanText = (value: unknown, limit: number) => typeof value === "string" ? value.trim().slice(0, limit) : "";
function publicUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || !url.hostname.includes(".")) return null;
    url.hash = "";
    return url.href;
  } catch { return null; }
}

/** The app chooses and bounds search queries itself so citations come from
 * actual returned result URLs, not model-invented references. No result URL
 * is fetched locally and no user inventory is sent to this provider. */
export async function searchDeepSeek(query: string, recent = false): Promise<StructuredSearchResult[]> {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) throw new Error("DEEPSEEK_API_KEY not configured");
  const response = await fetch(DEEPSEEK_SEARCH_URL, {
    method: "POST",
    headers: {"Content-Type": "application/json", Authorization: `Bearer ${key}`},
    body: JSON.stringify({query: deepseekQuery(query, recent), count: 8, need_content: false}),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`DeepSeek Search returned HTTP ${response.status}`);
  const data: unknown = await response.json();
  const results = (data as {results?:unknown}|null)?.results;
  if (!Array.isArray(results)) throw new Error("DeepSeek Search returned an invalid results response");
  return results.slice(0, 8).flatMap((result: unknown) => {
    if (!result || typeof result !== "object" || Array.isArray(result)) return [];
    const item = result as Record<string, unknown>;
    const url = publicUrl(item.url), title = cleanText(item.title, 180);
    const content = cleanText(item.summary, 800) || cleanText(item.snippet, 800);
    if (!url || !title || !content) return [];
    return [{title, url, content, publishedAt: isoDate(item.date)}];
  });
}
