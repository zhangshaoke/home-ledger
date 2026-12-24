CREATE TABLE "job_runs" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "startedAt" DATETIME NOT NULL,
    "finishedAt" DATETIME,
    "result" TEXT NOT NULL
);

CREATE TABLE "mail_receipts" (
    "mailbox" TEXT NOT NULL,
    "uidValidity" TEXT NOT NULL,
    "uid" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("mailbox", "uidValidity", "uid")
);

CREATE TABLE "recurring_charges" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "accountId" TEXT,
    "categoryId" TEXT,
    "amountCents" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "cycle" TEXT NOT NULL,
    "nextDate" TEXT NOT NULL,
    "anchorDay" INTEGER NOT NULL
);

CREATE INDEX "recurring_charges_nextDate_idx" ON "recurring_charges"("nextDate");

CREATE TABLE "notification_deliveries" (
    "kind" TEXT NOT NULL,
    "dueDate" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    PRIMARY KEY ("kind", "dueDate")
);
ALTER TABLE "mail_receipts" ADD COLUMN "failures" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "mail_receipts" ADD COLUMN "retryAt" DATETIME;
ALTER TABLE "mail_receipts" ADD COLUMN "acknowledged" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "mail_receipts_mailbox_uidValidity_retryAt_idx" ON "mail_receipts"("mailbox", "uidValidity", "retryAt");
ALTER TABLE "notification_deliveries" ADD COLUMN "failures" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "notification_deliveries" ADD COLUMN "retryAt" DATETIME;
