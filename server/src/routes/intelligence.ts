import { Router, json, type Request, type Response, type NextFunction } from "express";
import { PrismaClient } from "@prisma/client";
import { authenticateToken, authenticateOperator, getOperatorAccess, type AuthRequest } from "../middleware/auth.js";
import { intelligenceService, IntelligenceError, categories, objectives, type Category, type Objective } from "../services/intelligenceService.js";
import { checkAiConnection } from "../services/deepseek.js";
import { providerJson, invalidResponse, researchFailure } from "../services/researchFailure.js";
import { intelligenceVariants } from "../services/intelligenceMetrics.js";
import { parseCount, type InventoryVariant } from "../services/inventoryVariants.js";
import { createAiSettings } from "../services/aiSettings.js";

const db=new PrismaClient();
const settings=createAiSettings(db);
export const intelligenceRouter=Router();
intelligenceRouter.use((_req,res,next)=>{res.setHeader("Cache-Control","private, no-store");next();});
intelligenceRouter.use(authenticateToken);
intelligenceRouter.use(async (req:AuthRequest,res:Response,next:NextFunction)=>{
  try{
    const user=await db.user.findUnique({where:{id:req.user!.userId},select:{id:true,disabledAt:true}});
    if(!user){res.status(401).json({error:"Invalid or expired token"});return;}
    if(user.disabledAt){res.status(403).json({error:"Account is disabled"});return;}
    next();
  }catch{console.error("Intelligence account check failed");res.status(500).json({error:"Unable to verify account"});}
});
intelligenceRouter.use(json({limit:"8kb",inflate:false}));
intelligenceRouter.use((err:{status?:number},_req:Request,res:Response,_next:NextFunction)=>{
  res.status(err.status===413?413:err.status===415?415:400).json({error:"Invalid intelligence JSON request"});
});
function wrap(fn:(req:AuthRequest)=>Promise<unknown>,status=200){
  return async(req:AuthRequest,res:Response)=>{
    try{res.status(status).json(await fn(req));}
    catch(e){if(e instanceof IntelligenceError)res.status(e.status).json({error:e.message});else{console.error("Market intelligence operation failed");res.status(500).json({error:"Unable to load market intelligence"});}}
  };
}
function str(value:unknown,fallback="",max=160):string{
  if(value===undefined)return fallback;
  if(typeof value!=="string"||value.length>max)throw new IntelligenceError(400,"Invalid query value");
  return value.trim();
}
function number(value:unknown,fallback:number,min:number,max:number,integer=false){
  if(value===undefined)return fallback;
  if(typeof value!=="number"&&(typeof value!=="string"||value.trim()===""))throw new IntelligenceError(400,"Invalid numeric value");
  const parsed=Number(value);
  if(!Number.isFinite(parsed)||parsed<min||parsed>max||(integer&&!Number.isInteger(parsed)))throw new IntelligenceError(400,"Invalid numeric value");
  return parsed;
}
function variant(value:unknown):InventoryVariant{
  if(typeof value!=="string"||!intelligenceVariants.includes(value as InventoryVariant))throw new IntelligenceError(400,"Select a valid printing finish");
  return value as InventoryVariant;
}
intelligenceRouter.get("/overview",wrap(async req=>{
  const [overview,isOperator]=await Promise.all([intelligenceService.overview(),getOperatorAccess(req.user!.userId)]);
  return {...overview,isOperator,aiConfigured:isOperator&&(await settings.globalView()).configured};
}));
intelligenceRouter.get("/global-settings",authenticateOperator,wrap(()=>settings.globalView()));
intelligenceRouter.post("/global-settings",authenticateOperator,wrap(req=>settings.saveGlobal(req.user!.userId,req.body)));
intelligenceRouter.get("/personal-settings",wrap(req=>settings.personalView(req.user!.userId)));
intelligenceRouter.post("/personal-settings",wrap(req=>settings.savePersonal(req.user!.userId,req.body)));
intelligenceRouter.get("/bulk",authenticateOperator,wrap(async()=>{
  const [bulk,config]=await Promise.all([intelligenceService.bulk.status(),settings.globalView()]);
  return {...bulk,configuration:{hasApiKey:config.hasKey,model:config.settings?.model??null,searchProvider:config.settings?.search??null,error:config.error,configured:config.configured}};
}));
intelligenceRouter.get("/bulk/check",authenticateOperator,wrap(async()=>{
  const run=await settings.globalRun();
  if(!run)return {ok:false,message:"Shared AI credentials are not available."};
  if(run.settings.provider==="deepseek")return checkAiConnection({key:run.key,model:run.settings.model});
  try{
    const model=await providerJson("OpenAI model check",`https://api.openai.com/v1/models/${encodeURIComponent(run.settings.model)}`,{headers:{Authorization:`Bearer ${run.key}`},redirect:"error",signal:AbortSignal.timeout(15000)}) as {id?:unknown}|null;
    if(model?.id!==run.settings.model)throw invalidResponse("OpenAI model check","an invalid model response");
    return {ok:true,message:"API key accepted, configured model listed. This read-only check does not test paid generation."};
  }catch(e){return {ok:false,message:researchFailure(e).message};}
}));
intelligenceRouter.post("/bulk/start",authenticateOperator,wrap(()=>intelligenceService.bulk.start(),202));
intelligenceRouter.post("/bulk/:action",authenticateOperator,wrap(req=>{
  const action=req.params.action;
  if(action!=="pause"&&action!=="resume"&&action!=="cancel")throw new IntelligenceError(400,"Invalid bulk research action");
  const generation=str(req.body?.generation,"",100);
  if(!generation)throw new IntelligenceError(400,"Select the current bulk analysis");
  return intelligenceService.bulk.control(generation,action);
}));
intelligenceRouter.get("/opportunities",wrap(req=>{
  const selected=[...new Set(str(req.query.category,"all").split(",").map(value=>value.trim() as Category))];
  if(selected.some(value=>!categories.includes(value)))throw new IntelligenceError(400,"Invalid research category");
  const category:Category|Category[]=selected.includes("all")?"all":selected.length===1?selected[0]:selected;
  const minPrice=number(req.query.minPrice,1,0,1e9),maxPrice=number(req.query.maxPrice,1e9,0,1e9);
  if(minPrice>maxPrice)throw new IntelligenceError(400,"Minimum price exceeds maximum");
  return intelligenceService.screen({category,search:str(req.query.search),rarity:str(req.query.rarity),minPrice,maxPrice,page:number(req.query.page,1,1,10000,true)});
}));
intelligenceRouter.get("/cards",wrap(req=>intelligenceService.search(str(req.query.search))));
intelligenceRouter.get("/cards/:id",wrap(async req=>{
  const [card,isOperator]=await Promise.all([intelligenceService.card(String(req.params.id),variant(req.query.variant)),getOperatorAccess(req.user!.userId)]);
  return {...card,isOperator,aiConfigured:isOperator&&(await settings.globalView()).configured};
}));
intelligenceRouter.get("/cards/:id/personal",wrap(req=>intelligenceService.personalReport(req.user!.userId,str(req.params.id),variant(req.query.variant))));
intelligenceRouter.post("/cards/:id/personal",wrap(req=>intelligenceService.refreshPersonal(req.user!.userId,str(req.params.id),variant(req.body?.variant),req.body?.overrides),202));
intelligenceRouter.post("/cards/:id/research",authenticateOperator,wrap(req=>intelligenceService.refreshCard(String(req.params.id),variant(req.body?.variant),req.user!.userId),202));
intelligenceRouter.post("/briefing/research",authenticateOperator,wrap(req=>intelligenceService.refreshMarket(req.user!.userId),202));
intelligenceRouter.post("/advisor",wrap(req=>{
  const body=req.body??{};
  const budget=number(body.budget,500,0,1e6),objective=str(body.objective,"collector") as Objective;
  if(!objectives.includes(objective))throw new IntelligenceError(400,"Invalid collection objective");
  let targets;
  try{
    const t=body.targets??{};
    targets={quantity:parseCount(t.quantity,1),foilQuantity:parseCount(t.foilQuantity,1),holofoilQuantity:parseCount(t.holofoilQuantity,1)};
  }catch{throw new IntelligenceError(400,"Collection targets must be whole non-negative quantities");}
  if(body.usePrivateReports!==undefined&&typeof body.usePrivateReports!=="boolean")throw new IntelligenceError(400,"Choose whether to use private reports");
  const args=[req.user!.userId,Math.round(budget*100)/100,objective,targets] as const;
  return body.usePrivateReports===true?intelligenceService.advisor(...args,true):intelligenceService.advisor(...args);
}));
