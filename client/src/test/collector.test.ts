import { describe,it,expect,vi } from "vitest";
import { computeCollection, importInventory, parseQuantity, zero, market, emptyPlan } from "../utils/collector";
import { displayUsd, getDisplayQuote } from "../utils/currency";
import { fallbackCardImage } from "../utils/cardImages";
import { collector, inventory } from "../services/api";
import type { CollectorCard, CollectorData } from "../types/collector";
const card:CollectorCard={id:"a",name:"Mickey",subtitle:"Detective",cardNumber:"1/204",setName:"Set",setCode:"1",rarity:"Rare",foilTypes:["None","Silver"],imageUrl:"https://example.test/a.jpg",imageObjectKey:null,prices:[{variant:"Normal",marketPrice:3},{variant:"Cold Foil",marketPrice:5}]};
const holo:CollectorCard={...card,id:"b",cardNumber:"2/204",foilTypes:["Lava"],prices:[{variant:"Cold Foil",marketPrice:12}]};
const data:CollectorData={isOperator:false,cards:[card,holo],entries:[{cardId:"a",quantity:5,foilQuantity:2,holofoilQuantity:0},{cardId:"b",quantity:0,foilQuantity:0,holofoilQuantity:1}],plans:[{...emptyPlan("a","normal"),goal:6,averageCostUsd:1,desired:7}],ledger:[],policy:null,overrides:[{cardId:"a",keepNormalQuantity:2,keepFoilQuantity:null,keepHolofoilQuantity:null}]};
describe("collector calculations",()=>{
 it("calculates variant-specific targets, cost basis, value and surplus",()=>{
  const r=computeCollection(data,{quantity:1,foilQuantity:3,holofoilQuantity:2});
  expect(r.total).toMatchObject({cards:8,value:37,surplusValue:14,cost:5,costKnown:5,profit:10,unpriced:0});
  expect(r.sets[0]).toMatchObject({target:11,complete:8,missingCost:20});
  expect(r.unique).toBe(2);
  expect(market(holo,"holofoil")).toBe(12);
  expect(market(card,"holofoil")).toBeNull();
  const missing=computeCollection({...data,cards:[{...card,prices:[]},holo]},{quantity:1,foilQuantity:3,holofoilQuantity:2});
  expect(missing.total.unpriced).toBe(7);
  expect(missing.total.profitUnknown).toBe(5);
 });
 it("does not count unavailable variants in goals",()=>{
  const r=computeCollection({...data,entries:[{cardId:"b",quantity:1,foilQuantity:0,holofoilQuantity:0}],policy:{keepNormalQuantity:0,keepFoilQuantity:0,keepHolofoilQuantity:0}},zero());
  expect(r.rows.find(x=>x.card.id==="b"&&x.variant==="normal")?.target).toBe(0);
 });
 it("stages exact-ID spreadsheet paste and export CSV without altering unmentioned variants",()=>{
  expect(importInventory("Card ID\tNormal\tCold Foil\tHolofoil\na\t12\t3\t0",data)[0]).toEqual({cardId:"a",before:{quantity:5,foilQuantity:2,holofoilQuantity:0},after:{quantity:12,foilQuantity:3,holofoilQuantity:0}});
  expect(importInventory("Set Number,Card Number,Variant,Count\n1,1,normal,0\n1,1,cold foil,8",data)[0].after).toEqual({quantity:0,foilQuantity:8,holofoilQuantity:0});
  expect(importInventory("Card ID,Normal,Cold Foil,Holofoil\n\nb,0,0,3",data)[0].after.holofoilQuantity).toBe(3);
 });
 it("imports seven-column inventory exports with quoted and multiline metadata", () => {
   const csv = [
     '\uFEFF"Set Number",Card Number,Variant,Count,Name,Color,Rarity',
     '1,1,"normal","9","Mickey, the ""Detective""\r\nReturns","Amber, Ruby",Rare',
     '1,2,holofoil,3,Other card,Steel,Enchanted',
   ].join("\r\n");
   expect(importInventory(csv, data).map(edit => edit.after)).toEqual([
     { quantity: 9, foilQuantity: 2, holofoilQuantity: 0 },
     { quantity: 0, foilQuantity: 0, holofoilQuantity: 3 },
   ]);
   const tsv = "Set Number\tCard Number\tVariant\tCount\tName\tColor\tRarity\n1\t1\tfoil\t6\tMickey\tAmber\t";
   expect(importInventory(tsv, data)[0].after.foilQuantity).toBe(6);
 });
 it("rejects malformed export rows and still validates variants and duplicates", () => {
   const header = "Set Number,Card Number,Variant,Count,Name,Color,Rarity\n";
   const row = "1,1,normal,1,Mickey,Amber,Rare";
   expect(() => importInventory(header + '1,1,normal,1,"Mickey,Amber,Rare', data)).toThrow(/unclosed/);
   expect(() => importInventory(header + '1,1,normal,1,"Mickey"bad,Amber,Rare', data)).toThrow(/invalid quoted/);
   expect(() => importInventory(header + "1,1,normal,1", data)).toThrow(/columns/);
   expect(() => importInventory(header + row + "\n" + row, data)).toThrow(/duplicate/);
   expect(() => importInventory(header + row.replace("normal", "holofoil"), data)).toThrow(/unavailable/);
 });
 it("rejects invalid rows, duplicate IDs, ambiguous cards and unsupported variants",()=>{
   for(const text of ["bad header","Card ID,Normal,Cold Foil,Holofoil\na,1,0","Card ID,Normal,Cold Foil,Holofoil\nno,1,0,0","Card ID,Normal,Cold Foil,Holofoil\na,1,0,1","Card ID,Normal,Cold Foil,Holofoil\na,1,0,0\na,1,0,0","Set Number,Card Number,Variant,Count\n1,1,invalid,4"]) expect(()=>importInventory(text,data)).toThrow();
   expect(()=>importInventory("Set Number,Card Number,Variant,Count\n1,1,normal,4",{...data,cards:[card,{...card,id:"duplicate"}]})).toThrow(/ambiguous/);
   for(const val of ["","-1","2.5","2147483648","abc"]) expect(()=>parseQuantity(val)).toThrow();
 });
 it("falls back once to the original artwork then to a placeholder",()=>{
  const img=document.createElement("img");img.src="/api/card-images/a";
  fallbackCardImage({currentTarget:img},card);
  expect(img.getAttribute("src")).toBe(card.imageUrl);
  fallbackCardImage({currentTarget:img},card);expect(img.getAttribute("src")).toBe("/card-unavailable.svg");
  fallbackCardImage({currentTarget:img},card);expect(img.getAttribute("src")).toBe("/card-unavailable.svg");
 });
 it("uses valid explicit conversion rates only",()=>{
  expect(displayUsd(12)).toBe("$12.00");
  expect(displayUsd(-12)).toBe("-$12.00");
  expect(displayUsd(1234,true)).toBe("$1,234.00");
  localStorage.setItem("collectorRateQuote",JSON.stringify({currency:"SGD",usdRate:1.3,date:new Date().toISOString()}));
  expect(displayUsd(10)).toMatch(/SGD.*13.00/);
  localStorage.setItem("collectorRateQuote",JSON.stringify({currency:"SGD",usdRate:1.3,date:"2000-01-01"}));expect(getDisplayQuote()).toBeNull();
  localStorage.setItem("collectorRateQuote","bad");expect(getDisplayQuote()).toBeNull();
 });
 it("calls collector endpoints and sends server-owned preview input",async()=>{
  const fetchMock=vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>({})});
  vi.stubGlobal("fetch",fetchMock);
  await collector.data();await collector.history();await collector.rates();await collector.health();
  await collector.savePlan(emptyPlan("a","normal"));
  await collector.addLedger({cardId:"a",variant:"normal",kind:"BUY",quantity:1,unitUsd:2,unitCostUsd:null,occurredAt:"2026-01-01",note:""});
  await collector.deleteLedger("x");
  const edits=importInventory("Card ID,Normal,Cold Foil,Holofoil\na,1,0,0",data);
  await inventory.createPreview("EDIT",edits);
  expect(fetchMock).toHaveBeenLastCalledWith("/api/inventory/previews",expect.objectContaining({body:JSON.stringify({action:"EDIT",edits})}));
  vi.unstubAllGlobals();
 });
});
