BEGIN;
ALTER TABLE "UserSellingPriceSettings" ADD COLUMN "currencyCode" TEXT;

-- Preserve the numerical value of any previously unlabelled USD-based prices.
UPDATE "UserSellingPriceSettings"
SET "currencyMode" = 'custom', "currencyCode" = 'USD', "fxRate" = 1
WHERE "currencyMode" = 'open';
COMMIT;
