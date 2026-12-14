import { cleanProductionPhotos } from "./services/legacyPhotos.js";
import cron from "node-cron";
import { createApp } from "./app.js";
import { retryFailedCardImages } from "./routes/cardImages.js";
import { intelligenceService } from "./services/intelligenceService.js";
import { runPriceSync } from "./routes/sync.js";

const PORT = process.env.PORT || 3001;
const app = createApp();

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// MinIO can still be starting when Compose launches the server.
async function finishStorageMigration() {
  try {
    await cleanProductionPhotos();
  } catch (error) {
    console.error("Listing photo cleanup failed, retrying in five minutes", error);
    setTimeout(finishStorageMigration, 300_000).unref();
  }
}
void finishStorageMigration();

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

cron.schedule("*/15 * * * *", () => { void retryFailedCardImages(); });
