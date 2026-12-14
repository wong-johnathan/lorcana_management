import type { AiSettings, AiSettingsMetadata } from "../types/intelligence";

export const aiDefault:AiSettings={provider:"deepseek",model:"deepseek-flash",effort:"off",search:"cached",depth:"standard"};
export const modelLabel=(model:string)=>model==="deepseek-v4-pro"?"DeepSeek V4 Pro":model==="deepseek-flash"?"DeepSeek Flash":model;
export const searchLabel:Record<AiSettings["search"],string>={cached:"Cached public evidence",searxng:"SearXNG",deepseek:"DeepSeek Search"};
const field="block w-full rounded-md border border-gray-700 bg-gray-950 p-2 text-gray-100";
export function AiSettingsFields({settings,metadata,onChange,chooseProvider=false,personal=true}:{settings:AiSettings;metadata:AiSettingsMetadata;onChange:(settings:AiSettings)=>void;chooseProvider?:boolean;personal?:boolean}){
  const models=metadata.models[settings.provider];
  return <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
    {chooseProvider&&<label>Provider<select className={field} value={settings.provider} onChange={e=>{
      const provider=e.target.value as AiSettings["provider"],model=Object.keys(metadata.models[provider])[0];
      onChange({...settings,provider,model,effort:metadata.models[provider][model][0],search:settings.search==="deepseek"&&provider==="openai"?"cached":settings.search});
    }}><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option></select></label>}
    <label>Model<select className={field} value={settings.model} onChange={e=>{const model=e.target.value;onChange({...settings,model,effort:models[model].includes(settings.effort)?settings.effort:models[model][0]});}}>{Object.keys(models).map(model=><option key={model} value={model}>{modelLabel(model)}</option>)}</select></label>
    <label>Reasoning effort<select className={field} value={settings.effort} onChange={e=>onChange({...settings,effort:e.target.value})}>{models[settings.model]?.map(effort=><option value={effort} key={effort}>{effort}</option>)}</select></label>
    <label>Evidence search<select className={field} value={settings.search} onChange={e=>onChange({...settings,search:e.target.value as AiSettings["search"]})}>
      <option value="cached">Cached public evidence (no new search)</option>
      <option value="searxng" disabled={personal&&!metadata.searxngConfigured}>{personal&&!metadata.searxngConfigured?"SearXNG (not configured)":"SearXNG (no model key)"}</option>
      {settings.provider==="deepseek"&&<option value="deepseek">DeepSeek Search (uses {personal?"your":"the shared"} DeepSeek key)</option>}
    </select></label>
    <label>Search depth<select className={field} value={settings.depth} onChange={e=>onChange({...settings,depth:e.target.value as AiSettings["depth"]})}><option value="standard">Standard (up to 2 queries)</option><option value="deep">Deep (up to 4 queries)</option></select></label>
  </div>;
}