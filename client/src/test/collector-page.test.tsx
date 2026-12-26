import { render,screen,waitFor,within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach,describe,it,expect,vi } from "vitest";
import CollectorPage from "../pages/CollectorPage";
import { collector, inventory } from "../services/api";
import type { CollectorCard, CollectorData } from "../types/collector";
import { emptyPlan,zero } from "../utils/collector";
vi.mock("../context/AuthContext",()=>({useAuth:()=>({user:{id:"owner",username:"owner"}})}));
vi.mock("../services/api",()=>({collector:{data:vi.fn(),history:vi.fn(),rates:vi.fn(),savePlan:vi.fn(),addLedger:vi.fn(),deleteLedger:vi.fn(),health:vi.fn()},inventory:{exportCsv:vi.fn(),createPreview:vi.fn(),commitPreview:vi.fn(),preview:vi.fn()}}));
const card:CollectorCard={id:"a",name:"Mickey",subtitle:"Detective",cardNumber:"1/204",setName:"Set",setCode:"1",rarity:"Rare",foilTypes:["None","Silver"],imageUrl:"",imageObjectKey:null,prices:[{variant:"Normal",marketPrice:3},{variant:"Cold Foil",marketPrice:5}]};
const data:CollectorData={isOperator:false,cards:[card],entries:[{cardId:"a",quantity:2,foilQuantity:0,holofoilQuantity:0}],plans:[],ledger:[],policy:null,overrides:[]};
function show(){return render(<MemoryRouter><CollectorPage/></MemoryRouter>);}
beforeEach(()=>{
 vi.mocked(collector.data).mockResolvedValue(data);
 vi.mocked(collector.history).mockResolvedValue({points:[],movers:[],comparison:null,changes:[]});
 vi.mocked(collector.rates).mockResolvedValue({date:new Date().toISOString().slice(0,10),rates:{USD:1,SGD:1.3},stale:false});
});
describe("collector workspace",()=>{
 it("hides catalog health from regular users",async()=>{
  show();
  await screen.findByRole("heading",{name:"Collector workspace"});
  expect(screen.queryByText("Catalog health (operator)")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Check catalog health"})).not.toBeInTheDocument();
  expect(collector.health).not.toHaveBeenCalled();
 });
 it("shows catalog health only when the server grants effective operator access",async()=>{
  const user=userEvent.setup();
  vi.mocked(collector.data).mockResolvedValue({...data,isOperator:true});
  vi.mocked(collector.health).mockResolvedValue({missingImages:1,uncachedImages:2,missingPrices:3,supplementalPromos:67});
  show();
  await user.click(await screen.findByText("Catalog health (operator)"));
  await user.click(screen.getByRole("button",{name:"Check catalog health"}));
  expect(await screen.findByText("Supplemental promos")).toBeInTheDocument();
  expect(screen.getByText("67")).toBeInTheDocument();
  expect(collector.health).toHaveBeenCalledTimes(1);
 });
 it("hides catalog health if permission was revoked since the page loaded",async()=>{
  const user=userEvent.setup();
  vi.mocked(collector.data).mockResolvedValue({...data,isOperator:true});
  vi.mocked(collector.health).mockRejectedValue(Object.assign(new Error("Operator access required"),{status:403}));
  show();
  await user.click(await screen.findByText("Catalog health (operator)"));
  await user.click(screen.getByRole("button",{name:"Check catalog health"}));
  await waitFor(()=>expect(screen.queryByText("Catalog health (operator)")).not.toBeInTheDocument());
  expect(screen.queryByText("Operator access required")).not.toBeInTheDocument();
 });
 it("shows converted portfolio totals and missing variants with configurable targets",async()=>{
  const user=userEvent.setup();show();
  await screen.findByRole("heading",{name:"Collector workspace"});
  expect(screen.getByText("Collection value")).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Display currency"),"SGD");
  expect(screen.getAllByText(/SGD.*7.80/).length).toBeGreaterThan(0);
  await user.click(screen.getByRole("button",{name:"Completion"}));
  expect(screen.getByText("Need 1 / 1")).toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"Normal playset"}));
  expect(screen.getByText("Need 2 / 4")).toBeInTheDocument();
 });
 it("exports only selected cards with saved inventory in the bulk editor", async () => {
  const user = userEvent.setup();
  vi.mocked(collector.data).mockResolvedValue({...data, cards:[card, {...card, id:"unowned", name:"Tiana"}]});
  vi.mocked(inventory.exportCsv).mockRejectedValueOnce(new Error("Export unavailable"));
  show();
  await user.click(await screen.findByRole("button", {name:"Bulk edit"}));
  expect(screen.getByRole("button", {name:"Export selected CSV (0)"})).toBeDisabled();
  await user.click(screen.getByRole("button", {name:"Select filtered cards"}));
  await user.click(screen.getByRole("button", {name:"Export selected CSV (1)"}));
  expect(inventory.exportCsv).toHaveBeenCalledWith(["a"]);
  expect(await screen.findByRole("alert")).toHaveTextContent("Export unavailable");
 });
 it("previews an exact inventory edit before commit",async()=>{
  const user=userEvent.setup();show();
  await screen.findByRole("heading",{name:"Collector workspace"});
  await user.click(screen.getByRole("button",{name:"Bulk edit"}));
  const qty=screen.getByRole("textbox",{name:"Mickey – Detective Normal"});
  await user.clear(qty);await user.type(qty,"25");
  const before={quantity:2,foilQuantity:0,holofoilQuantity:0},after={...before,quantity:25};
  vi.mocked(inventory.createPreview).mockResolvedValue({id:"preview",action:"EDIT",expiresAt:new Date(Date.now()+600000).toISOString(),inventoryRevision:1,canExecute:true,blockedReason:null,changedCards:1,removedCounts:zero(),beforeTotals:before,afterTotals:after,items:[],pagination:{page:1,limit:50,total:1,totalPages:1},committedOperationId:null,committed:false});
  vi.mocked(inventory.commitPreview).mockResolvedValue({operation:null,replayed:false,changedCards:1,removedCounts:zero()});
  await user.click(screen.getByRole("button",{name:"Review changes"}));
  expect(inventory.createPreview).toHaveBeenCalledWith("EDIT",[{cardId:"a",before,after}]);
  expect(inventory.commitPreview).not.toHaveBeenCalled();
  await user.click(await screen.findByRole("button",{name:"Confirm inventory changes"}));
  await waitFor(()=>expect(inventory.commitPreview).toHaveBeenCalledWith("preview"));
  expect(await screen.findByText(/Saved 1 cards/)).toBeInTheDocument();
 });
 it("persists independent wishlist and cost plans",async()=>{
  const user=userEvent.setup();show();
  await screen.findByRole("heading",{name:"Collector workspace"});
  await user.click(screen.getByRole("button",{name:"Wishlist & costs"}));
  await user.selectOptions(screen.getByLabelText("Plan card"),"a");
  const desired=screen.getByLabelText("Desired total quantity");
  await user.clear(desired);await user.type(desired,"4");
  const plan={...emptyPlan("a","normal"),desired:4};vi.mocked(collector.savePlan).mockResolvedValue(plan);
  await user.click(screen.getByRole("button",{name:"Save card plan"}));
  await waitFor(()=>expect(collector.savePlan).toHaveBeenCalledWith(plan));
  expect(await screen.findByText("Saved")).toBeInTheDocument();
 });
});
