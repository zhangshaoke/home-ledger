-- The range of published values that was read completely, and the purchase fee in millionths.
ALTER TABLE "securities" ADD COLUMN "navFrom" TEXT;
ALTER TABLE "securities" ADD COLUMN "navTo" TEXT;
ALTER TABLE "securities" ADD COLUMN "purchaseFee" INTEGER;

-- Set when a fund may have been held before the statement and nothing proves how many shares.
ALTER TABLE "holdings" ADD COLUMN "mayMissShares" BOOLEAN NOT NULL DEFAULT false;

-- The number of shares the owner entered, before the other trades of that day.
ALTER TABLE "holding_trades" ADD COLUMN "targetShares" BIGINT;

-- Dividend per share in ten-thousandths of a yuan, or split ratio in millionths.
CREATE TABLE "fund_events" (
    "securityId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" BIGINT NOT NULL,

    PRIMARY KEY ("securityId", "date"),
    CONSTRAINT "fund_events_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "securities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Which public fund a printed name belongs to.
CREATE TABLE "fund_lookups" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL,
    "code" TEXT,
    "type" TEXT,
    "checkedAt" DATETIME NOT NULL
);
