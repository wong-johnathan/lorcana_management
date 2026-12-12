CREATE TABLE "UserSellingPriceSettings" (
    "userId" TEXT NOT NULL,
    "show" BOOLEAN NOT NULL DEFAULT false,
    "currencyMode" TEXT NOT NULL DEFAULT 'direct',
    "fxRate" DOUBLE PRECISION,
    "rules" JSONB NOT NULL DEFAULT '[]',
    CONSTRAINT "UserSellingPriceSettings_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "UserPlayableCard" (
    "userId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    CONSTRAINT "UserPlayableCard_pkey" PRIMARY KEY ("userId", "cardId")
);

CREATE INDEX "UserPlayableCard_cardId_idx" ON "UserPlayableCard"("cardId");
ALTER TABLE "UserSellingPriceSettings" ADD CONSTRAINT "UserSellingPriceSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserPlayableCard" ADD CONSTRAINT "UserPlayableCard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserPlayableCard" ADD CONSTRAINT "UserPlayableCard_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE;
