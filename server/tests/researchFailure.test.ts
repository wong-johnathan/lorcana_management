import {afterEach,describe,expect,it,vi} from "vitest";
import {httpFailure,providerJson,researchFailure,storedResearchFailure} from "../src/services/researchFailure.js";
import {checkAiConnection,effectiveAiConfiguration} from "../src/services/deepseek.js";
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
function configured(){vi.stubEnv("DEEPSEEK_API_KEY","mock-secret-key");vi.stubEnv("DEEPSEEK_MODEL","");vi.stubEnv("AI_SEARCH_PROVIDER","");}
describe("provider diagnostics",()=>{
 it("reports safe stage-specific status explanations and separates permanent failures",()=>{
  for(const [status,phrase] of [[400,"format"],[401,"API key rejected"],[402,"Insufficient"],[403,"access"],[404,"endpoint"],[408,"timed out"],[422,"parameters"],[429,"rate limit"],[503,"temporarily unavailable"],[418,"rejected the request"]] as const){
   const failure=researchFailure(httpFailure("DeepSeek Search",status));expect(failure.message).toContain(`HTTP ${status}`);expect(failure.message).toContain(phrase);expect(failure.stop).toBe([400,401,402,403,404,422,429].includes(status));
  }
  expect(researchFailure(new Error("SECRET")).message).not.toContain("SECRET");expect(storedResearchFailure(null)).toBeUndefined();expect(storedResearchFailure({summary:"old"})).toBeUndefined();expect(storedResearchFailure({failure:{message:"safe",stop:true}})).toEqual({message:"safe",stop:true});
 });
 it("reports network errors, timeouts, invalid JSON and HTTP errors without reading provider error bodies",async()=>{
  const raw=vi.fn().mockResolvedValue({error:"secret"});const f=vi.fn().mockResolvedValueOnce({ok:false,status:401,json:raw}).mockRejectedValueOnce(new DOMException("secret","TimeoutError")).mockRejectedValueOnce(new Error("secret")).mockResolvedValueOnce({ok:true,json:async()=>{throw new Error("secret");}}).mockResolvedValueOnce({ok:true,json:async()=>({ok:true})});vi.stubGlobal("fetch",f);
  await expect(providerJson("DeepSeek Search","https://example.test",{})).rejects.toThrow(/HTTP 401/);expect(raw).not.toHaveBeenCalled();
  await expect(providerJson("DeepSeek model","https://example.test",{})).rejects.toThrow(/timed out/);
  await expect(providerJson("DeepSeek model","https://example.test",{})).rejects.toThrow(/could not connect/);
  await expect(providerJson("DeepSeek model","https://example.test",{})).rejects.toThrow(/invalid JSON/);
  expect(await providerJson("DeepSeek model","https://example.test",{})).toEqual({ok:true});
  f.mockResolvedValueOnce({ok:true,json:async()=>{throw new DOMException("secret","AbortError");}});await expect(providerJson("DeepSeek model","https://example.test",{})).rejects.toThrow(/timed out/);
 });
 it("exposes effective defaults but never key values or invalid raw configuration",async()=>{
  configured();expect(effectiveAiConfiguration()).toEqual({model:"deepseek-v4-pro",searchProvider:"deepseek",hasApiKey:true,error:null,configured:true});
  vi.stubEnv("DEEPSEEK_MODEL","secret-invalid-value");vi.stubEnv("AI_SEARCH_PROVIDER","secret-provider-value");
  const bad=effectiveAiConfiguration();expect(bad).toMatchObject({model:null,searchProvider:null,configured:false,error:expect.stringContaining("DEEPSEEK_MODEL")});expect(JSON.stringify(bad)).not.toContain("secret");
  const f=vi.fn();vi.stubGlobal("fetch",f);expect((await checkAiConnection()).ok).toBe(false);expect(f).not.toHaveBeenCalled();
  vi.stubEnv("DEEPSEEK_MODEL","deepseek-flash");expect(effectiveAiConfiguration().error).toContain("AI_SEARCH_PROVIDER");vi.stubEnv("AI_SEARCH_PROVIDER","searxng");vi.stubEnv("DEEPSEEK_API_KEY","");expect(effectiveAiConfiguration()).toMatchObject({hasApiKey:false,configured:false,error:expect.stringContaining("not configured")});
 });
 it("checks credentials, balance and model availability using only read-only endpoints",async()=>{
  configured();const f=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({is_available:true,balance_infos:[{total_balance:"secret"}]})}).mockResolvedValueOnce({ok:true,json:async()=>({data:[{id:"deepseek-v4-pro"}]})});vi.stubGlobal("fetch",f);
  const check=await checkAiConnection();expect(check.ok).toBe(true);expect(check.message).toContain("configured model listed");expect(check.message).not.toContain("secret");expect(f.mock.calls.map(c=>c[0])).toEqual(["https://api.deepseek.com/user/balance","https://api.deepseek.com/models"]);expect(f.mock.calls.every(c=>!c[1].method&&c[1].headers.Authorization==="Bearer mock-secret-key")).toBe(true);
  f.mockResolvedValueOnce({ok:false,status:401});expect(await checkAiConnection()).toMatchObject({ok:false,message:expect.stringContaining("API key rejected")});
  f.mockResolvedValueOnce({ok:true,json:async()=>({is_available:false})});expect(await checkAiConnection()).toMatchObject({ok:false,message:expect.stringContaining("Insufficient")});
  f.mockResolvedValueOnce({ok:true,json:async()=>({})});expect(await checkAiConnection()).toMatchObject({ok:false,message:expect.stringContaining("invalid balance")});
  f.mockResolvedValueOnce({ok:true,json:async()=>({is_available:true})}).mockResolvedValueOnce({ok:true,json:async()=>({})});expect(await checkAiConnection()).toMatchObject({ok:false,message:expect.stringContaining("invalid model list")});
  f.mockResolvedValueOnce({ok:true,json:async()=>({is_available:true})}).mockResolvedValueOnce({ok:true,json:async()=>({data:[{id:"deepseek-flash"}]})});expect(await checkAiConnection()).toMatchObject({ok:false,message:expect.stringContaining("not listed")});
 });
});
