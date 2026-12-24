-- The last four digits a card row prints, and the wallet or device that the daily card mail writes into the merchant.
ALTER TABLE "transactions" ADD COLUMN "card" TEXT;
ALTER TABLE "transactions" ADD COLUMN "method" TEXT;

-- The day of a daily card mail. These imports are listed apart from the statements.
ALTER TABLE "import_batches" ADD COLUMN "day" TEXT;
UPDATE "import_batches" SET "day" = (
  SELECT max(json_extract(o."payload", '$.card.postedAt')) FROM "observations" o WHERE o."batchId" = "import_batches"."id"
) WHERE lower("filename") LIKE '%.eml' AND EXISTS (
  SELECT 1 FROM "observations" o WHERE o."batchId" = "import_batches"."id" AND json_extract(o."payload", '$.card.daily')
);

-- Web startup reads the rows of the daily card mail again.
INSERT OR IGNORE INTO "startup_tasks" ("name") VALUES ('rematch');
