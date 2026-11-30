CREATE TABLE "MarketIntelligenceReport" (
  "key" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "runId" INTEGER,
  "cardId" TEXT,
  "variant" TEXT,
  "status" TEXT NOT NULL,
  "payload" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MarketIntelligenceReport_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "MarketIntelligenceReport_kind_check" CHECK ("kind" IN ('MARKET','CARD')),
  CONSTRAINT "MarketIntelligenceReport_status_check" CHECK ("status" IN ('PENDING','COMPLETED','UNAVAILABLE','FAILED')),
  CONSTRAINT "MarketIntelligenceReport_scope_check" CHECK (
    ("kind" = 'MARKET' AND "cardId" IS NULL AND "variant" IS NULL)
    OR ("kind" = 'CARD' AND "cardId" IS NOT NULL AND "variant" IS NOT NULL AND "variant" IN ('normal','foil','holofoil'))
  )
);
CREATE INDEX "MarketIntelligenceReport_kind_runId_idx" ON "MarketIntelligenceReport"("kind","runId");
CREATE INDEX "MarketIntelligenceReport_cardId_variant_updatedAt_idx" ON "MarketIntelligenceReport"("cardId","variant","updatedAt");
