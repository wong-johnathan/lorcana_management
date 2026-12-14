/** Only app-authored diagnostic messages are exposed or stored; never echo a
 * provider error body, request headers, prompt, credential or arbitrary error. */
export type ResearchFailure = {message: string; stop: boolean};
export class ResearchProviderError extends Error {
  constructor(readonly failure: ResearchFailure) { super(failure.message); }
}
export function researchFailure(error: unknown): ResearchFailure {
  return error instanceof ResearchProviderError ? error.failure : {message: "Unexpected research failure. Check the server container logs.", stop: false};
}
export function httpFailure(stage: string, status: number): ResearchProviderError {
  const reason: Record<number, string> = {
    400: "The provider rejected the request format. Verify the image is up to date and the configured model is supported.",
    401: "API key rejected. Check the selected provider credential.",
    402: stage.startsWith("DeepSeek")?"Insufficient DeepSeek account balance. Top up the API account before retrying.":"Insufficient provider account balance. Check billing before retrying.",
    403: "The API account or request does not have access to this service.",
    404: "The provider endpoint or model is unavailable. Verify the configured model and deployed image.",
    408: "Provider request timed out. Retry after a short wait.",
    422: "The provider rejected the request parameters. Check the configured model and deployed image.",
    429: "Provider rate limit reached. Wait before resuming.",
  };
  const message = reason[status] ?? (status >= 500 ? "The provider is temporarily unavailable. Retry later." : "The provider rejected the request. Check the server logs and account.");
  // These failures won't be fixed by burning through additional printings.
  return new ResearchProviderError({message: `${stage} returned HTTP ${status} — ${message}`, stop: [400,401,402,403,404,422,429].includes(status)});
}
export function invalidResponse(stage: string, detail: string): ResearchProviderError {
  return new ResearchProviderError({message: `${stage} returned ${detail}. Retry after a short wait.`, stop: false});
}
const isTimeout = (error: unknown) => error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
const timeoutFailure = (stage:string) => new ResearchProviderError({message:`${stage} timed out. Retry after checking the provider connection.`,stop:false});
export async function providerJson(stage: string, url: string, options: RequestInit): Promise<unknown> {
  let response: Response;
  try { response = await fetch(url, {...options,redirect:"error",cache:"no-store"}); }
  catch (error) {
    if(isTimeout(error))throw timeoutFailure(stage);
    throw new ResearchProviderError({message: `${stage} could not connect (network or DNS error). Retry after checking the provider connection.`, stop: false});
  }
  if (!response.ok) throw httpFailure(stage, response.status);
  try { return await response.json(); }
  catch(error) { if(isTimeout(error))throw timeoutFailure(stage);throw invalidResponse(stage, "invalid JSON"); }
}
/** Persisted payloads are authored by this server; old failed reports may
 * predate these diagnostics and have no failure information. */
export function storedResearchFailure(payload: unknown): ResearchFailure | undefined {
  const failure = (payload as {failure?:unknown}|null)?.failure as Partial<ResearchFailure>|undefined;
  return typeof failure?.message === "string" && typeof failure.stop === "boolean" ? {message: failure.message, stop: failure.stop} : undefined;
}
