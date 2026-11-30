import { describe,it,expect,vi } from "vitest";
import { intelligence } from "../services/api";
describe("Market intelligence API",()=>{
 it("uses authenticated requests to every new endpoint",async()=>{
  const f=vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>({})});
  vi.stubGlobal("fetch",f);localStorage.setItem("token","user-token");
  await intelligence.overview();await intelligence.opportunities({category:"buy",search:"Elsa",page:1});await intelligence.search("Elsa");
  await intelligence.card("card/1","foil");await intelligence.research("card/1","foil");await intelligence.briefing();
  await intelligence.advisor({budget:50,objective:"wishlist",targets:{quantity:1,foilQuantity:0,holofoilQuantity:0}});
  await intelligence.bulkStatus();await intelligence.bulkStart();await intelligence.bulkControl("pause","generation-1");await intelligence.checkAiConnection();
  for(const call of f.mock.calls)expect(call[1].headers.Authorization).toBe("Bearer user-token");
  expect(f.mock.calls[3][0]).toBe("/api/intelligence/cards/card%2F1?variant=foil");
  expect(f.mock.calls[6][1].method).toBe("POST");
  expect(f.mock.calls[7][0]).toBe("/api/intelligence/bulk");
  expect(f.mock.calls[8][0]).toBe("/api/intelligence/bulk/start");
  expect(f.mock.calls[9][0]).toBe("/api/intelligence/bulk/pause");
  expect(JSON.parse(f.mock.calls[9][1].body)).toEqual({generation:"generation-1"});
  expect(f.mock.calls[10][0]).toBe("/api/intelligence/bulk/check");
  vi.unstubAllGlobals();
 });
});
