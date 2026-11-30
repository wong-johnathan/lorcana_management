import { afterEach,beforeEach,describe,it,expect,vi } from "vitest";
import request from "supertest";
import express from "express";
import { prismaMock as db,resetPrismaMock } from "./prismaMock";
const mocks=vi.hoisted(()=>({overview:vi.fn(),screen:vi.fn(),search:vi.fn(),card:vi.fn(),refreshCard:vi.fn(),refreshMarket:vi.fn(),advisor:vi.fn()}));
vi.mock("../src/services/intelligenceService.js",async(importOriginal)=>{const actual=await importOriginal<typeof import("../src/services/intelligenceService.js")>();return {...actual,intelligenceService:mocks};});
import { intelligenceRouter } from "../src/routes/intelligence.js";
import { IntelligenceError } from "../src/services/intelligenceService.js";
import { signToken } from "../src/middleware/auth.js";
const app=express().use(express.json()).use("/api/intelligence",intelligenceRouter);
const token=signToken({userId:"actual-user",username:"collector"});
const call=(method:"get"|"post",path:string)=>request(app)[method]("/api/intelligence"+path).set("Authorization","Bearer "+token);
beforeEach(()=>{resetPrismaMock();db.user.findUnique.mockResolvedValue({id:"actual-user",disabledAt:null});for(const m of Object.values(mocks))m.mockReset().mockResolvedValue({ok:true});vi.spyOn(console,"error").mockImplementation(()=>{});});
afterEach(()=>vi.unstubAllEnvs());
describe("authenticated-only market intelligence routes",()=>{
 it("blocks unauthenticated access to every read and generation endpoint before data work",async()=>{
  for(const path of ["/overview","/opportunities","/cards","/cards/card1?variant=normal"])await request(app).get("/api/intelligence"+path).expect(401);
  for(const path of ["/briefing/research","/cards/card1/research","/advisor"])await request(app).post("/api/intelligence"+path).send({}).expect(401);
  await request(app).get("/api/intelligence/overview").set("Authorization","Bearer bad").expect(401);
  expect(db.user.findUnique).not.toHaveBeenCalled();expect(mocks.overview).not.toHaveBeenCalled();expect(mocks.advisor).not.toHaveBeenCalled();
 });
 it("rejects deleted or disabled accounts and database permission-check failures",async()=>{
  db.user.findUnique.mockResolvedValueOnce(null);
  await call("get","/overview").expect(401,{error:"Invalid or expired token"});
  db.user.findUnique.mockResolvedValueOnce({id:"actual-user",disabledAt:new Date()});
  await call("get","/overview").expect(403,{error:"Account is disabled"});
  db.user.findUnique.mockRejectedValueOnce(new Error("database unavailable"));
  await call("get","/overview").expect(500);
  expect(mocks.overview).not.toHaveBeenCalled();
 });
 it("allows regular authenticated collectors and scopes the personal advisor to the token user",async()=>{
  await call("get","/overview").expect(200).expect("Cache-Control","private, no-store");
  await call("get","/opportunities?category=buy&search=Elsa&rarity=Promo&minPrice=5&maxPrice=500&page=2").expect(200);
  expect(mocks.screen).toHaveBeenCalledWith({category:"buy",search:"Elsa",rarity:"Promo",minPrice:5,maxPrice:500,page:2});
  await call("get","/opportunities").expect(200);
  await call("get","/cards?search=Elsa").expect(200);expect(mocks.search).toHaveBeenCalledWith("Elsa");
  await call("get","/cards/card1?variant=holofoil").expect(200);
  await call("post","/cards/card1/research").send({variant:"foil",userId:"other"}).expect(202);expect(mocks.refreshCard).toHaveBeenCalledWith("card1","foil","actual-user");
  await call("post","/briefing/research").send({}).expect(202);expect(mocks.refreshMarket).toHaveBeenCalledWith("actual-user");
  await call("post","/advisor").send({userId:"other",budget:123.45,objective:"wishlist",targets:{quantity:4,foilQuantity:1,holofoilQuantity:0}}).expect(200);
  expect(mocks.advisor).toHaveBeenCalledWith("actual-user",123.45,"wishlist",{quantity:4,foilQuantity:1,holofoilQuantity:0});
  await call("post","/advisor").send({}).expect(200);
 });
 it("validates query and budget inputs and surfaces domain errors without leaking details",async()=>{
  for(const q of ["category=invalid","minPrice=NaN","minPrice=10&maxPrice=2","page=0","page=1.5","search="+("x".repeat(161)),"minPrice=", "search=a&search=b"])await call("get","/opportunities?"+q).expect(400);
  await call("get","/cards/card1?variant=wrong").expect(400);
  await call("get","/cards/card1").expect(400);
  await call("post","/cards/card1/research").send({variant:2}).expect(400);
  for(const body of [{objective:"x"},{budget:-2},{budget:1e9},{budget:""},{targets:{quantity:-1}}])await call("post","/advisor").send(body).expect(400);
  mocks.refreshMarket.mockRejectedValueOnce(new IntelligenceError(429,"Busy"));await call("post","/briefing/research").send({}).expect(429,{error:"Busy"});
  mocks.overview.mockRejectedValueOnce(new Error("secret"));await call("get","/overview").expect(500,{error:"Unable to load market intelligence"});
 });
});
