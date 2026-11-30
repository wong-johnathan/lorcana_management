CREATE TABLE "CollectorPlan" (
  "userId" TEXT NOT NULL, "cardId" TEXT NOT NULL, "variant" TEXT NOT NULL,
  "goal" INTEGER, "desired" INTEGER NOT NULL DEFAULT 0, "targetUsd" DOUBLE PRECISION,
  "priority" TEXT NOT NULL DEFAULT 'Normal', "averageCostUsd" DOUBLE PRECISION, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CollectorPlan_pkey" PRIMARY KEY ("userId","cardId","variant"),
  CONSTRAINT "CollectorPlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CollectorPlan_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "CollectorLedger" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "cardId" TEXT NOT NULL, "variant" TEXT NOT NULL,
  "kind" TEXT NOT NULL, "quantity" INTEGER NOT NULL, "unitUsd" DOUBLE PRECISION NOT NULL,
  "unitCostUsd" DOUBLE PRECISION, "occurredAt" TIMESTAMP(3) NOT NULL, "note" TEXT NOT NULL DEFAULT '',
  CONSTRAINT "CollectorLedger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CollectorLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CollectorLedger_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CollectorLedger_userId_occurredAt_idx" ON "CollectorLedger"("userId","occurredAt");
ALTER TABLE "InventoryPreview" DROP CONSTRAINT "InventoryPreview_action_check";
ALTER TABLE "InventoryPreview" ADD CONSTRAINT "InventoryPreview_action_check" CHECK ("action" IN ('TRIM','WIPE','EDIT'));
ALTER TABLE "CollectorPlan" ADD CONSTRAINT "CollectorPlan_values_check" CHECK (
  "variant" IN ('normal','foil','holofoil') AND ("goal" IS NULL OR "goal" >= 0)
  AND "desired" >= 0 AND "priority" IN ('Low','Normal','High')
  AND ("targetUsd" IS NULL OR ("targetUsd" >= 0 AND "targetUsd" <= 1000000000))
  AND ("averageCostUsd" IS NULL OR ("averageCostUsd" >= 0 AND "averageCostUsd" <= 1000000000))
);
ALTER TABLE "CollectorLedger" ADD CONSTRAINT "CollectorLedger_values_check" CHECK (
  "variant" IN ('normal','foil','holofoil') AND "kind" IN ('BUY','SELL') AND "quantity" > 0
  AND "unitUsd" >= 0 AND "unitUsd" <= 1000000000
  AND ("unitCostUsd" IS NULL OR ("unitCostUsd" >= 0 AND "unitCostUsd" <= 1000000000))
);
