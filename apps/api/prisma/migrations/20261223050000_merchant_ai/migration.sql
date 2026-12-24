CREATE TABLE "merchant_ai_decisions" (
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "categoryId" TEXT,
    "agreed" BOOLEAN NOT NULL,
    PRIMARY KEY ("label", "kind")
);

-- An empty label tells startup to reproject unresolved rows and earlier AI guesses.
UPDATE "classifications" SET "categoryId" = NULL, "source" = NULL, "label" = ''
WHERE "categoryId" IS NULL OR "source" = 'ai';
