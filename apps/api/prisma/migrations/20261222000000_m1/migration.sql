-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto'
);

-- CreateTable
CREATE TABLE "import_batches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "error" TEXT,
    "coverage" TEXT
);

-- CreateTable
CREATE TABLE "source_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceAccount" TEXT NOT NULL,
    "providerId" TEXT,
    "contentHash" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL
);

-- CreateTable
CREATE TABLE "observations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceRecordId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "statementHash" TEXT NOT NULL,
    "exportedAt" TEXT,
    "status" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    CONSTRAINT "observations_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "source_records" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "observations_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "import_batches" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceRecordId" TEXT,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT,
    "effectiveAt" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "originalCurrency" TEXT,
    "originalAmountCents" BIGINT,
    "counterparty" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT,
    "merchantRef" TEXT,
    "mergedIntoId" TEXT,
    "parentId" TEXT,
    CONSTRAINT "transactions_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "source_records" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "postings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "transactionId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "effectiveAt" TEXT NOT NULL,
    CONSTRAINT "postings_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "transactions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "postings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expiresAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "source_records_source_sourceAccount_contentHash_idx" ON "source_records"("source", "sourceAccount", "contentHash");

-- CreateIndex
CREATE UNIQUE INDEX "source_records_source_sourceAccount_providerId_key" ON "source_records"("source", "sourceAccount", "providerId");

-- CreateIndex
CREATE INDEX "observations_sourceRecordId_idx" ON "observations"("sourceRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_sourceRecordId_key" ON "transactions"("sourceRecordId");

-- CreateIndex
CREATE INDEX "transactions_effectiveAt_id_idx" ON "transactions"("effectiveAt", "id");

-- CreateIndex
CREATE INDEX "transactions_merchantRef_idx" ON "transactions"("merchantRef");

-- CreateIndex
CREATE INDEX "transactions_parentId_idx" ON "transactions"("parentId");

-- CreateIndex
CREATE INDEX "postings_transactionId_idx" ON "postings"("transactionId");

-- CreateIndex
CREATE INDEX "postings_accountId_effectiveAt_idx" ON "postings"("accountId", "effectiveAt");

-- CreateIndex
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");
