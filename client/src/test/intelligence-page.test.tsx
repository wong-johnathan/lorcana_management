import { act,fireEvent,render,screen,waitFor,within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach,describe,it,expect,vi } from "vitest";
import IntelligencePage from "../pages/IntelligencePage";
import type { AdvisorResult, BulkResearchJob, BulkResearchStatus, CardResearch, IntelCard, Opportunity, Overview, ReportView, Technical } from "../types/intelligence";
import { intelligence } from "../services/api";
vi.mock("../context/AuthContext",()=>({useAuth:()=>({user:{id:"user",username:"collector"}})}));
vi.mock("../services/api",()=>({intelligence:{overview:vi.fn(),opportunities:vi.fn(),search:vi.fn(),card:vi.fn(),research:vi.fn(),briefing:vi.fn(),advisor:vi.fn(),bulkStatus:vi.fn(),checkAiConnection:vi.fn(),bulkStart:vi.fn(),bulkControl:vi.fn()}}));
const now="2026-11-30T00:00:00Z";
const card:IntelCard={id:"a",name:"Elsa",subtitle:"Spirit",cardNumber:"1/204",setName:"First",setCode:"1",rarity:"Enchanted",foilTypes:["None","Lava"],imageUrl:""};
const changes=[1,7,30,90].map(days=>({days,from:"2026-11-01T00:00:00Z",change:days===90?null:7}));
const technical:Technical={price:20,sourceUpdatedAt:now,observations:20,changes,low:15,high:25,average7:20,average30:21,median30:25,volatility:4,drawdown:-20,relative7:1};
const payload={summary:{text:"Cited collector interest",sources:["S1"]},positives:[{text:"Positive source",sources:["S1"]}],risks:[],catalysts:[],sentiment:{score:75,confidence:"Low",samples:[{source:"S1",rating:1,reason:"Positive"}]},pillars:[{key:"scarcity",label:"Scarcity",weight:25,score:80,reason:"Metadata proxy",sources:[]}],fundamentalScore:82,fundamentalCoverage:75,evidence:[{id:"S1",title:"Example source",url:"https://source.test/1",domain:"source.test",category:"Community",retrievedAt:now,publishedAt:null,excerpt:"Public excerpt"}],sourceUpdatedAt:now,generatedAt:now,confidence:"Medium",model:"deepseek-v4-pro" as const,searchProvider:"deepseek" as const};
const report:ReportView={status:"COMPLETED",updatedAt:now,payload};
const none:ReportView={status:"NONE",updatedAt:null,payload:null};
const opportunity:Opportunity={card,variant:"normal",technical,fundamentalScore:82,fundamentalCoverage:75,sentimentScore:75,confidence:"Medium",referencePrice:25,discount:20,signal:"Buy candidate",category:"buy",reason:"Evidence supports research",researchedAt:now,competitiveScore:70};
const overview:Overview={asOf:now,priced:10,catalogPrintings:12,regime:"Bullish",windows:[1,7,30,90].map(days=>({days,from:"2026-11-01T00:00:00Z",to:now,change:days===90?null:7,compared:10,rising:7,falling:2,unchanged:1})),index:[{date:"2026-11-01T00:00:00Z",index:100,compared:10},{date:now,index:107,compared:10}],strongestSets:[{name:"First",change:7,compared:10}],strongestRarities:[],report,previous:[{key:"archive",report}],top:[opportunity],aiConfigured:true,isOperator:false};
const detail:CardResearch={card,variant:"normal",technical,archive:[{key:"past",report,opportunity,changeSince:10}],points:[{runId:1,date:"2026-11-01T00:00:00Z",price:15},{runId:2,date:now,price:20}],asOf:now,report,opportunity,aiConfigured:true};
const advisor:AdvisorResult={asOf:now,budget:50,objective:"wishlist",shortlist:[{...opportunity,owned:1,desired:2,missing:0,target:25,atTarget:true,priority:"High",surplus:0,quantity:2,total:40,advisorReason:"At target"}],spent:40,remaining:10,pricedCopies:1,unpricedCopies:0,concentration:[{name:"First",value:20,share:100}],wishlistAtTarget:[],surplus:[],risk:[]};
function show(path="/intelligence"){return render(<MemoryRouter initialEntries={[path]}><IntelligencePage/></MemoryRouter>);}
beforeEach(()=>{
 vi.mocked(intelligence.overview).mockResolvedValue(overview);
 vi.mocked(intelligence.opportunities).mockResolvedValue({asOf:now,items:[opportunity],total:1,page:1,limit:40,rarities:["Iconic","Enchanted","Special","Promo","Epic"]});
 vi.mocked(intelligence.search).mockResolvedValue([card]);
 vi.mocked(intelligence.card).mockResolvedValue(detail);
 vi.mocked(intelligence.advisor).mockResolvedValue(advisor);
});
describe("Market intelligence workspace",()=>{
 it("renders actual metric summaries and navigates between all four tabs",async()=>{
  const user=userEvent.setup();show();
  await screen.findByRole("heading",{name:"AI daily briefing"});
  expect(screen.getByText("Bullish")).toBeInTheDocument();
  expect(screen.getByText("Analysis: DeepSeek V4 Pro · Search: DeepSeek Search")).toBeInTheDocument();
  expect(screen.getByRole("img",{name:"Normalized Lorcana market price index"})).toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"7D"}));
  expect(screen.getByText("Not enough comparable price observations for a chart.")).toBeInTheDocument();
  await user.click(screen.getByText(/Source evidence \(1\)/));
  expect(screen.getByRole("link",{name:/Example source/})).toHaveAttribute("href","https://source.test/1");
  await user.click(screen.getByRole("tab",{name:"Opportunities"}));
  await screen.findByText("Buy candidate");
  await user.click(screen.getByRole("checkbox",{name:"Buy candidates"}));
  await waitFor(()=>expect(intelligence.opportunities).toHaveBeenLastCalledWith(expect.objectContaining({category:"buy"})));
  await user.click(screen.getByRole("button",{name:"Research →"}));
  await screen.findByRole("heading",{name:"Elsa – Spirit"});
  expect(intelligence.card).toHaveBeenCalledWith("a","normal");
  expect(screen.getByText("Scarcity")).toBeInTheDocument();
  expect(screen.getByRole("heading",{name:"Previous card research"})).toBeInTheDocument();
  await user.click(screen.getByRole("tab",{name:"My collection advisor"}));
  expect(await screen.findByText("At target 1 owned; fundamental score 82/100.")).toBeInTheDocument();
  const budget=screen.getByLabelText("Budget (USD)");
  await user.clear(budget);await user.type(budget,"50");
  await user.selectOptions(screen.getByLabelText("Objective"),"wishlist");
  await user.click(screen.getByRole("button",{name:"Build shortlist"}));
  await waitFor(()=>expect(intelligence.advisor).toHaveBeenLastCalledWith(expect.objectContaining({budget:50,objective:"wishlist"})));
 });
 it("shows the fixed premium scope and only its rarity filters",async()=>{
  show();
  const scope=screen.getByLabelText("Research rarities");
  expect(Array.from(scope.children).map(el=>el.textContent)).toEqual(["Iconic","Enchanted","Special","Promo","Epic"]);
  await userEvent.click(screen.getByRole("tab",{name:"Opportunities"}));
  const rarity=screen.getByRole("group",{name:"Rarity"});
  expect(within(rarity).getAllByRole("checkbox").map(el=>el.closest("label")?.textContent)).toEqual(["Iconic","Enchanted","Special","Promo","Epic"]);
 });
 it("shows a touch-accessible guide and descriptive checkboxes",async()=>{
  const user=userEvent.setup();show("/intelligence?section=opportunities");
  await screen.findByText("Buy candidate");
  const buy=screen.getByRole("checkbox",{name:"Buy candidates"});
  await user.click(buy);
  expect(buy).toHaveAccessibleDescription(/fundamentals ≥70\/100.*evidence coverage ≥65%.*sentiment ≥60\/100/);
  const summary=screen.getByText(/About research categories/);await user.click(summary);
  const guide=within(summary.closest("details")!);
  expect(guide.getByText(/Competitive-demand factor assessed at ≥70/)).toBeVisible();
  expect(guide.getByText(/25% below the recorded price high/)).toBeVisible();
  expect(guide.getByText(/does not require the full buy-candidate criteria/)).toBeVisible();
  const momentum=screen.getByRole("checkbox",{name:"Momentum opportunities"});await user.click(momentum);
  expect(momentum).toHaveAccessibleDescription(/Price rose at least 5% over seven days/);
  expect(buy).toBeChecked();expect(momentum).toBeChecked();
  await waitFor(()=>expect(intelligence.opportunities).toHaveBeenLastCalledWith(expect.objectContaining({category:"buy,momentum",page:1})));
 });
 it("applies multiple rarities and categories immediately, clears them and resets pagination",async()=>{
  const user=userEvent.setup();
  vi.mocked(intelligence.opportunities).mockImplementation(async filters=>({asOf:now,items:[opportunity],total:100,page:Number(filters.page),limit:40,rarities:["Iconic","Enchanted","Special","Promo","Epic"]}));
  show("/intelligence?section=opportunities");await screen.findByText("Page 1 of 3");
  await user.click(screen.getByRole("button",{name:"Next"}));await screen.findByText("Page 2 of 3");
  await user.click(screen.getByRole("checkbox",{name:"Buy candidates"}));
  await user.click(screen.getByRole("checkbox",{name:"Momentum opportunities"}));
  await user.click(screen.getByRole("checkbox",{name:"Promo"}));
  await user.click(screen.getByRole("checkbox",{name:"Iconic"}));
  await waitFor(()=>expect(intelligence.opportunities).toHaveBeenLastCalledWith(expect.objectContaining({category:"buy,momentum",rarity:"Iconic,Promo",page:1})));
  expect(screen.queryByRole("button",{name:"Apply filters"})).not.toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"Clear filters"}));
  await waitFor(()=>expect(intelligence.opportunities).toHaveBeenLastCalledWith(expect.objectContaining({category:"all",rarity:"",page:1})));
 });
 it("debounces both text searches for exactly 300ms and does not require a submit",async()=>{
  vi.useFakeTimers();
  try{
   const view=show("/intelligence?section=opportunities");await act(async()=>{});
   vi.mocked(intelligence.opportunities).mockClear();
   const search=screen.getByRole("searchbox",{name:"Search card / set"});
   fireEvent.change(search,{target:{value:"El"}});await act(async()=>{await vi.advanceTimersByTimeAsync(299);});expect(intelligence.opportunities).not.toHaveBeenCalled();
   fireEvent.change(search,{target:{value:"Elsa"}});await act(async()=>{await vi.advanceTimersByTimeAsync(299);});expect(intelligence.opportunities).not.toHaveBeenCalled();
   await act(async()=>{await vi.advanceTimersByTimeAsync(1);});expect(intelligence.opportunities).toHaveBeenCalledTimes(1);expect(intelligence.opportunities).toHaveBeenLastCalledWith(expect.objectContaining({search:"Elsa",page:1}));
   view.unmount();show("/intelligence?section=research");await act(async()=>{});vi.mocked(intelligence.search).mockClear();
   fireEvent.change(screen.getByRole("searchbox",{name:"Search research cards"}),{target:{value:"Iconic"}});
   await act(async()=>{await vi.advanceTimersByTimeAsync(299);});expect(intelligence.search).not.toHaveBeenCalled();
   await act(async()=>{await vi.advanceTimersByTimeAsync(1);});expect(intelligence.search).toHaveBeenCalledWith("Iconic");
   expect(screen.queryByRole("button",{name:"Find card"})).not.toBeInTheDocument();
  }finally{vi.useRealTimers();}
 });
 it("validates and automatically applies price ranges without invalid requests",async()=>{
  const user=userEvent.setup();show("/intelligence?section=opportunities");await screen.findByText("Buy candidate");
  vi.mocked(intelligence.opportunities).mockClear();
  const min=screen.getByLabelText("Min price (USD)"),max=screen.getByLabelText("Max price (USD)");
  fireEvent.change(min,{target:{value:"50"}});fireEvent.change(max,{target:{value:"10"}});
  expect(screen.getByRole("alert")).toHaveTextContent("Minimum price cannot exceed maximum price");
  await act(async()=>{await new Promise(r=>setTimeout(r,330));});expect(intelligence.opportunities).not.toHaveBeenCalled();
  fireEvent.change(max,{target:{value:"80"}});await waitFor(()=>expect(intelligence.opportunities).toHaveBeenLastCalledWith(expect.objectContaining({minPrice:"50",maxPrice:"80",page:1})));
  await user.click(screen.getByRole("button",{name:"Clear filters"}));expect(min).toHaveValue(1);expect(max).toHaveValue(null);
 });
 it("opens mobile filters in a sheet, updates without Apply and preserves selections on close",async()=>{
  const descriptor=Object.getOwnPropertyDescriptor(window,"matchMedia");
  Object.defineProperty(window,"matchMedia",{configurable:true,value:vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}))});
  try{
   const user=userEvent.setup();show("/intelligence?section=opportunities");await screen.findByText("Buy candidate");
   expect(screen.queryByRole("group",{name:"Rarity"})).not.toBeInTheDocument();expect(screen.queryByRole("table")).not.toBeInTheDocument();
   const trigger=screen.getByRole("button",{name:"Filters"});await user.click(trigger);
   const sheet=screen.getByRole("dialog",{name:"Opportunity filters"});expect(document.body.style.overflow).toBe("hidden");
   await user.click(within(sheet).getByRole("checkbox",{name:"Iconic"}));await user.click(within(sheet).getByRole("checkbox",{name:"Promo"}));
   await waitFor(()=>expect(intelligence.opportunities).toHaveBeenLastCalledWith(expect.objectContaining({rarity:"Iconic,Promo",page:1})));
   await user.click(within(sheet).getByRole("button",{name:/Show (?:\d+ )?results?/}));
   expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(document.body.style.overflow).toBe("");expect(trigger).toHaveFocus();
   await user.click(screen.getByRole("button",{name:"Filters (2)"}));expect(screen.getByRole("checkbox",{name:"Iconic"})).toBeChecked();
  }finally{if(descriptor)Object.defineProperty(window,"matchMedia",descriptor);else Reflect.deleteProperty(window,"matchMedia");}
 });
 it("hides operator controls and does not load bulk status for regular members",async()=>{
  show();await screen.findByRole("heading",{name:"AI daily briefing"});
  expect(screen.queryByRole("region",{name:"Bulk collectible analysis"})).not.toBeInTheDocument();
  expect(intelligence.bulkStatus).not.toHaveBeenCalled();
 });
 it("starts, pauses, resumes and cancels bulk analysis with progress visible",async()=>{
  const user=userEvent.setup();
  vi.mocked(intelligence.overview).mockResolvedValue({...overview,isOperator:true});
  const job:BulkResearchJob={generation:"bulk-1",status:"RUNNING",total:12,processed:3,completed:1,skipped:1,failed:0,unavailable:1,sourceUpdatedAt:now,startedAt:now,finishedAt:null,message:null,current:{cardId:"a",variant:"holofoil",label:"Elsa · Spirit"}};
  let status:BulkResearchStatus={configured:true,job:null};
  vi.mocked(intelligence.bulkStatus).mockImplementation(async()=>status);
  vi.mocked(intelligence.bulkStart).mockImplementation(async()=>status={configured:true,job});
  vi.mocked(intelligence.bulkControl).mockImplementation(async(action)=>status={configured:true,job:{...job,status:action==="pause"?"PAUSED":action==="resume"?"RUNNING":"CANCELLED",current:null}});
  show();
  const start=await screen.findByRole("button",{name:/Analyse All Collectibles/});
  await waitFor(()=>expect(start).toBeEnabled());await user.click(start);
  await screen.findByText("3 / 12 printings processed");
  expect(screen.getByRole("progressbar",{name:"Bulk research progress"})).toHaveAttribute("value","3");
  expect(screen.getByText("Current: Elsa · Spirit · Holofoil")).toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"Pause"}));
  await screen.findByRole("button",{name:"Resume"});
  expect(intelligence.bulkControl).toHaveBeenLastCalledWith("pause","bulk-1");
  await user.click(screen.getByRole("button",{name:"Resume"}));
  await screen.findByRole("button",{name:"Pause"});
  expect(intelligence.bulkControl).toHaveBeenLastCalledWith("resume","bulk-1");
  await user.click(screen.getByRole("button",{name:"Cancel"}));
  await screen.findByText("Cancelled");
  expect(intelligence.bulkControl).toHaveBeenLastCalledWith("cancel","bulk-1");
  expect(screen.getByRole("button",{name:/Analyse All Collectibles/})).toBeInTheDocument();
 });
 it("disables bulk analysis when the AI provider is unconfigured",async()=>{
  vi.mocked(intelligence.overview).mockResolvedValue({...overview,isOperator:true});
  vi.mocked(intelligence.bulkStatus).mockResolvedValue({configured:false,job:null});
  show();await screen.findByText("Configure the AI provider to start or resume analysis.");
  expect(screen.getByRole("button",{name:/Analyse All Collectibles/})).toBeDisabled();
 });
 it("shows effective provider configuration and a read-only connection diagnostic",async()=>{
  const user=userEvent.setup();vi.mocked(intelligence.overview).mockResolvedValue({...overview,isOperator:true});
  vi.mocked(intelligence.bulkStatus).mockResolvedValue({configured:true,job:null,configuration:{configured:true,hasApiKey:true,model:"deepseek-v4-pro",searchProvider:"deepseek",error:null}});
  vi.mocked(intelligence.checkAiConnection).mockResolvedValue({ok:false,message:"DeepSeek account returned HTTP 402 — Insufficient DeepSeek account balance."});
  show();expect(await screen.findByText(/Model: deepseek-v4-pro · Search: deepseek · API key: Set/)).toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"Check AI connection"}));expect(await screen.findByText(/HTTP 402/)).toBeVisible();
  expect(intelligence.checkAiConnection).toHaveBeenCalledTimes(1);
 });
 it("reports bulk action errors and leaves the operator able to retry",async()=>{
  const user=userEvent.setup();
  vi.mocked(intelligence.overview).mockResolvedValue({...overview,isOperator:true});
  vi.mocked(intelligence.bulkStatus).mockResolvedValue({configured:true,job:null});
  vi.mocked(intelligence.bulkStart).mockRejectedValueOnce(new Error("Another bulk analysis is active"));
  show();const start=await screen.findByRole("button",{name:/Analyse All Collectibles/});
  await waitFor(()=>expect(start).toBeEnabled());await user.click(start);
  expect(await screen.findByRole("alert")).toHaveTextContent("Another bulk analysis is active");
  await waitFor(()=>expect(start).toBeEnabled());
 });
 it("supports a direct printing research link and asynchronous report generation",async()=>{
  const user=userEvent.setup();
  vi.mocked(intelligence.card).mockResolvedValueOnce({...detail,report:none});
  vi.mocked(intelligence.research).mockResolvedValue({...none,status:"PENDING"});
  show("/intelligence?section=research&card=a&variant=normal");
  await user.click(await screen.findByRole("button",{name:"Generate AI research"}));
  expect(intelligence.research).toHaveBeenCalledWith("a","normal");
  expect((await screen.findAllByText("Cited collector interest"))[0]).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Finish"),"holofoil");
  await waitFor(()=>expect(intelligence.card).toHaveBeenLastCalledWith("a","holofoil"));
 });
 it("shows missing price/AI data without fabricated recommendations and supports retry",async()=>{
  vi.mocked(intelligence.overview).mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({...overview,asOf:null,regime:"Insufficient history",priced:0,report:{...none,status:"NOT_CONFIGURED"},index:[],top:[],aiConfigured:false});
  const user=userEvent.setup();show();
  await user.click(await screen.findByRole("button",{name:"Retry"}));
  expect(await screen.findByText(/AI provider is not configured/)).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Generate AI research"})).not.toBeInTheDocument();
  expect(screen.getByText(/No priced printings match/)).toBeInTheDocument();
 });
});
