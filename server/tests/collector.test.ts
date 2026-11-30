import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectorRouter } from "../src/routes/collector.js";
import { signToken } from "../src/middleware/auth.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock";

const app = express().use(express.json()).use("/collector", collectorRouter);
const call = (method: "get"|"put"|"post"|"delete", path: string) => request(app)[method]("/collector"+path).set("Authorization", "Bearer "+signToken({userId:"owner",username:"owner"}));
const plan = { goal: 2, desired: 4, targetUsd: 3.5, priority: "High", averageCostUsd: 2 };
const ledger = { cardId: "card", variant: "normal", kind: "SELL", quantity: 2, unitUsd: 5, unitCostUsd: 2, occurredAt: "2025-01-01", note: "" };
beforeEach(()=> { resetPrismaMock(); vi.unstubAllGlobals(); vi.spyOn(console,"error").mockImplementation(()=>{}); });
describe("collector private workspace",()=>{
  it("loads only the caller's inventory, plans and ledger",async()=>{
    db.card.findMany.mockResolvedValue([]); db.inventoryEntry.findMany.mockResolvedValue([]); db.collectorPlan.findMany.mockResolvedValue([]); db.collectorLedger.findMany.mockResolvedValue([]); db.userInventoryPolicy.findUnique.mockResolvedValue(null); db.cardRetentionOverride.findMany.mockResolvedValue([]);
    await request(app).get("/collector").expect(401);
    await call("get","").expect(200,{cards:[],entries:[],plans:[],ledger:[],policy:null,overrides:[]});
    expect(db.collectorPlan.findMany).toHaveBeenCalledWith({where:{userId:"owner"}});
    db.card.findMany.mockRejectedValue(new Error("down"));
    await call("get","").expect(500);
  });
  it("validates and saves per-card plans scoped to caller", async()=>{
    db.card.findUnique.mockResolvedValue({foilTypes:["None","Silver"]});
    db.collectorPlan.upsert.mockResolvedValue(plan);
    await call("put","/plans/card/normal").send(plan).expect(200,plan);
    expect(db.collectorPlan.upsert).toHaveBeenCalledWith(expect.objectContaining({where:{userId_cardId_variant:{userId:"owner",cardId:"card",variant:"normal"}}}));
    await call("put","/plans/card/foil").send({...plan,goal:null,averageCostUsd:null,targetUsd:null}).expect(200);
    for(const payload of [{...plan,priority:"bad"},{...plan,desired:-1},{...plan,desired:undefined},{...plan,targetUsd:"2"},{...plan,goal:1.5},{...plan,averageCostUsd:-1}]) await call("put","/plans/card/normal").send(payload).expect(400);
    await call("put","/plans/card/bad").send(plan).expect(400);
    await call("put","/plans/card/holofoil").send(plan).expect(400);
    db.card.findUnique.mockResolvedValue(null);
    await call("put","/plans/card/normal").send(plan).expect(404);
  });
  it("records private sales and purchases without touching inventory",async()=>{
    db.card.findUnique.mockResolvedValue({foilTypes:["None"]});
    db.collectorLedger.create.mockResolvedValue({id:"1",...ledger});
    await call("post","/ledger").send(ledger).expect(201);
    await call("post","/ledger").send({...ledger,kind:"BUY",unitCostUsd:null}).expect(201);
    expect(db.collectorLedger.create).toHaveBeenLastCalledWith({data:expect.objectContaining({userId:"owner",kind:"BUY",unitCostUsd:null})});
    for(const payload of [{...ledger,quantity:0},{...ledger,kind:"bad"},{...ledger,note:3},{...ledger,occurredAt:"bad"},{...ledger,occurredAt:"2999-01-01"},{...ledger,unitUsd:-1}]) await call("post","/ledger").send(payload).expect(400);
    db.collectorLedger.deleteMany.mockResolvedValue({count:0});
    await call("delete","/ledger/other").expect(404);
    db.collectorLedger.deleteMany.mockResolvedValue({count:1});
    await call("delete","/ledger/1").expect(204);
    expect(db.collectorLedger.deleteMany).toHaveBeenLastCalledWith({where:{id:"1",userId:"owner"}});
    expect(db.inventoryEntry.update).not.toHaveBeenCalled();
  });
  it("reconstructs holdings from inventory activity and tracks current basket movement",async()=>{
    const now=Date.now();
    const date=(days:number)=>new Date(now-days*86400000);
    db.inventoryEntry.findMany.mockResolvedValue([{cardId:"card",quantity:2,foilQuantity:0,holofoilQuantity:1}]);
    db.inventoryOperation.findMany.mockResolvedValue([{createdAt:date(2.5),items:[{cardId:"card",beforeQuantity:1,beforeFoilQuantity:0,beforeHolofoilQuantity:0}]}]);
    db.inventoryOperation.findFirst.mockResolvedValue({createdAt:date(9)});
    db.card.findMany.mockResolvedValue([{id:"card",tcgPlayerId:7,foilTypes:["None","Lava"],name:"Elsa",subtitle:"Snow Queen"}]);
    db.tcgcsvPriceSnapshotRun.findMany.mockResolvedValue(Array.from({length:9},(_,i)=>({id:i,sourceUpdatedAt:date(i)})));
    db.tcgcsvPriceSnapshot.findMany.mockImplementation(async ({where})=>[{productId:7,variant:"Normal",marketPrice:10-where.runId}]);
    const {body}=await call("get","/history").expect(200);
    expect(body.points.at(-1)).toMatchObject({value:20,missing:1,constantValue:20,constantMissing:1});
    expect(body.points[0]).toMatchObject({value:2,constantValue:4});
    expect(body.movers[0]).toMatchObject({change:14,count:2});
    db.inventoryOperation.findFirst.mockResolvedValue(null);
    expect((await call("get","/history").expect(200)).body.points[0].value).toBeNull();
  });
  it("restricts catalog health to operators", async()=>{
    db.user.findUnique.mockResolvedValue({isOperator:false});
    await call("get","/data-health").expect(403);
    db.user.findUnique.mockResolvedValue({isOperator:true});
    db.card.count.mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValueOnce(3).mockResolvedValueOnce(67);
    await call("get","/data-health").expect(200,{missingImages:1,uncachedImages:2,missingPrices:3,supplementalPromos:67});
  });
  it("fetches exchange rates and retains last good rates on failure",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,json:async()=>({date:"2026-11-29",rates:{SGD:1.3,EUR:0.9,GBP:0.8}})}));
    expect((await call("get","/rates").expect(200)).body.rates.SGD).toBe(1.3);
    expect((await call("get","/rates").expect(200)).body.stale).toBe(false);
    vi.spyOn(Date,"now").mockReturnValue(Date.now()+7200000);
    vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("down")));
    expect((await call("get","/rates").expect(200)).body.stale).toBe(true);
  });
});
