import { Router, raw, type ErrorRequestHandler } from "express";
import { PrismaClient } from "@prisma/client";
import { authenticateOperator } from "../middleware/auth.js";
import { createAiSettings } from "../services/aiSettings.js";
import { binderCardSelect, matchBinder } from "../services/binderCatalog.js";
import { detectBinder } from "../services/binderVision.js";
import { ResearchProviderError } from "../services/researchFailure.js";

const db = new PrismaClient();
const settings = createAiSettings(db);
export const binderRouter = Router();

// Bound paid calls across the whole beta, even behind a reverse proxy.
let inFlight = 0;
let starts: number[] = [];
const publicScans = () => process.env.BINDER_PUBLIC_SCANS === "true";

binderRouter.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

binderRouter.get("/access", (req, res, next) => {
  if (!publicScans() && req.headers.authorization) authenticateOperator(req, res, next);
  else next();
}, (_req, res) => {
  res.json({ publicScans: publicScans() });
});

binderRouter.post("/scan",
  (req, res, next) => {
    if (publicScans()) next();
    else authenticateOperator(req, res, next);
  },
  raw({ type: "image/jpeg", limit: "3mb", inflate: false }),
  async (req, res) => {
    const image = req.body;
    if (!Buffer.isBuffer(image) || image.length < 5 || image.readUIntBE(0, 3) !== 0xffd8ff ||
        image.readUInt16BE(image.length - 2) !== 0xffd9) {
      res.status(400).json({ error: "Choose a readable photo of a binder page." });
      return;
    }

    const controller = new AbortController();
    res.once("close", () => controller.abort());
    try {
      const run = await settings.globalRun();
      if (run?.settings.provider !== "deepseek") {
        res.status(503).json({ error: "Binder scanning needs a shared DeepSeek key. Check the operator AI settings." });
        return;
      }
      if (controller.signal.aborted) return;
      const now = Date.now();
      starts = starts.filter(time => time > now - 3_600_000);
      if (inFlight >= 3 || starts.length >= 60) {
        res.status(429).json({ error: "The beta scan limit was reached. Try again later." });
        return;
      }

      starts.push(now);
      inFlight++;
      const detections = await detectBinder(
        "data:image/jpeg;base64," + image.toString("base64"), run.key, controller.signal
      ).finally(() => { inFlight--; });
      if (controller.signal.aborted) return;
      if (!detections.length) {
        res.json({ pockets: [] });
        return;
      }

      // Only load pricing and images for the shortlisted printings.
      const catalog = await db.card.findMany({
        select: {
          id: true, externalId: true, name: true, subtitle: true, cardNumber: true, setCode: true,
          inkCost: true, strength: true, willpower: true, abilities: true,
        },
      });
      const matches = matchBinder(detections, catalog);
      const ids = new Set(matches.flatMap(match => match.candidates.map(card => card.id)));
      const cards = await db.card.findMany({ where: { id: { in: [...ids] } }, select: binderCardSelect });
      const byId = new Map(cards.map(card => [card.id, card]));
      const pockets = matches.map(({ detection, candidates, confident, match }) => ({
        detection, match,
        candidates: candidates.flatMap(card => byId.get(card.id) ?? []),
        confident: confident && byId.has(candidates[0].id),
      }));
      res.json({ pockets });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ResearchProviderError) {
        res.status(502).json({ error: error.message, stop: error.failure.stop });
        return;
      }
      res.status(500).json({ error: "Unable to match this page. Please try again." });
    }
  },
);

const badUpload: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error.status === 413) res.status(413).json({ error: "Reduce the photo size and try again." });
  else res.status(400).json({ error: "Invalid photo upload." });
};
binderRouter.use(badUpload);
