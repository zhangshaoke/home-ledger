-- The same merchant under its different names, and what the owner may still be asked about a row.
ALTER TABLE "classifications" ADD COLUMN "merchant" TEXT;
ALTER TABLE "classifications" ADD COLUMN "guessed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "classifications" ADD COLUMN "personal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "classifications" ADD COLUMN "asked" BOOLEAN NOT NULL DEFAULT false;

-- Set when the best single answer was requested. Earlier doubtful answers lack it and are requested once more.
ALTER TABLE "merchant_ai_decisions" ADD COLUMN "settled" BOOLEAN NOT NULL DEFAULT false;

-- An empty label tells web startup to classify the stored rows again.
UPDATE "classifications" SET "label" = '';
