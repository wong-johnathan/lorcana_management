BEGIN;
ALTER TABLE "Card" ADD COLUMN "playableFamily" TEXT;

-- Match the sync fallback before the next full catalog refresh. Supplemental
-- promos sometimes include their event in parentheses in the title.
UPDATE "Card" SET "playableFamily" = CASE
  WHEN trim(name) = '' THEN 'id:' || "externalId"::text
  ELSE lower(trim("cardType") || ':' || trim(regexp_replace(
    concat_ws(' - ', trim(name), nullif(trim(subtitle), '')),
    CASE WHEN "externalId" < 0 THEN ' \([^()]+\)$' ELSE '^$' END, '')))
END;
-- The bundled catalog's differently named promo links back to its base.
UPDATE "Card" SET "playableFamily" = 'character:moana - adventurer of land and sea'
WHERE "externalId" = 1663 AND name = 'Vaiana' AND subtitle = 'Adventurer of Land and Sea';
ALTER TABLE "Card" ALTER COLUMN "playableFamily" SET NOT NULL;
CREATE INDEX "Card_playableFamily_idx" ON "Card" ("playableFamily");
COMMIT;
