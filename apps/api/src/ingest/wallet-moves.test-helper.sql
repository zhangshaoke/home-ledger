PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                    TEXT PRIMARY KEY NOT NULL,
    "checksum"              TEXT NOT NULL,
    "finished_at"           DATETIME,
    "migration_name"        TEXT NOT NULL,
    "logs"                  TEXT,
    "rolled_back_at"        DATETIME,
    "started_at"            DATETIME NOT NULL DEFAULT current_timestamp,
    "applied_steps_count"   INTEGER UNSIGNED NOT NULL DEFAULT 0
);
INSERT INTO _prisma_migrations VALUES('b7eb13a6-0105-4dc8-a343-e580f61277a7','03c2a6a9249d7c2e4cdeac40b73e63c3709d92015660932b50eddd2e429d60f6',1797932206735,'20261222000000_m1',NULL,NULL,1797932206731,1);
INSERT INTO _prisma_migrations VALUES('f8e223ab-65cd-46da-bb37-8e2e91b1b44b','338fff6ac0b07893a54be941926ef46576b652e463094d74f360dae320f4c05e',1797932206740,'20261223010000_m2_metrics',NULL,NULL,1797932206735,1);
INSERT INTO _prisma_migrations VALUES('be3309ae-b0a8-46ee-90b0-acf51dd08a15','2b05623e774679e9a7677b0fd236e84012e1e614a90bb83a8564986b6a286f15',1797932206742,'20261223020000_m3_matching',NULL,NULL,1797932206740,1);
INSERT INTO _prisma_migrations VALUES('c0678f5b-fda8-4ddd-8698-7d1f93db10d8','3f7df42b8e9d3a563313e475513f6290d8a3fb23fb9ab2c47b2e31a8b1fc4084',1797932206744,'20261223030000_m4_investments',NULL,NULL,1797932206742,1);
INSERT INTO _prisma_migrations VALUES('3f9dec3a-7494-46c8-b08b-4de367ec77dc','25bba382cf964ebe2d1ec7ae7bbc5ad18a6611474821ae3c8aee0b1c32819116',1797932206747,'20261223040000_m5_jobs',NULL,NULL,1797932206744,1);
INSERT INTO _prisma_migrations VALUES('4e5fd75e-f310-4aae-bbd6-9494bb52f716','a7248777d4c2a38000bc6979294db857249def0efd7f47d57d9fb2a392395d65',1797932206748,'20261223050000_merchant_ai',NULL,NULL,1797932206747,1);
INSERT INTO _prisma_migrations VALUES('31f24c63-71d9-46cb-9b8f-5e3e1f217ece','7c25103212fad6d7a1105b1248847951d9b0c98ab54f6c0408d3c0d69a1903fb',1797932206749,'20261223060000_card_matching',NULL,NULL,1797932206748,1);
CREATE TABLE IF NOT EXISTS "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto'
, "dashboardGroup" TEXT, "institution" TEXT, "last4" TEXT, "currency" TEXT NOT NULL DEFAULT 'CNY', "repaymentDay" INTEGER);
INSERT INTO accounts VALUES('bank:招商银行:5500','招商银行 5500','bank','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('in-transit','在途资金','clearing','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('wechat-balance','微信零钱','wallet','auto',NULL,NULL,NULL,'CNY',NULL);
CREATE TABLE IF NOT EXISTS "import_batches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "error" TEXT,
    "coverage" TEXT
);
INSERT INTO import_batches VALUES('deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340','debit.pdf','completed','2026-12-22T09:36:46.920+00:00','2026-12-22T09:36:47.115+00:00',NULL,'[{"hash":"deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340","source":"cmb_debit","parsed":3,"skipped":0,"rejected":0,"headerTotal":null,"coverageNote":null}]');
INSERT INTO import_batches VALUES('06f67859251aa80667b954985902c2df90ab55dc5703ff3b6c43ef2fd2383761','wechat.csv','completed','2026-12-22T09:36:47.130+00:00','2026-12-22T09:36:47.244+00:00',NULL,'[{"hash":"06f67859251aa80667b954985902c2df90ab55dc5703ff3b6c43ef2fd2383761","source":"wechat","parsed":1,"skipped":0,"rejected":0,"headerTotal":1,"coverageNote":null}]');
CREATE TABLE IF NOT EXISTS "source_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceAccount" TEXT NOT NULL,
    "providerId" TEXT,
    "contentHash" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL
);
INSERT INTO source_records VALUES('0d04e3395549603f16b5203786ef8ca81fc7d839541b949ab25837c70c9208c9','cmb_debit','cmb_debit:5500','aa306b7e81e84f28465f0912b67e3ab5c27befefee2aaf1674a5163dbf615ba6','0d04e3395549603f16b5203786ef8ca81fc7d839541b949ab25837c70c9208c9',1);
INSERT INTO source_records VALUES('fed106bd0139d3d59d605a2413092734db7fa064db4a7479214e3764849d7c46','cmb_debit','cmb_debit:5500','f11d67b3ca088c54c72b6853ef2bb88f25c8e0baa964afd6b60a70ea84937763','fed106bd0139d3d59d605a2413092734db7fa064db4a7479214e3764849d7c46',1);
INSERT INTO source_records VALUES('78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286','cmb_debit','cmb_debit:5500','92a9015aed1fcbe508aca553942c9daa3ad81f73632a3f6b5a253d3d95668597','78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286',1);
INSERT INTO source_records VALUES('e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245','wechat','wechat','out','e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245',1);
CREATE TABLE IF NOT EXISTS "observations" (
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
INSERT INTO observations VALUES('f812b91d0e7935d193288a5098fce8dc61285784f99e58b606d9fcebd2de8acd','0d04e3395549603f16b5203786ef8ca81fc7d839541b949ab25837c70c9208c9','deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340','deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340','2026-03-05','posted','{"providerId":"aa306b7e81e84f28465f0912b67e3ab5c27befefee2aaf1674a5163dbf615ba6","originalId":"","merchantRef":"","date":"2026-03-03","type":"汇入汇款","status":"posted","method":"5500","counterparty":"财付通支付科技有限公司","description":"汇入汇款","direction":"收入","cents":9990,"fee":0,"private":true}');
INSERT INTO observations VALUES('97a7fe6f1955fa9b1d8eb89a884d31660b615261ccb0869edcbeacc5eb5181c3','fed106bd0139d3d59d605a2413092734db7fa064db4a7479214e3764849d7c46','deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340','deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340','2026-03-05','posted','{"providerId":"f11d67b3ca088c54c72b6853ef2bb88f25c8e0baa964afd6b60a70ea84937763","originalId":"","merchantRef":"","date":"2026-03-04","type":"汇入汇款","status":"posted","method":"5500","counterparty":"测试乙","description":"汇入汇款","direction":"收入","cents":5000,"fee":0,"private":true}');
INSERT INTO observations VALUES('f08485f7c8a20a27334a42354c24f7fafa3d328e9ee39cccb3c3eb874f632509','78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286','deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340','deffc6dacc90c067294fb09ab871935a1db8aaeeac111d859330595daf2bb340','2026-03-05','posted','{"providerId":"92a9015aed1fcbe508aca553942c9daa3ad81f73632a3f6b5a253d3d95668597","originalId":"","merchantRef":"","date":"2026-03-05","type":"转账汇款","status":"posted","method":"5500","counterparty":"本人","description":"转账汇款","direction":"支出","cents":7000,"fee":0,"private":false}');
INSERT INTO observations VALUES('33ee307b44ffbbe7a32f36a1bb4908576ef2149a6fa9c54897e079fddb59f1a1','e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245','06f67859251aa80667b954985902c2df90ab55dc5703ff3b6c43ef2fd2383761','06f67859251aa80667b954985902c2df90ab55dc5703ff3b6c43ef2fd2383761','2026-02-01 12:00:00','提现已到账','{"date":"2026-03-02 09:00:00","type":"零钱提现","status":"提现已到账","providerId":"out","originalId":"","fee":10,"cents":10000,"merchantRef":"","method":"招商银行储蓄卡(5500)","counterparty":"示例商户","description":"测试账单","direction":""}');
CREATE TABLE IF NOT EXISTS "transactions" (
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
    "parentId" TEXT, "aiPrivate" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "transactions_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "source_records" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO transactions VALUES('0d04e3395549603f16b5203786ef8ca81fc7d839541b949ab25837c70c9208c9','0d04e3395549603f16b5203786ef8ca81fc7d839541b949ab25837c70c9208c9','income','posted',NULL,'2026-03-03',9990,'CNY',NULL,NULL,'财付通支付科技有限公司','汇入汇款','转账汇款',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286','78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286','transfer','posted','unknown_transfer_counterpart','2026-03-05',7000,'CNY',NULL,NULL,'本人','转账汇款','转账汇款',NULL,NULL,NULL,1);
INSERT INTO transactions VALUES('fed106bd0139d3d59d605a2413092734db7fa064db4a7479214e3764849d7c46','fed106bd0139d3d59d605a2413092734db7fa064db4a7479214e3764849d7c46','income','posted',NULL,'2026-03-04',5000,'CNY',NULL,NULL,'测试乙','汇入汇款','转账汇款',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245','e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245','transfer','posted',NULL,'2026-03-02 09:00:00',9990,'CNY',NULL,NULL,'示例商户','测试账单','零钱提现',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245:fee',NULL,'fee','posted',NULL,'2026-03-02 09:00:00',10,'CNY',NULL,NULL,'示例商户','测试账单','手续费',NULL,NULL,'e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245',0);
CREATE TABLE IF NOT EXISTS "postings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "transactionId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "effectiveAt" TEXT NOT NULL,
    CONSTRAINT "postings_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "transactions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "postings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO postings VALUES('cmxyiexoi0000mpzyb36wjrib','0d04e3395549603f16b5203786ef8ca81fc7d839541b949ab25837c70c9208c9','bank:招商银行:5500',9990,'CNY','2026-03-03');
INSERT INTO postings VALUES('cmxyiexoi0001mpzy22san8te','78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286','bank:招商银行:5500',-7000,'CNY','2026-03-05');
INSERT INTO postings VALUES('cmxyiexoi0002mpzygujoet9n','78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286','in-transit',7000,'CNY','2026-03-05');
INSERT INTO postings VALUES('cmxyiexoi0003mpzyzk8qcy04','fed106bd0139d3d59d605a2413092734db7fa064db4a7479214e3764849d7c46','bank:招商银行:5500',5000,'CNY','2026-03-04');
INSERT INTO postings VALUES('cmxyiexsa0004mpzyeaionvv9','e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245','wechat-balance',-9990,'CNY','2026-03-02 09:00:00');
INSERT INTO postings VALUES('cmxyiexsa0005mpzyq7wqtzju','e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245','bank:招商银行:5500',9990,'CNY','2026-03-02 09:00:00');
INSERT INTO postings VALUES('cmxyiexsa0006mpzyx2xqwok0','e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245:fee','wechat-balance',-10,'CNY','2026-03-02 09:00:00');
CREATE TABLE IF NOT EXISTS "sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expiresAt" DATETIME NOT NULL
);
CREATE TABLE IF NOT EXISTS "balance_snapshots" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "effectiveAt" TEXT NOT NULL,
    "balanceCents" BIGINT NOT NULL,
    "cnyCents" BIGINT,
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "balance_snapshots_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO balance_snapshots VALUES('statement:309a2c5348e22fd01183007db94363ec20762def7345f4ee0a173efb69600cdf','bank:招商银行:5500','2026-03-02 23:59:59.999',100000,NULL,0);
INSERT INTO balance_snapshots VALUES('statement:b8461f83929f3c60bae0a77ce8b9056da2594ece2a202f6eb1e4aec741f87152','bank:招商银行:5500','2026-03-05 23:59:59.999',107990,NULL,0);
CREATE TABLE IF NOT EXISTS "transaction_annotations" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "userCategory" BOOLEAN NOT NULL DEFAULT false,
    "categoryId" TEXT,
    "note" TEXT,
    "categoryEditedAt" DATETIME,
    "noteEditedAt" DATETIME
);
CREATE TABLE IF NOT EXISTS "classifications" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT,
    "source" TEXT,
    "ruleId" TEXT,
    "label" TEXT,
    "kind" TEXT NOT NULL
);
INSERT INTO classifications VALUES('0d04e3395549603f16b5203786ef8ca81fc7d839541b949ab25837c70c9208c9',NULL,NULL,NULL,NULL,'income');
INSERT INTO classifications VALUES('78f2dbfc55401109b5459d54dbc994c3cbd532124b2fa7c2883254057a40a286','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('fed106bd0139d3d59d605a2413092734db7fa064db4a7479214e3764849d7c46',NULL,NULL,NULL,NULL,'income');
INSERT INTO classifications VALUES('e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('e4c4f8aaa9e2d6d2d706d10cc311d72e290d6f3d21e8afec6ce2e645fb104245:fee','services-4','provider',NULL,NULL,'expense');
CREATE TABLE IF NOT EXISTS "category_rules" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "field" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "createdFrom" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "approved_labels" (
    "label" TEXT NOT NULL PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS "label_cache" (
    "label" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "dashboard_settings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "savingsTarget" REAL NOT NULL DEFAULT 0.5,
    "aiEnabled" BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS "match_decisions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "winnerId" TEXT NOT NULL,
    "loserId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "patch" TEXT
);
CREATE TABLE IF NOT EXISTS "owner_corrections" (
    "eventId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("eventId", "field")
);
CREATE TABLE IF NOT EXISTS "securities" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "market" TEXT NOT NULL,
  "priceCurrencyUnverifiedAt" TEXT
);
CREATE TABLE IF NOT EXISTS "holdings" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "securityId" TEXT NOT NULL,
  CONSTRAINT "holdings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "holdings_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "securities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE IF NOT EXISTS "holding_trades" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "holdingId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "shares" BIGINT NOT NULL,
  "amountCents" BIGINT NOT NULL,
  "feeCents" BIGINT NOT NULL,
  "cashTransactionId" TEXT,
  CONSTRAINT "holding_trades_holdingId_fkey" FOREIGN KEY ("holdingId") REFERENCES "holdings" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE IF NOT EXISTS "daily_prices" (
  "securityId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "price" BIGINT NOT NULL,
  PRIMARY KEY ("securityId", "date"),
  CONSTRAINT "daily_prices_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "securities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE IF NOT EXISTS "job_runs" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "startedAt" DATETIME NOT NULL,
    "finishedAt" DATETIME,
    "result" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "mail_receipts" (
    "mailbox" TEXT NOT NULL,
    "uidValidity" TEXT NOT NULL,
    "uid" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "failures" INTEGER NOT NULL DEFAULT 0, "retryAt" DATETIME, "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY ("mailbox", "uidValidity", "uid")
);
CREATE TABLE IF NOT EXISTS "recurring_charges" (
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
CREATE TABLE IF NOT EXISTS "notification_deliveries" (
    "kind" TEXT NOT NULL,
    "dueDate" TEXT NOT NULL,
    "status" TEXT NOT NULL, "failures" INTEGER NOT NULL DEFAULT 0, "retryAt" DATETIME,
    PRIMARY KEY ("kind", "dueDate")
);
CREATE TABLE IF NOT EXISTS "merchant_ai_decisions" (
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "categoryId" TEXT,
    "agreed" BOOLEAN NOT NULL,
    PRIMARY KEY ("label", "kind")
);
CREATE TABLE IF NOT EXISTS "startup_tasks" (
    "name" TEXT NOT NULL PRIMARY KEY
);
CREATE INDEX "source_records_source_sourceAccount_contentHash_idx" ON "source_records"("source", "sourceAccount", "contentHash");
CREATE UNIQUE INDEX "source_records_source_sourceAccount_providerId_key" ON "source_records"("source", "sourceAccount", "providerId");
CREATE INDEX "observations_sourceRecordId_idx" ON "observations"("sourceRecordId");
CREATE UNIQUE INDEX "transactions_sourceRecordId_key" ON "transactions"("sourceRecordId");
CREATE INDEX "transactions_effectiveAt_id_idx" ON "transactions"("effectiveAt", "id");
CREATE INDEX "transactions_merchantRef_idx" ON "transactions"("merchantRef");
CREATE INDEX "transactions_parentId_idx" ON "transactions"("parentId");
CREATE INDEX "postings_transactionId_idx" ON "postings"("transactionId");
CREATE INDEX "postings_accountId_effectiveAt_idx" ON "postings"("accountId", "effectiveAt");
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");
CREATE UNIQUE INDEX "balance_snapshots_accountId_effectiveAt_key" ON "balance_snapshots"("accountId", "effectiveAt");
CREATE INDEX "classifications_label_categoryId_idx" ON "classifications"("label", "categoryId");
CREATE INDEX "m2_transaction_merge_idx" ON "transactions"("mergedIntoId");
CREATE INDEX "match_decisions_winnerId_idx" ON "match_decisions"("winnerId");
CREATE INDEX "match_decisions_loserId_idx" ON "match_decisions"("loserId");
CREATE UNIQUE INDEX "securities_market_code_key" ON "securities"("market", "code");
CREATE UNIQUE INDEX "holdings_accountId_securityId_key" ON "holdings"("accountId", "securityId");
CREATE INDEX "holdings_securityId_idx" ON "holdings"("securityId");
CREATE INDEX "holding_trades_holdingId_date_idx" ON "holding_trades"("holdingId", "date");
CREATE UNIQUE INDEX "holding_trades_cashTransactionId_key" ON "holding_trades"("cashTransactionId");
CREATE INDEX "recurring_charges_nextDate_idx" ON "recurring_charges"("nextDate");
CREATE INDEX "mail_receipts_mailbox_uidValidity_retryAt_idx" ON "mail_receipts"("mailbox", "uidValidity", "retryAt");
COMMIT;
