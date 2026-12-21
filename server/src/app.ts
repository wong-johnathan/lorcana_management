import path from "node:path";
import express from "express";
import cors from "cors";
import { authRouter } from "./routes/auth.js";
import { binderRouter } from "./routes/binder.js";
import { cardsRouter } from "./routes/cards.js";
import { cardImagesRouter } from "./routes/cardImages.js";
import { collectorRouter } from "./routes/collector.js";
import { sellingPricesRouter } from "./routes/sellingPrices.js";
import { intelligenceRouter } from "./routes/intelligence.js";
import { inventoryRouter } from "./routes/inventory.js";
import { syncRouter } from "./routes/sync.js";
import { settingsRouter } from "./routes/settings.js";
import { publicRouter } from "./routes/public.js";
import { profileRouter } from "./routes/profile.js";
import { LOCAL_UPLOAD_ROOT } from "./services/objectStorage.js";

export function createApp() {
  const app = express();

  app.use(cors({ origin: true, credentials: true }));
  // Intelligence owns a bounded parser and sanitized credential-body errors.
  app.use("/api/intelligence", intelligenceRouter);
  app.use("/api/binder", binderRouter);
  app.use(express.json({ limit: "100mb" }));
  for (const folder of ["profile-images", "card-images"]) {
    app.use(`/api/profile-images/${folder}`, express.static(path.join(LOCAL_UPLOAD_ROOT, folder)));
  }

  app.use("/api/auth", authRouter);
  app.use("/api/cards", cardsRouter);
  app.use("/api/card-images", cardImagesRouter);
  app.use("/api/inventory", inventoryRouter);
  app.use("/api/collector", collectorRouter);
  app.use("/api/selling-prices", sellingPricesRouter);
  app.use("/api/sync", syncRouter);
  app.use("/api/settings", settingsRouter);
  app.use("/api/profile", profileRouter);
  app.use("/api/public", publicRouter);

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  return app;
}
