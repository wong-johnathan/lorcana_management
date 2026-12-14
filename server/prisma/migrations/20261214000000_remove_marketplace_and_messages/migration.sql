BEGIN;

-- Discard pending previews computed with listing reservations. Keep commit receipts.
DELETE FROM "InventoryPreview" WHERE "committedAt" IS NULL;

-- Operation items cascade. Preserve holdings and monotonic user revisions so
-- earlier manual edits cannot become undoable after removing a transfer.
DELETE FROM "InventoryOperation"
WHERE "source" = 'MARKETPLACE' OR "type" IN ('SALE', 'PURCHASE');

ALTER TABLE "InventoryOperation"
  DROP COLUMN "transactionId",
  DROP CONSTRAINT "InventoryOperation_source_check",
  DROP CONSTRAINT "InventoryOperation_type_check",
  ADD CONSTRAINT "InventoryOperation_source_check" CHECK ("source" IN ('MANUAL', 'SYSTEM')),
  ADD CONSTRAINT "InventoryOperation_type_check" CHECK ("type" IN ('ADD', 'UPDATE', 'REMOVE', 'TRIM', 'WIPE', 'UNDO'));

DROP TABLE "EnquiryReadState";
DROP TABLE "EnquiryMessage";
DROP TABLE "MarketplaceReview";
DROP TABLE "MarketplaceTransaction";
DROP TABLE "MarketplaceEnquiry";
DROP TABLE "MarketplaceListingPhoto";
DROP TABLE "MarketplaceReport";
DROP TABLE "UserReference";
DROP TABLE "MarketplaceListing";

COMMIT;
