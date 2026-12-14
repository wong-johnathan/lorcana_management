import { randomUUID } from "node:crypto";
import type { MarketIntelligenceBulkJob, PrismaClient } from "@prisma/client";
import type { ResearchFailure } from "./researchFailure.js";
import { IntelligenceError } from "./intelligenceErrors.js";
import { availableInventoryVariants, type InventoryVariant } from "./inventoryVariants.js";
import { INTELLIGENCE_RARITIES, isIntelligenceRarity, type MarketData, type MarketRun } from "./intelligenceMetrics.js";

const ID = "collectibles";
const LEASE_MS = 3 * 60_000; // exceeds the provider's bounded search + generation timeout
const MAX_FAILURES = 5;
export type BulkAction = "pause" | "resume" | "cancel";
export type BulkTask = { cardId: string; variant: InventoryVariant; label: string };
export type BulkOutcome = "completed" | "skipped" | "failed" | "unavailable" | "waiting" | "disabled" | {status:"failed";failure:ResearchFailure};
type Dependencies = {
  configured: () => boolean|Promise<boolean>;
  latest: () => Promise<MarketData>;
  pinned: (run: MarketRun) => Promise<MarketData>;
  research: (market: MarketData, task: BulkTask) => Promise<BulkOutcome>;
};
type Status = "RUNNING" | "PAUSED" | "CANCELLED" | "COMPLETED";
const itemsOf = (job: MarketIntelligenceBulkJob) => job.items as unknown as BulkTask[];
const terminal = ["IDLE", "CANCELLED", "COMPLETED"];
function queue(market: MarketData): BulkTask[] {
  const priority = (rarity: string) => INTELLIGENCE_RARITIES.findIndex(r => r.toLowerCase() === rarity.toLowerCase());
  return market.cards.filter(card => isIntelligenceRarity(card.rarity)).sort((a, b) => priority(a.rarity) - priority(b.rarity) || a.name.localeCompare(b.name) || a.cardNumber.localeCompare(b.cardNumber) || a.id.localeCompare(b.id))
    .flatMap(card => [...availableInventoryVariants(card)].map(variant => ({cardId: card.id, variant, label: [card.name, card.subtitle, card.cardNumber].filter(Boolean).join(" · ")})));
}
function view(job: MarketIntelligenceBulkJob | null, configured: boolean) {
  if (!job || job.status === "IDLE") return {configured, job: null};
  const items = itemsOf(job);
  return {configured, job: {
    generation: job.generation, status: job.status as Status, total: items.length, processed: job.cursor,
    completed: job.completed, skipped: job.skipped, failed: job.failed, unavailable: job.unavailable,
    sourceUpdatedAt: job.sourceUpdatedAt?.toISOString() ?? null, startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null, message: job.message,
    current: job.status === "RUNNING" ? items[job.cursor] ?? null : null,
  }};
}
export function createBulkResearch(db: PrismaClient, deps: Dependencies) {
  const jobs = db.marketIntelligenceBulkJob;
  let worker: Promise<void> | null = null;
  const read = () => jobs.findUnique({where: {id: ID}});
  const status = async () => view(await read(), await deps.configured());
  const freeLease = () => [{leaseUntil: null}, {leaseUntil: {lte: new Date()}}];
  async function execute() {
    const initial = await read();
    if (!initial || initial.status !== "RUNNING") return;
    const owner = randomUUID();
    const scope = {id: ID, generation: initial.generation, leaseOwner: owner};
    const claim = await jobs.updateMany({where: {id: ID, generation: initial.generation, status: "RUNNING", OR: freeLease()}, data: {leaseOwner: owner, leaseUntil: new Date(Date.now() + LEASE_MS)}});
    if (!claim.count) return;
    const pause = (message: string) => jobs.updateMany({where: {...scope, status: "RUNNING"}, data: {status: "PAUSED", message}});
    try {
      if (!await deps.configured()) { await pause("AI provider is not configured. Configure it before resuming."); return; }
      if (initial.runId === null || !initial.sourceUpdatedAt) { await pause("Price snapshot is unavailable. Cancel and start a new run."); return; }
      const market = await deps.pinned({id: initial.runId, sourceUpdatedAt: initial.sourceUpdatedAt});
      if (market.run?.id !== initial.runId) { await pause("Original price snapshot is unavailable. Cancel and start a new run."); return; }
      const items = itemsOf(initial);
      while (true) {
        const current = await read();
        if (!current || current.generation !== initial.generation || current.leaseOwner !== owner || current.status !== "RUNNING") return;
        if (current.cursor >= items.length) {
          await jobs.updateMany({where: {...scope, status: "RUNNING"}, data: {status: "COMPLETED", finishedAt: new Date(), message: null}});
          return;
        }
        // Renew the lease and atomically check the job still wants another report.
        const renewed = await jobs.updateMany({where: {...scope, status: "RUNNING", cursor: current.cursor}, data: {leaseUntil: new Date(Date.now() + LEASE_MS), message: null}});
        if (!renewed.count) return;
        const outcome = await deps.research(market, items[current.cursor]);
        const result=typeof outcome==="string"?outcome:outcome.status;
        const failure=typeof outcome==="string"?undefined:outcome.failure;
        if (result === "waiting") {
          await jobs.updateMany({where: {...scope, status: "RUNNING"}, data: {message: "Waiting for an existing research request, its retry cooldown, or available AI capacity. Retrying automatically."}});
          return;
        }
        if (result === "disabled") { await pause("AI provider is not configured. Configure it before resuming."); return; }
        const failures = result === "failed" ? current.consecutiveFailures + 1 : 0;
        // Account for a report that finishes after Pause/Cancel was pressed, but
        // never advance a replaced run or change its requested control state.
        const advanced = await jobs.updateMany({where: {...scope, cursor: current.cursor}, data: {cursor: {increment: 1}, [result]: {increment: 1}, consecutiveFailures: failures, ...(failure?{message:`Last failure: ${failure.message}`}:{})}});
        if (!advanced.count) return;
        if(failure?.stop){await pause(`Paused after provider failure: ${failure.message}`);return;}
        if (failures >= MAX_FAILURES) { await pause(`Paused after five consecutive research failures. ${failure?.message??"Check the AI provider and resume when ready."}`); return; }
      }
    } catch (error) {
      console.error("Bulk market intelligence worker failed:", error);
      await pause("Bulk research was interrupted. Resume to retry the remaining printings.");
    } finally {
      await jobs.updateMany({where: scope, data: {leaseOwner: null, leaseUntil: null}});
    }
  }
  function kick(): Promise<void> {
    if (!worker) worker = execute().catch(error => {console.error("Bulk research catch-up failed:", error);}).finally(() => {worker = null;});
    return worker;
  }
  return {
    status, kick,
    async start() {
      if (!await deps.configured()) throw new IntelligenceError(409, "AI provider is not configured.");
      const previous = await jobs.upsert({where: {id: ID}, create: {id: ID}, update: {id: ID}});
      if (!terminal.includes(previous.status)) throw new IntelligenceError(409, "A bulk analysis already exists. Resume or cancel it first.");
      const market = await deps.latest();
      if (!market.run) throw new IntelligenceError(409, "No completed price snapshot yet.");
      const items = queue(market);
      if (!items.length) throw new IntelligenceError(409, "No eligible collectible printings found.");
      const changed = await jobs.updateMany({where: {id: ID, generation: previous.generation, status: {in: terminal}, OR: freeLease()}, data: {
        generation: randomUUID(), status: "RUNNING", runId: market.run.id, sourceUpdatedAt: market.run.sourceUpdatedAt, items,
        cursor: 0, completed: 0, skipped: 0, failed: 0, unavailable: 0, consecutiveFailures: 0, message: null,
        leaseOwner: null, leaseUntil: null, startedAt: new Date(), finishedAt: null,
      }});
      if (!changed.count) throw new IntelligenceError(409, "Another bulk analysis is active or finishing its current report. Try again shortly.");
      const result = await status();
      void kick();
      return result;
    },
    async control(generation: string, action: BulkAction) {
      if (action === "resume" && !await deps.configured()) throw new IntelligenceError(409, "AI provider is not configured.");
      const allowed = action === "resume" ? ["PAUSED"] : action === "pause" ? ["RUNNING"] : ["RUNNING", "PAUSED"];
      const changed = await jobs.updateMany({where: {id: ID, generation, status: {in: allowed}}, data: action === "resume"
        ? {status: "RUNNING", consecutiveFailures: 0, message: null}
        : action === "pause" ? {status: "PAUSED", message: null} : {status: "CANCELLED", finishedAt: new Date(), message: null}});
      if (!changed.count) throw new IntelligenceError(409, "Bulk analysis changed. Refresh its status and try again.");
      const result = await status();
      if (action === "resume") void kick();
      return result;
    },
  };
}
