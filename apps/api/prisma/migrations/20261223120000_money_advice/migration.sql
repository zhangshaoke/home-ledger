-- The switch, the last answer of the AI and what the owner does not want to see again.
CREATE TABLE "advice_state" (
    "id" INTEGER NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "trigger" TEXT,
    "ratios" TEXT,
    "suggestions" TEXT,
    "analyzedAt" DATETIME,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "retryAt" DATETIME,
    "lockedUntil" DATETIME
);
CREATE TABLE "advice_dismissals" (
    "findingId" TEXT NOT NULL PRIMARY KEY,
    "ratios" TEXT NOT NULL
);
