import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createBulkResearch, type BulkOutcome, type BulkTask } from "../src/services/intelligenceBulk.js";
import { buildMarket, type IntelCard } from "../src/services/intelligenceMetrics.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock";
import { mockBulkJobs } from "./bulkJobMock";
const run={id:1,sourceUpdatedAt:new Date("2026-11-30T00:00:00Z")};
const cards:IntelCard[]=["Epic","Promo","Special","Enchanted","Iconic","Legendary"].map((rarity,i)=>({id:rarity,externalId:i+1,tcgPlayerId:null,name:rarity,subtitle:"",cardNumber:String(i),setName:"First",setCode:"1",setNumber:1,rarity,foilTypes:rarity==="Iconic"?["None","Silver","Lava"]:["Lava"],imageUrl:"",color:"Amber",cardType:"Character",inkCost:4,abilities:""}));
const data=buildMarket(cards,[run],[]);
function fixture(){
  const store=mockBulkJobs();
  const deps={configured:vi.fn(()=>true),latest:vi.fn(async()=>data),pinned:vi.fn(async()=>data),research:vi.fn(async(_m:typeof data,_t:BulkTask):Promise<BulkOutcome>=>"completed")};
  const create=()=>createBulkResearch(db as unknown as PrismaClient,deps);
  return {store,deps,create,bulk:create()};
}
const deferred=()=>{let resolve!:(value:BulkOutcome)=>void;const promise=new Promise<BulkOutcome>(r=>{resolve=r;});return {promise,resolve};};
beforeEach(()=>{resetPrismaMock();vi.spyOn(console,"error").mockImplementation(()=>{});});
describe("durable bulk collectible research",()=>{
  it("queues every eligible exact finish, prioritizes rarities, tracks all outcomes, and skips completed reports",async()=>{
    const {bulk,deps,store}=fixture();
    expect(await bulk.status()).toEqual({configured:true,job:null});
    deps.research.mockResolvedValueOnce("skipped").mockResolvedValueOnce("unavailable").mockResolvedValueOnce("failed");
    const started=await bulk.start();
    expect(started.job).toMatchObject({status:"RUNNING",total:7,processed:0,sourceUpdatedAt:run.sourceUpdatedAt.toISOString()});
    await bulk.kick();
    expect(deps.research.mock.calls.map(([,t])=>[t.cardId,t.variant])).toEqual([["Iconic","normal"],["Iconic","foil"],["Iconic","holofoil"],["Enchanted","holofoil"],["Special","holofoil"],["Promo","holofoil"],["Epic","holofoil"]]);
    expect(await bulk.status()).toMatchObject({job:{status:"COMPLETED",processed:7,completed:4,skipped:1,failed:1,unavailable:1,current:null,finishedAt:expect.any(String)}});
    expect(store.get().leaseOwner).toBeNull();
    await bulk.kick();expect(deps.research).toHaveBeenCalledTimes(7);
  });
  it("pauses and cancels without discarding the in-flight report; rejects duplicate starts and stale controls",async()=>{
    const {bulk,deps,store,create}=fixture();
    const first=deferred(),second=deferred();
    deps.research.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const job=(await bulk.start()).job!;
    await vi.waitFor(()=>expect(deps.research).toHaveBeenCalledTimes(1));
    await create().kick();expect(deps.research).toHaveBeenCalledTimes(1); // second process cannot take live lease
    await expect(bulk.start()).rejects.toMatchObject({status:409});
    await expect(bulk.control("old","pause")).rejects.toMatchObject({status:409});
    expect((await bulk.control(job.generation,"pause")).job?.status).toBe("PAUSED");
    first.resolve("completed");await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",processed:1,completed:1});
    await bulk.kick();expect(deps.research).toHaveBeenCalledTimes(1);
    expect((await bulk.control(job.generation,"resume")).job?.status).toBe("RUNNING");
    await vi.waitFor(()=>expect(deps.research).toHaveBeenCalledTimes(2));
    expect((await bulk.control(job.generation,"cancel")).job?.status).toBe("CANCELLED");
    await expect(bulk.start()).rejects.toMatchObject({status:409});
    second.resolve("completed");await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"CANCELLED",processed:2,completed:2});
    expect(store.get().leaseUntil).toBeNull();
    expect((await bulk.start()).job?.generation).not.toBe(job.generation);await bulk.kick();
    expect((await bulk.status()).job?.status).toBe("COMPLETED");
  });
  it("recovers a running persisted job after a restart and contending research without switching snapshots",async()=>{
    const {bulk,store,deps,create}=fixture();
    deps.research.mockResolvedValueOnce("waiting");
    const job=(await bulk.start()).job!;await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"RUNNING",processed:0,message:expect.stringMatching(/waiting/i)});
    store.set({leaseOwner:"previous-process",leaseUntil:new Date(Date.now()-1000)});
    deps.latest.mockResolvedValue(buildMarket(cards,[{id:2,sourceUpdatedAt:new Date(+run.sourceUpdatedAt+86400000)}],[]));
    const restarted=create();await restarted.kick();
    expect(deps.pinned).toHaveBeenLastCalledWith(run);
    expect((await restarted.status()).job).toMatchObject({generation:job.generation,status:"COMPLETED",processed:7,sourceUpdatedAt:run.sourceUpdatedAt.toISOString()});
  });
  it("pauses on repeated failures or provider disablement and resumes after correction",async()=>{
    const {bulk,deps}=fixture();
    deps.research.mockResolvedValue("failed");
    const job=(await bulk.start()).job!;await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",processed:5,failed:5,message:expect.stringMatching(/five consecutive/)});
    deps.configured.mockReturnValue(false);
    await expect(bulk.control(job.generation,"resume")).rejects.toMatchObject({status:409});
    deps.configured.mockReturnValue(true);deps.research.mockResolvedValueOnce("disabled");
    await bulk.control(job.generation,"resume");await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",processed:5,message:expect.stringMatching(/not configured/)});
    deps.research.mockResolvedValue("completed");await bulk.control(job.generation,"resume");await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"COMPLETED",processed:7,completed:2,failed:5});
  });
  it("pauses immediately for actionable account/provider errors and preserves a useful safe reason",async()=>{
    const {bulk,deps}=fixture();
    deps.research.mockResolvedValueOnce({status:"failed",failure:{message:"DeepSeek Search returned HTTP 402 — insufficient balance",stop:true}});
    const job=(await bulk.start()).job!;await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",processed:1,failed:1,message:expect.stringContaining("HTTP 402")});
    expect(deps.research).toHaveBeenCalledTimes(1);
    await bulk.control(job.generation,"resume");await bulk.kick();expect((await bulk.status()).job).toMatchObject({status:"COMPLETED",processed:7,completed:6,failed:1});
  });
  it("handles missing snapshots, empty catalog, failed persistence or interrupted worker safely",async()=>{
    const {bulk,deps,store}=fixture();
    deps.configured.mockReturnValue(false);await expect(bulk.start()).rejects.toMatchObject({status:409});
    deps.configured.mockReturnValue(true);
    deps.latest.mockResolvedValueOnce(buildMarket(cards,[],[]));await expect(bulk.start()).rejects.toThrow(/snapshot/);
    deps.latest.mockResolvedValueOnce(buildMarket([], [run],[]));await expect(bulk.start()).rejects.toThrow(/eligible/);
    deps.pinned.mockResolvedValueOnce(buildMarket(cards,[],[]));const job=(await bulk.start()).job!;await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",message:expect.stringMatching(/Original price snapshot/)});
    deps.pinned.mockRejectedValueOnce(new Error("db down"));await bulk.control(job.generation,"resume");await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",message:expect.stringMatching(/interrupted/)});
    store.set({status:"RUNNING",runId:null});await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",message:expect.stringMatching(/snapshot is unavailable/)});
    store.set({status:"RUNNING",runId:1});deps.configured.mockReturnValue(false);await bulk.kick();
    expect((await bulk.status()).job).toMatchObject({status:"PAUSED",message:expect.stringMatching(/not configured/)});
    await bulk.control(job.generation,"cancel");expect((await bulk.status()).job?.status).toBe("CANCELLED");
  });
});
