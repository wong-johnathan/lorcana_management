import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { environmentRun, personalSearxngUrl, type AiRun, type AiSettings } from "./intelligenceAI.js";
import { effectiveAiConfiguration } from "./deepseek.js";
import { IntelligenceError } from "./intelligenceErrors.js";

const globalId="global";
export const models={
  deepseek:{"deepseek-v4-pro":["off","low","high","max"],"deepseek-flash":["off","low","high","max"]},
  openai:{"gpt-4.1-mini":["none"],"gpt-5.4-mini":["none","low","medium","high","xhigh"]},
} as const;
const personalDefault:AiSettings={provider:"deepseek",model:"deepseek-flash",effort:"off",search:"cached",depth:"standard"};
function object(input:unknown):Record<string,unknown>{
  if(!input||typeof input!=="object"||Array.isArray(input))throw new IntelligenceError(400,"Invalid AI settings");
  return input as Record<string,unknown>;
}
export function validateSettings(input:unknown):AiSettings{
  const {provider,model,effort,search,depth}=object(input);
  if(provider!=="openai"&&provider!=="deepseek")throw new IntelligenceError(400,"Choose a supported AI provider");
  const capability=models[provider] as Record<string,readonly string[]>;
  if(typeof model!=="string"||!Object.hasOwn(capability,model)||typeof effort!=="string"||!capability[model].includes(effort))throw new IntelligenceError(400,"Choose a supported model and reasoning effort");
  if(search!=="cached"&&search!=="searxng"&&!(search==="deepseek"&&provider==="deepseek"))throw new IntelligenceError(400,"Choose a compatible evidence search method");
  if(depth!=="standard"&&depth!=="deep")throw new IntelligenceError(400,"Choose Standard or Deep search");
  return {provider,model,effort,search,depth};
}
function encryptionKey(){
  const value=process.env.AI_ENCRYPTION_SECRET?.trim();
  if(!value||!/^([A-Za-z0-9+/]{43})=$/.test(value))return null;
  const key=Buffer.from(value,"base64");
  return key.toString("base64")===value?key:null;
}
const unavailable=()=>new IntelligenceError(503,"Stored AI credentials are unavailable. Ask an operator to check the deployment encryption configuration.");
function encrypt(key:unknown,scope:string){
  if(typeof key!=="string"||!/^\S{8,512}$/.test(key)||!/^[\x21-\x7e]+$/.test(key))throw new IntelligenceError(400,"Enter a valid provider key");
  const secret=encryptionKey();if(!secret)throw unavailable();
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",secret,iv);
  cipher.setAAD(Buffer.from(scope));
  const encrypted=Buffer.concat([cipher.update(key,"utf8"),cipher.final()]);
  return ["v1",iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),encrypted.toString("base64url")].join(".");
}
function decrypt(value:string,scope:string){
  const secret=encryptionKey();if(!secret)throw unavailable();
  try{
    const [version,iv,tag,data,...extra]=value.split(".");
    if(version!=="v1"||!iv||!tag||!data||extra.length)throw new Error();
    const cipher=createDecipheriv("aes-256-gcm",secret,Buffer.from(iv,"base64url"),{authTagLength:16});
    cipher.setAAD(Buffer.from(scope));cipher.setAuthTag(Buffer.from(tag,"base64url"));
    return Buffer.concat([cipher.update(Buffer.from(data,"base64url")),cipher.final()]).toString("utf8");
  }catch{throw unavailable();}
}
const personalScope=(userId:string,provider:string)=>`personal:${userId}:${provider}`;
const globalScope=(provider:string)=>`global:${provider}`;
const metadata=()=>({models,searxngConfigured:!!personalSearxngUrl(),storageAvailable:!!encryptionKey()});

export function createAiSettings(db:PrismaClient){
  const globalRow=()=>db.globalAiSettings.findUnique({where:{id:globalId}});
  const personalRow=(userId:string)=>db.personalAiSettings.findUnique({where:{userId}});
  async function globalView(){
    const row=await globalRow();
    if(!row||row.mode==="environment"){
      const config=effectiveAiConfiguration();
      return {mode:"environment",hasKey:config.hasApiKey,settings:environmentRun()?.settings??null,configured:config.configured,error:config.error,...metadata()};
    }
    if(row.mode==="disabled")return {mode:"disabled",hasKey:false,settings:null,configured:false,error:"Shared AI is disabled.",...metadata()};
    const settings=validateSettings(row.settings);
    let configured=false;
    try{if(row.ciphertext)configured=!!decrypt(row.ciphertext,globalScope(settings.provider));}catch{/* Readback never exposes ciphertext or decryption errors. */}
    return {mode:"stored",hasKey:!!row.ciphertext,settings,configured,error:configured?null:"Stored shared AI credentials are unavailable.",...metadata()};
  }
  async function personalView(userId:string){
    const row=await personalRow(userId);
    return {settings:row?validateSettings(row.settings):personalDefault,hasKey:!!row?.ciphertext,...metadata()};
  }
  return {
    globalView,personalView,
    async globalRun():Promise<AiRun|null>{
      const row=await globalRow();
      if(!row||row.mode==="environment")return environmentRun();
      if(row.mode!=="stored"||!row.ciphertext)return null;
      const settings=validateSettings(row.settings);
      try{return {settings,key:decrypt(row.ciphertext,globalScope(settings.provider))};}catch{return null;}
    },
    async personalRun(userId:string,overrides:unknown):Promise<AiRun>{
      const row=await personalRow(userId);
      if(!row?.ciphertext)throw new IntelligenceError(409,"Save your personal AI key first.");
      const defaults=validateSettings(row.settings),override=overrides===undefined?{}:object(overrides);
      if(Object.keys(override).some(k=>!["model","effort","search","depth"].includes(k)))throw new IntelligenceError(400,"A run can override model, reasoning, and search, not the saved provider or key.");
      const settings=validateSettings({...defaults,...override});
      if(settings.search==="searxng"&&!personalSearxngUrl())throw new IntelligenceError(409,"Personal SearXNG is not configured. Choose cached evidence or compatible personal search.");
      return {settings,key:decrypt(row.ciphertext,personalScope(userId,settings.provider)),private:true};
    },
    async saveGlobal(actorId:string,input:unknown){
      const {mode,settings:raw,key}=object(input);
      if(mode!=="environment"&&mode!=="disabled"&&mode!=="stored")throw new IntelligenceError(400,"Choose how shared AI gets its credentials");
      if(mode!=="stored"&&(raw!==undefined||key!==undefined))throw new IntelligenceError(400,"Only stored mode accepts a key or settings");
      await db.$transaction(async tx=>{
        const previous=await tx.globalAiSettings.findUnique({where:{id:globalId}});
        const settings=mode==="stored"?validateSettings(raw):null;
        const ciphertext=settings?(key===undefined&&previous?.ciphertext&&object(previous.settings).provider===settings.provider
          ? (decrypt(previous.ciphertext,globalScope(settings.provider)),previous.ciphertext)
          : encrypt(key,globalScope(settings.provider))):null;
        const data={mode,settings:settings??Prisma.DbNull,ciphertext};
        await tx.globalAiSettings.upsert({where:{id:globalId},create:{id:globalId,...data},update:data});
        await tx.aiSettingsAudit.create({data:{actorId,action:mode==="stored"?(key===undefined?"UPDATE":"ROTATE"):mode==="disabled"?"DISABLE":"ENVIRONMENT",mode,settings:settings??Prisma.DbNull}});
      },{isolationLevel:"Serializable"});
      return globalView();
    },
    async savePersonal(userId:string,input:unknown){
      const {settings:raw,key}=object(input);
      await db.$transaction(async tx=>{
        const row=await tx.personalAiSettings.findUnique({where:{userId}});
        const settings=raw===undefined?(row?validateSettings(row.settings):personalDefault):validateSettings(raw);
        if(key===undefined&&row?.ciphertext&&validateSettings(row.settings).provider!==settings.provider)throw new IntelligenceError(400,"Enter a new key when switching provider, or delete the old key.");
        const ciphertext=key===null?null:key===undefined?(row?.ciphertext??null):encrypt(key,personalScope(userId,settings.provider));
        const data={settings,ciphertext};
        await tx.personalAiSettings.upsert({where:{userId},create:{userId,...data},update:data});
      },{isolationLevel:"Serializable"});
      return personalView(userId);
    },
  };
}