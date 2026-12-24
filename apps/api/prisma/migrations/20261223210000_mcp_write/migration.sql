-- What an AI tool changed through MCP: who, why, what it showed the model, and the rows before and after for undoing it.
CREATE TABLE "ai_changes" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tokenId" TEXT NOT NULL,
  "tokenName" TEXT NOT NULL,
  "run" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "request" TEXT NOT NULL,
  "tool" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "transactionId" TEXT,
  "accountId" TEXT,
  "fields" TEXT NOT NULL,
  "rows" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "undoneAt" DATETIME,
  "undoneBy" TEXT
);
CREATE UNIQUE INDEX "ai_changes_tokenId_requestKey_key" ON "ai_changes"("tokenId", "requestKey");
CREATE INDEX "ai_changes_createdAt_idx" ON "ai_changes"("createdAt");
