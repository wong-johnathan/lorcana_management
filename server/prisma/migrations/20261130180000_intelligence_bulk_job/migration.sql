CREATE TABLE "MarketIntelligenceBulkJob" (
  "id" TEXT NOT NULL,
  "generation" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'IDLE',
  "runId" INTEGER,
  "sourceUpdatedAt" TIMESTAMP(3),
  "items" JSONB NOT NULL DEFAULT '[]',
  "cursor" INTEGER NOT NULL DEFAULT 0,
  "completed" INTEGER NOT NULL DEFAULT 0,
  "skipped" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "unavailable" INTEGER NOT NULL DEFAULT 0,
  "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
  "message" TEXT,
  "leaseOwner" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MarketIntelligenceBulkJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MarketIntelligenceBulkJob_status_check" CHECK ("status" IN ('IDLE','RUNNING','PAUSED','CANCELLED','COMPLETED')),
  CONSTRAINT "MarketIntelligenceBulkJob_counts_check" CHECK (
    "cursor" = "completed" + "skipped" + "failed" + "unavailable" AND
    "completed" >= 0 AND "skipped" >= 0 AND "failed" >= 0 AND "unavailable" >= 0
  )
);
