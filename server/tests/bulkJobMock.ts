import { prismaMock as db } from "./prismaMock";

/** In-memory singleton with the same compare-and-set predicates used by Prisma. */
export function mockBulkJobs() {
  let row: any = null;
  const defaults = {id:"collectibles",generation:"",status:"IDLE",runId:null,sourceUpdatedAt:null,items:[],cursor:0,completed:0,skipped:0,failed:0,unavailable:0,consecutiveFailures:0,message:null,leaseOwner:null,leaseUntil:null,startedAt:null,finishedAt:null,updatedAt:new Date()};
  const matches=(where:any):boolean=>Boolean(row)&&Object.entries(where).every(([key,value]:[string,any])=>{
    if(key==="OR")return value.some(matches);
    if(value?.in)return value.in.includes(row[key]);
    if(value?.lte)return row[key]!==null&&+row[key]<=+value.lte;
    return row[key]===value;
  });
  db.marketIntelligenceBulkJob.findUnique.mockImplementation(async()=>structuredClone(row));
  db.marketIntelligenceBulkJob.upsert.mockImplementation(async({create})=>{row??={...defaults,...create};return structuredClone(row);});
  db.marketIntelligenceBulkJob.updateMany.mockImplementation(async({where,data})=>{
    if(!matches(where))return {count:0};
    for(const [key,value] of Object.entries(data) as [string,any][])row[key]=value?.increment!==undefined?row[key]+value.increment:structuredClone(value);
    row.updatedAt=new Date();return {count:1};
  });
  return {get:()=>row,set:(patch:any)=>{row={...defaults,...row,...patch};}};
}
