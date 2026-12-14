CREATE TABLE "GlobalAiSettings" (
  "id" TEXT PRIMARY KEY CHECK ("id" = 'global'),
  "mode" TEXT NOT NULL CHECK ("mode" IN ('environment','stored','disabled')),
  "settings" JSONB,
  "ciphertext" TEXT,
  CHECK (("mode" = 'stored' AND "settings" IS NOT NULL AND "ciphertext" IS NOT NULL)
    OR ("mode" <> 'stored' AND "settings" IS NULL AND "ciphertext" IS NULL))
);

CREATE TABLE "AiSettingsAudit" (
  "id" TEXT PRIMARY KEY,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "settings" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "PersonalAiSettings" (
  "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "settings" JSONB NOT NULL,
  "ciphertext" TEXT
);

CREATE TABLE "PersonalAiReport" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "cardId" TEXT NOT NULL REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "variant" TEXT NOT NULL CHECK ("variant" IN ('normal','foil','holofoil')),
  "status" TEXT NOT NULL CHECK ("status" IN ('PENDING','COMPLETED','UNAVAILABLE','FAILED')),
  "generation" TEXT NOT NULL,
  "payload" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("userId","cardId","variant")
);
CREATE INDEX "PersonalAiReport_cardId_idx" ON "PersonalAiReport"("cardId");