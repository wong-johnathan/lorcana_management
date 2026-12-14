import type { Card, InventoryCountSet } from "./index";
import type { InventoryVariant } from "../utils/cardVariants";
export type IntelCard=Pick<Card,"id"|"name"|"subtitle"|"cardNumber"|"setName"|"setCode"|"rarity"|"foilTypes"|"imageUrl">;
export interface PriceWindow {days:number;from:string|null;to:string|null;change:number|null;compared:number;rising:number;falling:number;unchanged:number}
export interface Technical {
 price:number|null;sourceUpdatedAt:string|null;observations:number;changes:{days:number;from:string|null;change:number|null}[];
 low:number|null;high:number|null;average7:number|null;average30:number|null;median30:number|null;volatility:number|null;drawdown:number|null;relative7:number|null;
}
export interface Claim {text:string;sources:string[]}
export interface Evidence {id:string;title:string;url:string;domain:string;excerpt:string;category:string;retrievedAt:string;publishedAt:string|null;recentQuery?:boolean}
export interface ResearchPayload {
 summary:Claim;positives:Claim[];risks:Claim[];catalysts:Claim[];
 sentiment:{score:number|null;confidence:string;samples:{source:string;rating:number;reason:string}[]};
 pillars:{key:string;label:string;weight:number;score:number|null;reason:string;sources:string[]}[];
 fundamentalScore:number|null;fundamentalCoverage:number;evidence:Evidence[];sourceUpdatedAt:string|null;generatedAt:string;technicalAtResearch?:Technical;model?:string;searchProvider?:AiSettings["search"];effort?:string;searchDepth?:AiSettings["depth"];confidence:string;
}
export interface ReportView {status:"NONE"|"PENDING"|"COMPLETED"|"UNAVAILABLE"|"FAILED"|"NOT_CONFIGURED";updatedAt:string|null;payload:ResearchPayload|null;failure?:{message:string;stop:boolean}}
export interface Opportunity {
 card:IntelCard;variant:InventoryVariant;technical:Technical;fundamentalScore:number|null;fundamentalCoverage:number;sentimentScore:number|null;confidence:string;
 referencePrice:number|null;discount:number|null;signal:string;category:string;reason:string;researchedAt:string|null;competitiveScore:number|null;
}
export interface Overview {
 asOf:string|null;priced:number;catalogPrintings:number;regime:string;windows:PriceWindow[];index:{date:string;index:number;compared:number}[];
 strongestSets:{name:string;change:number;compared:number}[];strongestRarities:{name:string;change:number;compared:number}[];
 report:ReportView;previous:{key:string;report:ReportView}[];top:Opportunity[];aiConfigured:boolean;isOperator:boolean;
}
export interface OpportunityPage{asOf:string|null;items:Opportunity[];total:number;page:number;limit:number;rarities:string[]}
export interface CardResearch {
 card:IntelCard;variant:InventoryVariant;technical:Technical;points:{runId:number;date:string;price:number}[];
 asOf:string|null;report:ReportView;opportunity:Opportunity;archive?:{key:string;report:ReportView;opportunity:Opportunity|null;changeSince:number|null}[];aiConfigured:boolean;isOperator?:boolean;
}
export type Objective="collector"|"wishlist"|"momentum";
export interface AdvisorRequest {budget:number;objective:Objective;targets:InventoryCountSet;usePrivateReports?:boolean}
export interface AdvisorCard extends Opportunity {owned:number;desired:number;missing:number;target:number|null;atTarget:boolean;priority:string;surplus:number}
export interface AdvisorResult {
 asOf:string|null;budget:number;objective:Objective;shortlist:(AdvisorCard&{quantity:number;total:number;advisorReason:string})[];
 spent:number;remaining:number;pricedCopies:number;unpricedCopies:number;concentration:{name:string;value:number;share:number}[];
 wishlistAtTarget:AdvisorCard[];surplus:AdvisorCard[];risk:AdvisorCard[];
}

export type BulkAction = "pause" | "resume" | "cancel";
export interface BulkResearchJob {
 generation:string; status:"RUNNING"|"PAUSED"|"COMPLETED"|"CANCELLED";
 total:number; processed:number; completed:number; skipped:number; failed:number; unavailable:number;
 sourceUpdatedAt:string|null; startedAt:string|null; finishedAt:string|null; message:string|null;
 current:{cardId:string;variant:InventoryVariant;label:string}|null;
}
export interface AiConfiguration {hasApiKey:boolean;model:string|null;searchProvider:AiSettings["search"]|null;error:string|null;configured:boolean}
export interface AiSettings {provider:"openai"|"deepseek";model:string;effort:string;search:"cached"|"searxng"|"deepseek";depth:"standard"|"deep"}
export type AiOverrides=Omit<AiSettings,"provider">;
export interface AiSettingsMetadata {hasKey:boolean;storageAvailable:boolean;searxngConfigured:boolean;models:Record<AiSettings["provider"],Record<string,readonly string[]>>}
export interface PersonalAiSettings extends AiSettingsMetadata {settings:AiSettings}
export interface GlobalAiSettings extends AiSettingsMetadata {mode:"environment"|"stored"|"disabled";settings:AiSettings|null;configured:boolean;error:string|null}
export interface AiConnectionCheck {ok:boolean;message:string}
export interface BulkResearchStatus {configured:boolean;job:BulkResearchJob|null;configuration?:AiConfiguration}
