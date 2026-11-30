import cron from "node-cron";
import { createApp } from "./app.js";
import { retryFailedCardImages } from "./routes/cardImages.js";
import { intelligenceService } from "./services/intelligenceService.js";
import { runPriceSync } from "./routes/sync.js";
import { autoTransferDue } from "./services/marketplaceTransitions.js";

const PORT = process.env.PORT || 3001;
const app = createApp();

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// Capture the latest tcgcsv build on startup so container/NAS downtime does not leave a gap.
async function syncThenResearch() {
  await runPriceSync();
  await intelligenceService.daily();
}
syncThenResearch().catch((err) => console.error("Startup price sync/intelligence failed", err));

// Refresh Lorcana card prices daily at 21:00 UTC, after tcgcsv.com's own ~20:00 UTC refresh.
cron.schedule("0 21 * * *", () => {
  syncThenResearch().catch((err) => console.error("Scheduled price sync/intelligence failed", err));
}, { timezone: "UTC" });
// Catch up after a delayed price sync. Reports are keyed by completed source build.
cron.schedule("0 22 * * *", () => { intelligenceService.daily().catch(err => console.error("Market briefing catch-up failed", err)); }, { timezone: "UTC" });

// Durable manual bulk research resumes independently of the price-sync job.
// A paused/cancelled queue never starts automatically; expired leases recover
// after a container restart and temporary provider contention is retried.
void intelligenceService.bulk.kick();
cron.schedule("* * * * *", () => { void intelligenceService.bulk.kick(); });

// REQ-17: auto-complete marketplace transactions that stayed unconfirmed for
// 30 days. Catch-up on startup so a server outage self-heals on boot; then sweep
// hourly. autoTransferDue is idempotent and logs per-item failures internally.
autoTransferDue().catch((err) => console.error("Startup auto-transfer sweep failed", err));

cron.schedule("0 * * * *", () => {
  autoTransferDue().catch((err) => console.error("Scheduled auto-transfer sweep failed", err));
});

cron.schedule("*/15 * * * *", () => { void retryFailedCardImages(); });
