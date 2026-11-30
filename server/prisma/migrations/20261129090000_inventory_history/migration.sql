-- AlterTable
ALTER TABLE "User" ADD COLUMN     "inventoryRevision" INTEGER NOT NULL DEFAULT 0;

-- Application writes are append-only. Quantities are independently constrained
-- so malformed ledger items cannot be admitted even by a faulty writer.
ALTER TABLE "User" ADD CONSTRAINT "User_inventoryRevision_nonnegative" CHECK ("inventoryRevision" >= 0);

-- CreateTable
CREATE TABLE "InventoryOperation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "actorLabel" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "transactionId" TEXT,
    "undoOfId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changedCards" INTEGER NOT NULL,
    "beforeTotals" JSONB NOT NULL,
    "afterTotals" JSONB NOT NULL,

    CONSTRAINT "InventoryOperation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InventoryOperation_type_check" CHECK ("type" IN ('ADD','UPDATE','REMOVE','TRIM','WIPE','SALE','PURCHASE','UNDO')),
    CONSTRAINT "InventoryOperation_source_check" CHECK ("source" IN ('MANUAL','MARKETPLACE','SYSTEM')),
    CONSTRAINT "InventoryOperation_revision_check" CHECK ("revision" > 0),
    CONSTRAINT "InventoryOperation_changedCards_check" CHECK ("changedCards" > 0),
    CONSTRAINT "InventoryOperation_undo_check" CHECK (("type" = 'UNDO') = ("undoOfId" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "InventoryOperationItem" (
    "id" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "card" JSONB NOT NULL,
    "cardName" TEXT NOT NULL,
    "cardSubtitle" TEXT NOT NULL,
    "cardNumber" TEXT NOT NULL,
    "beforeQuantity" INTEGER NOT NULL,
    "beforeFoilQuantity" INTEGER NOT NULL,
    "beforeHolofoilQuantity" INTEGER NOT NULL,
    "afterQuantity" INTEGER NOT NULL,
    "afterFoilQuantity" INTEGER NOT NULL,
    "afterHolofoilQuantity" INTEGER NOT NULL,

    CONSTRAINT "InventoryOperationItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InventoryOperationItem_counts_check" CHECK (
      "beforeQuantity" >= 0 AND "beforeFoilQuantity" >= 0 AND "beforeHolofoilQuantity" >= 0 AND
      "afterQuantity" >= 0 AND "afterFoilQuantity" >= 0 AND "afterHolofoilQuantity" >= 0
    )
);

-- CreateTable
CREATE TABLE "InventoryPreview" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "inventoryRevision" INTEGER NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "blockedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "committedAt" TIMESTAMP(3),
    "committedOperationId" TEXT,

    CONSTRAINT "InventoryPreview_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InventoryPreview_action_check" CHECK ("action" IN ('TRIM', 'WIPE')),
    CONSTRAINT "InventoryPreview_commit_check" CHECK ("committedOperationId" IS NULL OR "committedAt" IS NOT NULL)
);

-- CreateIndex
CREATE UNIQUE INDEX "InventoryOperation_undoOfId_key" ON "InventoryOperation"("undoOfId");

-- CreateIndex
CREATE INDEX "InventoryOperation_userId_createdAt_id_idx" ON "InventoryOperation"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "InventoryOperation_userId_type_source_createdAt_idx" ON "InventoryOperation"("userId", "type", "source", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryOperation_userId_revision_key" ON "InventoryOperation"("userId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryOperation_userId_transactionId_type_key" ON "InventoryOperation"("userId", "transactionId", "type");

-- CreateIndex
CREATE INDEX "InventoryOperationItem_operationId_id_idx" ON "InventoryOperationItem"("operationId", "id");

-- CreateIndex
CREATE INDEX "InventoryOperationItem_cardId_idx" ON "InventoryOperationItem"("cardId");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryOperationItem_operationId_cardId_key" ON "InventoryOperationItem"("operationId", "cardId");

-- CreateIndex
CREATE INDEX "InventoryPreview_userId_createdAt_idx" ON "InventoryPreview"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "InventoryOperation" ADD CONSTRAINT "InventoryOperation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryOperation" ADD CONSTRAINT "InventoryOperation_undoOfId_fkey" FOREIGN KEY ("undoOfId") REFERENCES "InventoryOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryOperationItem" ADD CONSTRAINT "InventoryOperationItem_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "InventoryOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryPreview" ADD CONSTRAINT "InventoryPreview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryPreview" ADD CONSTRAINT "InventoryPreview_committedOperationId_fkey" FOREIGN KEY ("committedOperationId") REFERENCES "InventoryOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

