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
INSERT INTO _prisma_migrations VALUES('c5453a9f-5e12-4490-9168-f84c197f7c93','03c2a6a9249d7c2e4cdeac40b73e63c3709d92015660932b50eddd2e429d60f6',1797933065252,'20261222000000_m1',NULL,NULL,1797933065248,1);
INSERT INTO _prisma_migrations VALUES('6cd1a66e-ff39-47e7-bff6-69430b3b9115','338fff6ac0b07893a54be941926ef46576b652e463094d74f360dae320f4c05e',1797933065257,'20261223010000_m2_metrics',NULL,NULL,1797933065253,1);
INSERT INTO _prisma_migrations VALUES('a0a447b5-d6f2-49b5-8c0e-493231ca16ce','2b05623e774679e9a7677b0fd236e84012e1e614a90bb83a8564986b6a286f15',1797933065259,'20261223020000_m3_matching',NULL,NULL,1797933065257,1);
INSERT INTO _prisma_migrations VALUES('f7ee531d-b293-4b90-8fd6-78aeeddaa3e5','3f7df42b8e9d3a563313e475513f6290d8a3fb23fb9ab2c47b2e31a8b1fc4084',1797933065261,'20261223030000_m4_investments',NULL,NULL,1797933065259,1);
INSERT INTO _prisma_migrations VALUES('7c7d070a-428d-4631-9584-a85cfdaab749','25bba382cf964ebe2d1ec7ae7bbc5ad18a6611474821ae3c8aee0b1c32819116',1797933065265,'20261223040000_m5_jobs',NULL,NULL,1797933065261,1);
INSERT INTO _prisma_migrations VALUES('d526dcea-d964-4afa-90f1-0dc7bf29f0f7','a7248777d4c2a38000bc6979294db857249def0efd7f47d57d9fb2a392395d65',1797933065265,'20261223050000_merchant_ai',NULL,NULL,1797933065265,1);
INSERT INTO _prisma_migrations VALUES('2d4f668a-e126-4cd6-ac16-34e6e6ac1018','7c25103212fad6d7a1105b1248847951d9b0c98ab54f6c0408d3c0d69a1903fb',1797933065266,'20261223060000_card_matching',NULL,NULL,1797933065266,1);
CREATE TABLE IF NOT EXISTS "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto'
, "dashboardGroup" TEXT, "institution" TEXT, "last4" TEXT, "currency" TEXT NOT NULL DEFAULT 'CNY', "repaymentDay" INTEGER);
INSERT INTO accounts VALUES('in-transit','在途资金','clearing','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('alipay-fund','余额宝','fund','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('bank:招商银行:5500','招商银行 5500','bank','auto',NULL,NULL,NULL,'CNY',NULL);
CREATE TABLE IF NOT EXISTS "import_batches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "error" TEXT,
    "coverage" TEXT
);
INSERT INTO import_batches VALUES('7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','a.csv','completed','2026-12-22T09:51:05.957+00:00','2026-12-22T09:51:06.097+00:00',NULL,'[{"hash":"7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a","source":"alipay","parsed":7,"skipped":0,"rejected":0,"headerTotal":7,"coverageNote":null}]');
INSERT INTO import_batches VALUES('53d4f0e6a7f4da4bf40ce37cb25dabbfc0700b100dc5f6ca6799c60f8a743fe8','b.pdf','completed','2026-12-22T09:51:06.108+00:00','2026-12-22T09:51:06.286+00:00',NULL,'[{"hash":"53d4f0e6a7f4da4bf40ce37cb25dabbfc0700b100dc5f6ca6799c60f8a743fe8","source":"cmb_debit","parsed":1,"skipped":0,"rejected":0,"headerTotal":null,"coverageNote":null}]');
CREATE TABLE IF NOT EXISTS "source_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceAccount" TEXT NOT NULL,
    "providerId" TEXT,
    "contentHash" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL
);
INSERT INTO source_records VALUES('511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2','alipay','alipay','7777777777777777777777777771','511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2',1);
INSERT INTO source_records VALUES('2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','alipay','alipay','7777777777777777777777777772','2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b',1);
INSERT INTO source_records VALUES('2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709','alipay','alipay','7777777777777777777777777773','2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709',1);
INSERT INTO source_records VALUES('c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901','alipay','alipay','7777777777777777777777777773_1','c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901',1);
INSERT INTO source_records VALUES('191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7','alipay','alipay','7777777777777777777777777774','191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7',1);
INSERT INTO source_records VALUES('5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976','alipay','alipay','7777777777777777777777777775','5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976',1);
INSERT INTO source_records VALUES('8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea','alipay','alipay','7777777777777777777777777776','8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea',1);
INSERT INTO source_records VALUES('124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185','cmb_debit','cmb_debit:5500','9690fcde20492cc6a96e012c4f87d06affbf187c52b268ecc54523bba33e8602','124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185',1);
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
INSERT INTO observations VALUES('116d5401236f31759929a23561123a9c054b78e04d864136494bcd4e57648b27','511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','2026-05-01 12:00:00','交易成功','{"date":"2026-01-05 10:00:00","type":"投资理财","status":"交易成功","providerId":"7777777777777777777777777771","originalId":"","fee":0,"cents":20000,"merchantRef":"","method":"余额宝","counterparty":"合成基金销售","description":"蚂蚁财富-合成甲混合A-买入","direction":"不计收支"}');
INSERT INTO observations VALUES('35e9012951f01e0f5afaeae8ea798307bea9435da755ed24a1e3050c2737e5b1','2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','2026-05-01 12:00:00','交易成功','{"date":"2026-03-06 14:00:00","type":"投资理财","status":"交易成功","providerId":"7777777777777777777777777772","originalId":"","fee":0,"cents":10015,"merchantRef":"","method":"招商银行储蓄卡(5500)","counterparty":"合成基金销售","description":"蚂蚁财富-合成乙混合A-买入","direction":"不计收支"}');
INSERT INTO observations VALUES('8b92210b95812453dc143090fe79d4697f3ee242b1f35360295818a055bc6736','2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','2026-05-01 12:00:00','交易成功','{"date":"2026-03-09 16:00:00","type":"投资理财","status":"交易成功","providerId":"7777777777777777777777777773","originalId":"","fee":0,"cents":10015,"merchantRef":"","method":"余额宝","counterparty":"合成基金销售","description":"蚂蚁财富-合成乙混合A-买入","direction":"不计收支"}');
INSERT INTO observations VALUES('7ee09f101f41d67130816b96331796c0c26f8addbbb5fcbe3a109e2479e5b67d','c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','2026-05-01 12:00:00','退款成功','{"date":"2026-03-10 16:00:00","type":"退款","status":"退款成功","providerId":"7777777777777777777777777773_1","originalId":"","fee":0,"cents":10015,"merchantRef":"","method":"","counterparty":"合成基金销售","description":"退款-合成","direction":"不计收支"}');
INSERT INTO observations VALUES('fbeac290a13ee32b7d1455a2aee3ae1dae75bffbf5185342cf96ffec5c574f37','191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','2026-05-01 12:00:00','交易成功','{"date":"2026-02-03 08:00:00","type":"投资理财","status":"交易成功","providerId":"7777777777777777777777777774","originalId":"","fee":0,"cents":1200,"merchantRef":"","method":"余额宝","counterparty":"合成基金销售","description":"蚂蚁财富-合成甲混合A-现金分红至余额宝","direction":"不计收支"}');
INSERT INTO observations VALUES('06f28b947b0ae71b93ea07d1f36166b5b49830631d26d211d50939fd0e024bdf','5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','2026-05-01 12:00:00','交易成功','{"date":"2026-03-03 08:00:00","type":"投资理财","status":"交易成功","providerId":"7777777777777777777777777775","originalId":"","fee":0,"cents":1800,"merchantRef":"","method":"余额宝","counterparty":"合成基金销售","description":"蚂蚁财富-合成甲混合A-现金分红至余额宝","direction":"不计收支"}');
INSERT INTO observations VALUES('c09c573e041ca8b8f37ac62c10e3b64442c86afb80ddfcae4382a801a6476e6e','8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','7fd566d5662a4e7965699e969487e7d151b3fa5b0429b28a60e52e072cb7ec9a','2026-05-01 12:00:00','交易成功','{"date":"2026-04-15 08:00:00","type":"投资理财","status":"交易成功","providerId":"7777777777777777777777777776","originalId":"","fee":0,"cents":5500,"merchantRef":"","method":"余额宝","counterparty":"合成基金销售","description":"合成旧名-卖出至余额宝","direction":"不计收支"}');
INSERT INTO observations VALUES('4ced6da091bc439bd7c356cc79d4ded6d267517cfa3e98aeb0144bd66b443d39','124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185','53d4f0e6a7f4da4bf40ce37cb25dabbfc0700b100dc5f6ca6799c60f8a743fe8','53d4f0e6a7f4da4bf40ce37cb25dabbfc0700b100dc5f6ca6799c60f8a743fe8','2026-03-07','posted','{"providerId":"9690fcde20492cc6a96e012c4f87d06affbf187c52b268ecc54523bba33e8602","originalId":"","merchantRef":"","date":"2026-03-07","type":"快捷支付","status":"posted","method":"5500","counterparty":"示例基金销售有限公司","description":"快捷支付","direction":"支出","cents":10015,"fee":0,"private":false}');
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
INSERT INTO transactions VALUES('191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7','191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7','transfer','posted','fund_in_transit','2026-02-03 08:00:00',1200,'CNY',NULL,NULL,'合成基金销售','蚂蚁财富-合成甲混合A-现金分红至余额宝','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','transfer','posted','fund_in_transit','2026-03-06 14:00:00',10015,'CNY',NULL,NULL,'合成基金销售','蚂蚁财富-合成乙混合A-买入','投资理财',NULL,NULL,NULL,1);
INSERT INTO transactions VALUES('2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709','2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709','transfer','posted','fund_in_transit','2026-03-09 16:00:00',10015,'CNY',NULL,NULL,'合成基金销售','蚂蚁财富-合成乙混合A-买入','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2','511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2','transfer','posted','fund_in_transit','2026-01-05 10:00:00',20000,'CNY',NULL,NULL,'合成基金销售','蚂蚁财富-合成甲混合A-买入','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976','5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976','transfer','posted','fund_in_transit','2026-03-03 08:00:00',1800,'CNY',NULL,NULL,'合成基金销售','蚂蚁财富-合成甲混合A-现金分红至余额宝','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea','8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea','transfer','posted','fund_in_transit','2026-04-15 08:00:00',5500,'CNY',NULL,NULL,'合成基金销售','合成旧名-卖出至余额宝','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901','c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901','transfer','posted','fund_in_transit','2026-03-10 16:00:00',10015,'CNY',NULL,NULL,'合成基金销售','退款-合成','投资理财',NULL,NULL,'2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709',0);
INSERT INTO transactions VALUES('124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185','124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185','transfer','posted','fund_in_transit','2026-03-07',10015,'CNY',NULL,NULL,'示例基金销售有限公司','快捷支付','投资理财',NULL,'2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b',NULL,1);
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
INSERT INTO postings VALUES('cmxyixch60000h1zyqbc5ewuu','191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7','in-transit',-1200,'CNY','2026-02-03 08:00:00');
INSERT INTO postings VALUES('cmxyixch60001h1zyc0zn3ady','191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7','alipay-fund',1200,'CNY','2026-02-03 08:00:00');
INSERT INTO postings VALUES('cmxyixch60002h1zyqbe0qhly','2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','bank:招商银行:5500',-10015,'CNY','2026-03-07');
INSERT INTO postings VALUES('cmxyixch60003h1zyopspiuz2','2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','in-transit',10015,'CNY','2026-03-06 14:00:00');
INSERT INTO postings VALUES('cmxyixch60004h1zyhut9p5dv','2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709','alipay-fund',-10015,'CNY','2026-03-09 16:00:00');
INSERT INTO postings VALUES('cmxyixch60005h1zyk3r9xdq3','2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709','in-transit',10015,'CNY','2026-03-09 16:00:00');
INSERT INTO postings VALUES('cmxyixch60006h1zyctltm4hb','511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2','alipay-fund',-20000,'CNY','2026-01-05 10:00:00');
INSERT INTO postings VALUES('cmxyixch60007h1zy75bambzv','511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2','in-transit',20000,'CNY','2026-01-05 10:00:00');
INSERT INTO postings VALUES('cmxyixch60008h1zys89e28ez','5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976','in-transit',-1800,'CNY','2026-03-03 08:00:00');
INSERT INTO postings VALUES('cmxyixch60009h1zy1m6ig0iz','5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976','alipay-fund',1800,'CNY','2026-03-03 08:00:00');
INSERT INTO postings VALUES('cmxyixch6000ah1zy511nxo9m','8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea','in-transit',-5500,'CNY','2026-04-15 08:00:00');
INSERT INTO postings VALUES('cmxyixch6000bh1zyep5b1tnn','8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea','alipay-fund',5500,'CNY','2026-04-15 08:00:00');
INSERT INTO postings VALUES('cmxyixch6000ch1zyralqjrqe','c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901','in-transit',-10015,'CNY','2026-03-10 16:00:00');
INSERT INTO postings VALUES('cmxyixch6000dh1zye6bcyg75','c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901','alipay-fund',10015,'CNY','2026-03-10 16:00:00');
INSERT INTO postings VALUES('cmxyixcmg000eh1zyeawywlim','124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185','bank:招商银行:5500',-10015,'CNY','2026-03-07');
INSERT INTO postings VALUES('cmxyixcmg000fh1zy98pqo1pe','124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185','in-transit',10015,'CNY','2026-03-07');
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
INSERT INTO balance_snapshots VALUES('statement:8b020b004f3cf515758136d5660c2000777193e59dc07138ca4812d8c61e2bff','bank:招商银行:5500','2026-03-06 23:59:59.999',1000000,NULL,0);
INSERT INTO balance_snapshots VALUES('statement:d11fc3c0700b722bdb96e517dcfe9e4e73d6ff8aa3719386c65c18a56ea4eb83','bank:招商银行:5500','2026-03-07 23:59:59.999',989985,NULL,0);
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
INSERT INTO classifications VALUES('191f5ccd598de92ef7ad212de33d2a55663b18a3626aa3eb78257ab3b25d1df7','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('2fa55045223d39225e3f0b229819dad6e34a9c1e29a0aff72be5f56eeac56709','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('511c4d0f7cc0d051976b8ad7042055742ff01dc9e872c31443e701de38c9fbb2','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('5f9052da4239229f257970ccfd7a44508d471b57786fc0124a93215735b60976','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('8fcae2564993b195ca4f857909296c8d09e1a2844b4abda90eb261b579977dea','transfer','provider',NULL,NULL,'transfer');
INSERT INTO classifications VALUES('c33d2941936b5adec91819f533ad76a9fb857c0ac6469790732d5373b1ad3901','transfer','provider',NULL,NULL,'transfer');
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
INSERT INTO match_decisions VALUES('55392488eb00c40f39686c23227e70730fb995a823ede365a57d21d45407b62f','2776dfe7d27d68503455d09303a489338296a738af12446d6fffc8d19f107b4b','124b09df93d0f22082a2ae96207e3aceb2afa93f9b6752e272c8580275501185','auto','{"before":{},"after":{},"legs":[{"id":"cmxyixch60002h1zyqbe0qhly","before":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-03-06 14:00:00"},"after":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-03-07"}}],"added":[],"witness":"cmxyixch60002h1zyqbe0qhly"}');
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
