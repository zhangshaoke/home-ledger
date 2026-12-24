-- CreateTable
CREATE TABLE "balance_snapshots" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "effectiveAt" TEXT NOT NULL,
    "balanceCents" BIGINT NOT NULL,
    "cnyCents" BIGINT,
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "balance_snapshots_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "transaction_annotations" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "userCategory" BOOLEAN NOT NULL DEFAULT false,
    "categoryId" TEXT,
    "note" TEXT,
    "categoryEditedAt" DATETIME,
    "noteEditedAt" DATETIME
);

-- CreateTable
CREATE TABLE "classifications" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT,
    "source" TEXT,
    "ruleId" TEXT,
    "label" TEXT,
    "kind" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "category_rules" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "field" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "createdFrom" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "approved_labels" (
    "label" TEXT NOT NULL PRIMARY KEY
);

-- CreateTable
CREATE TABLE "label_cache" (
    "label" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "dashboard_settings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "savingsTarget" REAL NOT NULL DEFAULT 0.5,
    "aiEnabled" BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE "accounts" ADD COLUMN "dashboardGroup" TEXT;
ALTER TABLE "accounts" ADD COLUMN "institution" TEXT;
ALTER TABLE "accounts" ADD COLUMN "last4" TEXT;
ALTER TABLE "accounts" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'CNY';
ALTER TABLE "accounts" ADD COLUMN "repaymentDay" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "balance_snapshots_accountId_effectiveAt_key" ON "balance_snapshots"("accountId", "effectiveAt");

-- CreateIndex
CREATE INDEX "classifications_label_categoryId_idx" ON "classifications"("label", "categoryId");

CREATE INDEX "m2_transaction_merge_idx" ON "transactions"("mergedIntoId");
