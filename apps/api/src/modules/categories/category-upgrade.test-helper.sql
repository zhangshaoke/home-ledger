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
INSERT INTO _prisma_migrations VALUES('fcf7eb0c-d4dd-43f7-8643-f589e6019b19','03c2a6a9249d7c2e4cdeac40b73e63c3709d92015660932b50eddd2e429d60f6',1797935064090,'20261222000000_m1',NULL,NULL,1797935064085,1);
INSERT INTO _prisma_migrations VALUES('4cf4ee08-99ce-4cc5-92c5-4d98eaf770eb','338fff6ac0b07893a54be941926ef46576b652e463094d74f360dae320f4c05e',1797935064094,'20261223010000_m2_metrics',NULL,NULL,1797935064090,1);
INSERT INTO _prisma_migrations VALUES('39aef332-6487-4f3d-b46c-9855ab4f89a8','2b05623e774679e9a7677b0fd236e84012e1e614a90bb83a8564986b6a286f15',1797935064096,'20261223020000_m3_matching',NULL,NULL,1797935064095,1);
INSERT INTO _prisma_migrations VALUES('f3465695-7d00-4c1a-b2c1-2215272ece71','3f7df42b8e9d3a563313e475513f6290d8a3fb23fb9ab2c47b2e31a8b1fc4084',1797935064098,'20261223030000_m4_investments',NULL,NULL,1797935064096,1);
INSERT INTO _prisma_migrations VALUES('f5121686-d4f2-4a40-b295-01ad6607e4f9','25bba382cf964ebe2d1ec7ae7bbc5ad18a6611474821ae3c8aee0b1c32819116',1797935064101,'20261223040000_m5_jobs',NULL,NULL,1797935064098,1);
INSERT INTO _prisma_migrations VALUES('803404d5-d13e-4284-a4c4-53590683edf7','a7248777d4c2a38000bc6979294db857249def0efd7f47d57d9fb2a392395d65',1797935064102,'20261223050000_merchant_ai',NULL,NULL,1797935064101,1);
INSERT INTO _prisma_migrations VALUES('8589c6e9-2287-4014-bf86-fe1e01c405a7','7c25103212fad6d7a1105b1248847951d9b0c98ab54f6c0408d3c0d69a1903fb',1797935064103,'20261223060000_card_matching',NULL,NULL,1797935064102,1);
INSERT INTO _prisma_migrations VALUES('5c5af3f8-d61d-457c-8c8d-cf0e0dba542f','73db128870cd875b61e72c3389195ea57f83e137520c1c8307fc7895cd034475',1797935064103,'20261223070000_wallet_moves',NULL,NULL,1797935064103,1);
INSERT INTO _prisma_migrations VALUES('5205ee16-f910-46a8-a17d-f18a2b3ad28c','592dc86e8e6f064013d261081030904e2b1e3fa38d16d8c5726a0128fd9f1f85',1797935064105,'20261223080000_fund_holdings',NULL,NULL,1797935064103,1);
CREATE TABLE IF NOT EXISTS "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto'
, "dashboardGroup" TEXT, "institution" TEXT, "last4" TEXT, "currency" TEXT NOT NULL DEFAULT 'CNY', "repaymentDay" INTEGER);
INSERT INTO accounts VALUES('wechat-balance','微信零钱','wallet','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('alipay-balance','支付宝余额','wallet','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('bank:招商银行:8848','招商银行信用卡 8848','liability','auto',NULL,NULL,NULL,'CNY',NULL);
CREATE TABLE IF NOT EXISTS "import_batches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "error" TEXT,
    "coverage" TEXT
);
INSERT INTO import_batches VALUES('b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','wechat.csv','completed','2026-12-22T10:24:24.338+00:00','2026-12-22T10:24:24.376+00:00',NULL,'[{"hash":"b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba","source":"wechat","parsed":21,"skipped":0,"rejected":0,"headerTotal":21,"coverageNote":null}]');
INSERT INTO import_batches VALUES('adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','alipay.csv','completed','2026-12-22T10:24:24.386+00:00','2026-12-22T10:24:24.393+00:00',NULL,'[{"hash":"adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc","source":"alipay","parsed":6,"skipped":0,"rejected":0,"headerTotal":6,"coverageNote":null}]');
INSERT INTO import_batches VALUES('d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','card.eml','completed','2026-12-22T10:24:24.400+00:00','2026-12-22T10:24:24.412+00:00',NULL,'[{"hash":"d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d","source":"cmb_credit","parsed":5,"skipped":0,"rejected":0,"headerTotal":null,"coverageNote":"CMB account summary not printed"}]');
CREATE TABLE IF NOT EXISTS "source_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceAccount" TEXT NOT NULL,
    "providerId" TEXT,
    "contentHash" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL
);
INSERT INTO source_records VALUES('6d52a4cc4744f28dac79b2a839afe1dd70d701450b87573238d15fa1c83cb5c8','wechat','wechat','wx1','6d52a4cc4744f28dac79b2a839afe1dd70d701450b87573238d15fa1c83cb5c8',1);
INSERT INTO source_records VALUES('9f5671c7a4752598c7c35e3ab06595dd8e0822670d91b8bc66c371f8fbd638aa','wechat','wechat','wx2','9f5671c7a4752598c7c35e3ab06595dd8e0822670d91b8bc66c371f8fbd638aa',1);
INSERT INTO source_records VALUES('d03760c1a496f1d6b3672e266f2424bdd2924d026effceb3308c5ed08e19f0d8','wechat','wechat','wx3','d03760c1a496f1d6b3672e266f2424bdd2924d026effceb3308c5ed08e19f0d8',1);
INSERT INTO source_records VALUES('16769152d4f9a59c4b40d52d0d4c00bf308d9ac112a6eb5b32171b941f5446cc','wechat','wechat','wx4','16769152d4f9a59c4b40d52d0d4c00bf308d9ac112a6eb5b32171b941f5446cc',1);
INSERT INTO source_records VALUES('65e6f7cf4f5eb5225cb5892ff2a116cd5ba6ee3edf549163e740e91a20e986a0','wechat','wechat','wx5','65e6f7cf4f5eb5225cb5892ff2a116cd5ba6ee3edf549163e740e91a20e986a0',1);
INSERT INTO source_records VALUES('b2e1cfbf63545c26f38803d7b4880f8ea314685b56a34e3806b75371d1c24ffc','wechat','wechat','wx6','b2e1cfbf63545c26f38803d7b4880f8ea314685b56a34e3806b75371d1c24ffc',1);
INSERT INTO source_records VALUES('6e4cd8e2bc79ecb61f213acb923a179f0e47e8aeecdaed5d6a92aa2d5749962c','wechat','wechat','wx7','6e4cd8e2bc79ecb61f213acb923a179f0e47e8aeecdaed5d6a92aa2d5749962c',1);
INSERT INTO source_records VALUES('512f4c7c3a76f2056603895d525145106788a01c3b63bb68376910378b2b0030','wechat','wechat','wx8','512f4c7c3a76f2056603895d525145106788a01c3b63bb68376910378b2b0030',1);
INSERT INTO source_records VALUES('352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4','wechat','wechat','wx9','352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4',1);
INSERT INTO source_records VALUES('b00d8ed09c98c8c7d03dbfa69df7c9f5e7bde239dca010d6d81e838111174276','wechat','wechat','wx10','b00d8ed09c98c8c7d03dbfa69df7c9f5e7bde239dca010d6d81e838111174276',1);
INSERT INTO source_records VALUES('28d4eb005e48a8e93e09f5bdac9bff0ef2275fb130fdba62ebd296510cd0028d','wechat','wechat','wx11','28d4eb005e48a8e93e09f5bdac9bff0ef2275fb130fdba62ebd296510cd0028d',1);
INSERT INTO source_records VALUES('d57e2e6b0607a8f3ffce9903fb578547d85a7b942ef7108e231cb159dd369ef7','wechat','wechat','wx12','d57e2e6b0607a8f3ffce9903fb578547d85a7b942ef7108e231cb159dd369ef7',1);
INSERT INTO source_records VALUES('bd0f2b67f542bcf0d967517731b78be82250d68f379d858644c044557c9422c5','wechat','wechat','wx13','bd0f2b67f542bcf0d967517731b78be82250d68f379d858644c044557c9422c5',1);
INSERT INTO source_records VALUES('d485f5710dcd80d3a81befece3228a412c9c53469c42dfadf7295f961fabe9a2','wechat','wechat','wx14','d485f5710dcd80d3a81befece3228a412c9c53469c42dfadf7295f961fabe9a2',1);
INSERT INTO source_records VALUES('2289faae8c7de98a0797529ffc2a4dc49d2f801a056353aa21a234f099e3a5e4','wechat','wechat','wx15','2289faae8c7de98a0797529ffc2a4dc49d2f801a056353aa21a234f099e3a5e4',1);
INSERT INTO source_records VALUES('3ac75fa5754b73e924e2e102ef1090f722634e17ac77fcb05d7b8b3d3e3e901c','wechat','wechat','wx16','3ac75fa5754b73e924e2e102ef1090f722634e17ac77fcb05d7b8b3d3e3e901c',1);
INSERT INTO source_records VALUES('0469e5f2fb123e674255be2d736358f711060bd68ba35f478599254d888d4f29','wechat','wechat','wx17','0469e5f2fb123e674255be2d736358f711060bd68ba35f478599254d888d4f29',1);
INSERT INTO source_records VALUES('c70432d6ac53333909a565ac578675dbd298eb5be1429a2942cc629ff95f7524','wechat','wechat','wx18','c70432d6ac53333909a565ac578675dbd298eb5be1429a2942cc629ff95f7524',1);
INSERT INTO source_records VALUES('453debc3501fb8f26d7e62792d91f4900ce032ad1a23331dfc18c867bf769c35','wechat','wechat','wx19','453debc3501fb8f26d7e62792d91f4900ce032ad1a23331dfc18c867bf769c35',1);
INSERT INTO source_records VALUES('2e531b1c29f8e7c82bbbf936a0d695fd44f15c9879cb1b7a613f8574caa96ea7','wechat','wechat','wx20','2e531b1c29f8e7c82bbbf936a0d695fd44f15c9879cb1b7a613f8574caa96ea7',1);
INSERT INTO source_records VALUES('666020f76b63a0447ffd95da85af2e3eac0b37a4e8a77f3583047d514f650813','wechat','wechat','wx21','666020f76b63a0447ffd95da85af2e3eac0b37a4e8a77f3583047d514f650813',1);
INSERT INTO source_records VALUES('d766569be37a6b5f0ab7731c1c04fa36d561c549f713ae03ae7dbb0aca3eb1ad','alipay','alipay','ali22','d766569be37a6b5f0ab7731c1c04fa36d561c549f713ae03ae7dbb0aca3eb1ad',1);
INSERT INTO source_records VALUES('761f7433a83724ece9e38f900d8df220375eb3b4825430d6f343b648beae1de4','alipay','alipay','ali23','761f7433a83724ece9e38f900d8df220375eb3b4825430d6f343b648beae1de4',1);
INSERT INTO source_records VALUES('1408b575d34f608d330b01891cd42fa3876a39f0f81ab1f4645b989ae344fd1b','alipay','alipay','ali24','1408b575d34f608d330b01891cd42fa3876a39f0f81ab1f4645b989ae344fd1b',1);
INSERT INTO source_records VALUES('dcbcfff6b116ecad9c9f5c6e8ba6477f3e8221a00742bb18fc6a5a58fb717d63','alipay','alipay','ali25','dcbcfff6b116ecad9c9f5c6e8ba6477f3e8221a00742bb18fc6a5a58fb717d63',1);
INSERT INTO source_records VALUES('4c5f095be8a41d91cd723ac6cbeb9b2329c99ac8e96c87495f68e07dd835f211','alipay','alipay','ali26','4c5f095be8a41d91cd723ac6cbeb9b2329c99ac8e96c87495f68e07dd835f211',1);
INSERT INTO source_records VALUES('878c9524d5ea700d9bd57085de243aa5dc90f8565d952eaabbd2cc7351159030','alipay','alipay','ali27','878c9524d5ea700d9bd57085de243aa5dc90f8565d952eaabbd2cc7351159030',1);
INSERT INTO source_records VALUES('6469e1d7860f4c112676b0b1f80ac95b8c2d64594d1631316667cc9dc580c29f','cmb_credit','cmb_credit:CNY:8848',NULL,'5adffe172b7854d98406da46bb19eef4f69d1809ed1f14e582a41772fab120fe',1);
INSERT INTO source_records VALUES('ac97ce237a707b01135ac2c826672624c4392c53d62c798b434b61c5bdf81e7d','cmb_credit','cmb_credit:CNY:8848',NULL,'93892bffb11d543bd81e7e4812addb2a2c2c1fa652f1fb1c8942f03fa579fe19',1);
INSERT INTO source_records VALUES('0028c46b82655b8f1035a508efb57845fc1b0dfa508d475fc737c447e9da2f62','cmb_credit','cmb_credit:CNY:8848',NULL,'35c2d1711d2a9d195765b5e805c372f68d5cbe024518635b8da960090286cde8',1);
INSERT INTO source_records VALUES('a9cbf4324c4e1b43bd2a5f3def3c2a9f19c823621e88de383705eb59fc2342b9','cmb_credit','cmb_credit:CNY:8848',NULL,'b88ba8bc3948ecb7b91197e79c5185e4f729ca36a559b5386eafb92dfb70eb45',1);
INSERT INTO source_records VALUES('9a5c26f50d7b09c1cb7a526ec4e7ff8dd6dd5ad0b09776fecfdc4e7d5329dcaf','cmb_credit','cmb_credit:CNY:8848',NULL,'fd3e82815516dd4c3defd613c7eedf92d74850ce8b64f32f725205ce99d9fabc',1);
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
INSERT INTO observations VALUES('1d6a495255d296792bbeb8c60bfcb79d67b0858a5beb7d91547ee86d1b3153bf','6d52a4cc4744f28dac79b2a839afe1dd70d701450b87573238d15fa1c83cb5c8','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-01 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx1","originalId":"","fee":0,"cents":1100,"merchantRef":"","method":"零钱","counterparty":"合成会员商店旗舰店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('c65f9e32683f6a8d9030f1603851e21f0c75aa6b06c0424a7de7263a0f02a2de','9f5671c7a4752598c7c35e3ab06595dd8e0822670d91b8bc66c371f8fbd638aa','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-02 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx2","originalId":"","fee":0,"cents":1200,"merchantRef":"","method":"零钱","counterparty":"合成平台商户","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('0c9de043631de67d8acdc303ce6e89e86985ebb66d8c0be043836b433b37b347','d03760c1a496f1d6b3672e266f2424bdd2924d026effceb3308c5ed08e19f0d8','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-03 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx3","originalId":"","fee":0,"cents":1300,"merchantRef":"","method":"零钱","counterparty":"合成北高峰观光","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('3702ec006d428ed83e2ad5ee9658baa6abc72c642842249503968f46cb885e57','16769152d4f9a59c4b40d52d0d4c00bf308d9ac112a6eb5b32171b941f5446cc','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-04 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx4","originalId":"","fee":0,"cents":1400,"merchantRef":"","method":"零钱","counterparty":"合成户外旗舰店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('e5b95080b727ef04bc0c72b805c241e76e8c430984bd31c50b45a89a10339339','65e6f7cf4f5eb5225cb5892ff2a116cd5ba6ee3edf549163e740e91a20e986a0','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-05 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx5","originalId":"","fee":0,"cents":1500,"merchantRef":"","method":"零钱","counterparty":"合成无名公司","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('bcde5ce5d63550939d375156227f8d6733ce5d394c72080dfb58f095ba9e4d39','b2e1cfbf63545c26f38803d7b4880f8ea314685b56a34e3806b75371d1c24ffc','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-06 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx6","originalId":"","fee":0,"cents":1600,"merchantRef":"","method":"零钱","counterparty":"合成平台商户","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('f50ec52bf4ae1d376ab8cf30da42f2144c214f8bbcd34a9285ea10bde851c9c5','6e4cd8e2bc79ecb61f213acb923a179f0e47e8aeecdaed5d6a92aa2d5749962c','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-07 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx7","originalId":"","fee":0,"cents":1700,"merchantRef":"","method":"零钱","counterparty":"合成确定商户","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('eef4eb10b3b904b5bed0d2db9e3c07f8ac5a8b7add947f21bde1bc7ba44f34db','512f4c7c3a76f2056603895d525145106788a01c3b63bb68376910378b2b0030','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-08 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx8","originalId":"","fee":0,"cents":1800,"merchantRef":"","method":"零钱","counterparty":"合成规则店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('8ab59fcf9f27e2c38b6fc7102fcac30c646695095b8f70ed72c44ed60f2e9bd8','352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-09 12:00:00","type":"商户消费","status":"支付成功","providerId":"wx9","originalId":"","fee":0,"cents":1900,"merchantRef":"","method":"零钱","counterparty":"合成修改店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('9bd4e4694494bae1a50e90229d4dbd6ebb660262d083c4774e36c998253cd19b','b00d8ed09c98c8c7d03dbfa69df7c9f5e7bde239dca010d6d81e838111174276','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','对方已收钱','{"date":"2026-01-10 12:00:00","type":"转账","status":"对方已收钱","providerId":"wx10","originalId":"","fee":0,"cents":2000,"merchantRef":"","method":"零钱","counterparty":"赵合成","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('de01557f7608e5135ae8fd24a625ff8d0ac9dca9585bc5951e9ce5fe9f1186e4','28d4eb005e48a8e93e09f5bdac9bff0ef2275fb130fdba62ebd296510cd0028d','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','对方已收钱','{"date":"2026-01-11 12:00:00","type":"转账","status":"对方已收钱","providerId":"wx11","originalId":"","fee":0,"cents":2100,"merchantRef":"","method":"零钱","counterparty":"钱合成","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('b32a730928d18fc2546524c9dc7ecd97c014fbc52c46ced4c66b66d7ccd9f3e3','d57e2e6b0607a8f3ffce9903fb578547d85a7b942ef7108e231cb159dd369ef7','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','对方已收钱','{"date":"2026-01-12 12:00:00","type":"转账","status":"对方已收钱","providerId":"wx12","originalId":"","fee":0,"cents":2200,"merchantRef":"","method":"零钱","counterparty":"孙合成","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('bd513ee2430d3b5714b47e6a4c44d3b402d7f9e0778aa90d11907ed005e1d4df','bd0f2b67f542bcf0d967517731b78be82250d68f379d858644c044557c9422c5','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','对方已收钱','{"date":"2026-01-13 12:00:00","type":"转账","status":"对方已收钱","providerId":"wx13","originalId":"","fee":0,"cents":2300,"merchantRef":"","method":"零钱","counterparty":"李合成","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('d3eca3e5883bbd20ddee489bbf16c2e9989e81147c8213f518d604a4fd8865b5','d485f5710dcd80d3a81befece3228a412c9c53469c42dfadf7295f961fabe9a2','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','对方已收钱','{"date":"2026-01-14 12:00:00","type":"转账","status":"对方已收钱","providerId":"wx14","originalId":"","fee":0,"cents":2400,"merchantRef":"","method":"零钱","counterparty":"周合成","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('2b23f77d3b5f4dead69f1c4b198e2c450d827ea5d0e2b525ccdc26b654206ef3','2289faae8c7de98a0797529ffc2a4dc49d2f801a056353aa21a234f099e3a5e4','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','已转账','{"date":"2026-01-15 12:00:00","type":"扫二维码付款","status":"已转账","providerId":"wx15","originalId":"","fee":0,"cents":2500,"merchantRef":"","method":"零钱","counterparty":"赵合成","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('379dc81f41c0324848f91f33eb38914f46c279c7abe9680a397983face8fc165','3ac75fa5754b73e924e2e102ef1090f722634e17ac77fcb05d7b8b3d3e3e901c','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','支付成功','{"date":"2026-01-16 12:00:00","type":"微信红包（单发）","status":"支付成功","providerId":"wx16","originalId":"","fee":0,"cents":2600,"merchantRef":"","method":"零钱","counterparty":"吴合成","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('66149d1e018429b88b803f1fc034619eadda570113880906dabbd255aa7f042e','0469e5f2fb123e674255be2d736358f711060bd68ba35f478599254d888d4f29','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','已转账','{"date":"2026-01-17 12:00:00","type":"扫二维码付款","status":"已转账","providerId":"wx17","originalId":"","fee":0,"cents":2700,"merchantRef":"","method":"零钱","counterparty":"合成蜜蜂软件-setapp","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('978dbf95c9c90d49c31b9876dbe3f310ad363d7fce7b3c53b030ffee1f9f6a6c','c70432d6ac53333909a565ac578675dbd298eb5be1429a2942cc629ff95f7524','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','已转账','{"date":"2026-01-18 12:00:00","type":"扫二维码付款","status":"已转账","providerId":"wx18","originalId":"","fee":0,"cents":2800,"merchantRef":"","method":"零钱","counterparty":"合成老街烧烤","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('83f5fe1eeec7fa2fb7a7f726675ee8e12066519e763a068ebdc45acc2dd6e1f5','453debc3501fb8f26d7e62792d91f4900ce032ad1a23331dfc18c867bf769c35','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','对方已收钱','{"date":"2026-01-19 12:00:00","type":"转账","status":"对方已收钱","providerId":"wx19","originalId":"","fee":0,"cents":2900,"merchantRef":"","method":"零钱","counterparty":"合成社区超市","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('ed8c1434398ed977ba5e7d9713b0386aac24eca6589c8bc4c3a0f4ae2913e1d0','2e531b1c29f8e7c82bbbf936a0d695fd44f15c9879cb1b7a613f8574caa96ea7','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','已存入零钱','{"date":"2026-01-20 12:00:00","type":"转账","status":"已存入零钱","providerId":"wx20","originalId":"","fee":0,"cents":3000,"merchantRef":"","method":"零钱","counterparty":"郑合成","description":"合成商品","direction":"收入"}');
INSERT INTO observations VALUES('52ff431c3508f80176ce38cc0ede1481ad6a26ccfb0348938c790f31e705bc5b','666020f76b63a0447ffd95da85af2e3eac0b37a4e8a77f3583047d514f650813','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','b6b795dd72fb373f396f81c18f20096f537fde9c5b34043d6fa35263b71fdbba','2026-02-01 12:00:00','已存入零钱','{"date":"2026-01-21 12:00:00","type":"转账","status":"已存入零钱","providerId":"wx21","originalId":"","fee":0,"cents":3100,"merchantRef":"","method":"零钱","counterparty":"王合成","description":"合成商品","direction":"收入"}');
INSERT INTO observations VALUES('397b50ffa419cbc7cc5d7a86f352252f71b438e49e5185ff914b4218f3cc1c6a','d766569be37a6b5f0ab7731c1c04fa36d561c549f713ae03ae7dbb0aca3eb1ad','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','2026-02-01 12:00:00','交易成功','{"date":"2026-01-22 13:00:00","type":"日用百货","status":"交易成功","providerId":"ali22","originalId":"","fee":0,"cents":3200,"merchantRef":"","method":"账户余额","counterparty":"合成商城平台商户","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('b07a7c1c3b8c329bdaa307dcd5044fe52fa3a4187da9c6a7473977505704adbc','761f7433a83724ece9e38f900d8df220375eb3b4825430d6f343b648beae1de4','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','2026-02-01 12:00:00','交易成功','{"date":"2026-01-23 13:00:00","type":"日用百货","status":"交易成功","providerId":"ali23","originalId":"","fee":0,"cents":3300,"merchantRef":"","method":"账户余额","counterparty":"合成商城平台商户","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('336252e50073455a3e6eef6c8d2c6fcf96add04050f68f195628f9518491c6ff','1408b575d34f608d330b01891cd42fa3876a39f0f81ab1f4645b989ae344fd1b','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','2026-02-01 12:00:00','交易成功','{"date":"2026-01-24 13:00:00","type":"餐饮美食","status":"交易成功","providerId":"ali24","originalId":"","fee":0,"cents":3400,"merchantRef":"","method":"账户余额","counterparty":"合成餐桌小馆","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('de00b0348f9652011efa5f015654d8a3937d2b6c71eb3a74d6f2f1c4a420a580','dcbcfff6b116ecad9c9f5c6e8ba6477f3e8221a00742bb18fc6a5a58fb717d63','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','2026-02-01 12:00:00','退款成功','{"date":"2026-01-25 13:00:00","type":"退款","status":"退款成功","providerId":"ali25","originalId":"","fee":0,"cents":3500,"merchantRef":"","method":"账户余额","counterparty":"合成商城平台商户","description":"合成商品","direction":"不计收支"}');
INSERT INTO observations VALUES('cc41efdeda770ca4b4c38ff70fec3809c2a314c31980b91f12de9c528f2df97d','4c5f095be8a41d91cd723ac6cbeb9b2329c99ac8e96c87495f68e07dd835f211','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','2026-02-01 12:00:00','退款成功','{"date":"2026-01-26 13:00:00","type":"退款","status":"退款成功","providerId":"ali26","originalId":"","fee":0,"cents":3600,"merchantRef":"","method":"账户余额","counterparty":"合成餐桌小馆","description":"合成商品","direction":"不计收支"}');
INSERT INTO observations VALUES('d49d063c73d93ee7d5e631eaa0e3b997d0f815492e7ede9b21c2cdaab887fff5','878c9524d5ea700d9bd57085de243aa5dc90f8565d952eaabbd2cc7351159030','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','adfaec8d15881b14e6967ed3e5c7a5888eaeb3aa48b64d6aebf0719ab071dffc','2026-02-01 12:00:00','退款成功','{"date":"2026-01-27 13:00:00","type":"退款","status":"退款成功","providerId":"ali27","originalId":"","fee":0,"cents":3700,"merchantRef":"","method":"账户余额","counterparty":"合成陌生卖家","description":"合成商品","direction":"不计收支"}');
INSERT INTO observations VALUES('2f8e7bf88539c7c6f74f85db485252475dff1fac52cfcad264f4be209c9347d2','6469e1d7860f4c112676b0b1f80ac95b8c2d64594d1631316667cc9dc580c29f','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-23","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成江城文化发展有限公","description":"支付宝-合成江城文化发展有限公","direction":"支出","cents":10100,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-23"}}');
INSERT INTO observations VALUES('0f8057cd8932b5e0c55f9184a12f8e151dda71a623e032f423b7e91960b6ab8d','ac97ce237a707b01135ac2c826672624c4392c53d62c798b434b61c5bdf81e7d','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-23","type":"purchase","status":"posted","method":"8848","counterparty":"合成江城文化发展有限公司","description":"合成江城文化发展有限公司","direction":"支出","cents":10200,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-23"}}');
INSERT INTO observations VALUES('d32a50ee9972104c3198119913024bbe7b81d97d49ebf2136ad5e53b8072f6e9','0028c46b82655b8f1035a508efb57845fc1b0dfa508d475fc737c447e9da2f62','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-23","type":"purchase","status":"posted","method":"8848","counterparty":"京东支付-合成确定商户","description":"京东支付-合成确定商户","direction":"支出","cents":10300,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-23"}}');
INSERT INTO observations VALUES('98187db909f9ad4323669af39b3c90220b8c656589ff5fbfd1641a9a093ddc2a','a9cbf4324c4e1b43bd2a5f3def3c2a9f19c823621e88de383705eb59fc2342b9','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-23","type":"purchase","status":"posted","method":"8848","counterparty":"财付通-合成规则店","description":"财付通-合成规则店","direction":"支出","cents":10400,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-23"}}');
INSERT INTO observations VALUES('a87e3712085be837cdc3a1697862a4116b2e03c0633f02dd252c3d9ab87b0e17','9a5c26f50d7b09c1cb7a526ec4e7ff8dd6dd5ad0b09776fecfdc4e7d5329dcaf','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','d790fad99b56410444356bca84fa4873ac1e05628fe8d64fc5b2e7861de17e3d','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-23","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成确定商户","description":"支付宝-合成确定商户","direction":"支出","cents":10500,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-23"}}');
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
INSERT INTO transactions VALUES('0469e5f2fb123e674255be2d736358f711060bd68ba35f478599254d888d4f29','0469e5f2fb123e674255be2d736358f711060bd68ba35f478599254d888d4f29','expense','posted',NULL,'2026-01-17 12:00:00',2700,'CNY',NULL,NULL,'合成蜜蜂软件-setapp','合成商品','扫二维码付款',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('16769152d4f9a59c4b40d52d0d4c00bf308d9ac112a6eb5b32171b941f5446cc','16769152d4f9a59c4b40d52d0d4c00bf308d9ac112a6eb5b32171b941f5446cc','expense','posted',NULL,'2026-01-04 12:00:00',1400,'CNY',NULL,NULL,'合成户外旗舰店','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('2289faae8c7de98a0797529ffc2a4dc49d2f801a056353aa21a234f099e3a5e4','2289faae8c7de98a0797529ffc2a4dc49d2f801a056353aa21a234f099e3a5e4','expense','posted',NULL,'2026-01-15 12:00:00',2500,'CNY',NULL,NULL,'赵合成','合成商品','扫二维码付款',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('28d4eb005e48a8e93e09f5bdac9bff0ef2275fb130fdba62ebd296510cd0028d','28d4eb005e48a8e93e09f5bdac9bff0ef2275fb130fdba62ebd296510cd0028d','expense','posted',NULL,'2026-01-11 12:00:00',2100,'CNY',NULL,NULL,'钱合成','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('2e531b1c29f8e7c82bbbf936a0d695fd44f15c9879cb1b7a613f8574caa96ea7','2e531b1c29f8e7c82bbbf936a0d695fd44f15c9879cb1b7a613f8574caa96ea7','income','posted',NULL,'2026-01-20 12:00:00',3000,'CNY',NULL,NULL,'郑合成','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4','352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4','expense','posted',NULL,'2026-01-09 12:00:00',1900,'CNY',NULL,NULL,'合成修改店','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('3ac75fa5754b73e924e2e102ef1090f722634e17ac77fcb05d7b8b3d3e3e901c','3ac75fa5754b73e924e2e102ef1090f722634e17ac77fcb05d7b8b3d3e3e901c','expense','posted',NULL,'2026-01-16 12:00:00',2600,'CNY',NULL,NULL,'吴合成','合成商品','微信红包（单发）',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('453debc3501fb8f26d7e62792d91f4900ce032ad1a23331dfc18c867bf769c35','453debc3501fb8f26d7e62792d91f4900ce032ad1a23331dfc18c867bf769c35','expense','posted',NULL,'2026-01-19 12:00:00',2900,'CNY',NULL,NULL,'合成社区超市','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('512f4c7c3a76f2056603895d525145106788a01c3b63bb68376910378b2b0030','512f4c7c3a76f2056603895d525145106788a01c3b63bb68376910378b2b0030','expense','posted',NULL,'2026-01-08 12:00:00',1800,'CNY',NULL,NULL,'合成规则店','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('65e6f7cf4f5eb5225cb5892ff2a116cd5ba6ee3edf549163e740e91a20e986a0','65e6f7cf4f5eb5225cb5892ff2a116cd5ba6ee3edf549163e740e91a20e986a0','expense','posted',NULL,'2026-01-05 12:00:00',1500,'CNY',NULL,NULL,'合成无名公司','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('666020f76b63a0447ffd95da85af2e3eac0b37a4e8a77f3583047d514f650813','666020f76b63a0447ffd95da85af2e3eac0b37a4e8a77f3583047d514f650813','income','posted',NULL,'2026-01-21 12:00:00',3100,'CNY',NULL,NULL,'王合成','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('6d52a4cc4744f28dac79b2a839afe1dd70d701450b87573238d15fa1c83cb5c8','6d52a4cc4744f28dac79b2a839afe1dd70d701450b87573238d15fa1c83cb5c8','expense','posted',NULL,'2026-01-01 12:00:00',1100,'CNY',NULL,NULL,'合成会员商店旗舰店','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('6e4cd8e2bc79ecb61f213acb923a179f0e47e8aeecdaed5d6a92aa2d5749962c','6e4cd8e2bc79ecb61f213acb923a179f0e47e8aeecdaed5d6a92aa2d5749962c','expense','posted',NULL,'2026-01-07 12:00:00',1700,'CNY',NULL,NULL,'合成确定商户','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('9f5671c7a4752598c7c35e3ab06595dd8e0822670d91b8bc66c371f8fbd638aa','9f5671c7a4752598c7c35e3ab06595dd8e0822670d91b8bc66c371f8fbd638aa','expense','posted',NULL,'2026-01-02 12:00:00',1200,'CNY',NULL,NULL,'合成平台商户','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('b00d8ed09c98c8c7d03dbfa69df7c9f5e7bde239dca010d6d81e838111174276','b00d8ed09c98c8c7d03dbfa69df7c9f5e7bde239dca010d6d81e838111174276','expense','posted',NULL,'2026-01-10 12:00:00',2000,'CNY',NULL,NULL,'赵合成','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('b2e1cfbf63545c26f38803d7b4880f8ea314685b56a34e3806b75371d1c24ffc','b2e1cfbf63545c26f38803d7b4880f8ea314685b56a34e3806b75371d1c24ffc','expense','posted',NULL,'2026-01-06 12:00:00',1600,'CNY',NULL,NULL,'合成平台商户','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('bd0f2b67f542bcf0d967517731b78be82250d68f379d858644c044557c9422c5','bd0f2b67f542bcf0d967517731b78be82250d68f379d858644c044557c9422c5','expense','posted',NULL,'2026-01-13 12:00:00',2300,'CNY',NULL,NULL,'李合成','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('c70432d6ac53333909a565ac578675dbd298eb5be1429a2942cc629ff95f7524','c70432d6ac53333909a565ac578675dbd298eb5be1429a2942cc629ff95f7524','expense','posted',NULL,'2026-01-18 12:00:00',2800,'CNY',NULL,NULL,'合成老街烧烤','合成商品','扫二维码付款',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('d03760c1a496f1d6b3672e266f2424bdd2924d026effceb3308c5ed08e19f0d8','d03760c1a496f1d6b3672e266f2424bdd2924d026effceb3308c5ed08e19f0d8','expense','posted',NULL,'2026-01-03 12:00:00',1300,'CNY',NULL,NULL,'合成北高峰观光','合成商品','商户消费',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('d485f5710dcd80d3a81befece3228a412c9c53469c42dfadf7295f961fabe9a2','d485f5710dcd80d3a81befece3228a412c9c53469c42dfadf7295f961fabe9a2','expense','posted',NULL,'2026-01-14 12:00:00',2400,'CNY',NULL,NULL,'周合成','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('d57e2e6b0607a8f3ffce9903fb578547d85a7b942ef7108e231cb159dd369ef7','d57e2e6b0607a8f3ffce9903fb578547d85a7b942ef7108e231cb159dd369ef7','expense','posted',NULL,'2026-01-12 12:00:00',2200,'CNY',NULL,NULL,'孙合成','合成商品','转账',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('1408b575d34f608d330b01891cd42fa3876a39f0f81ab1f4645b989ae344fd1b','1408b575d34f608d330b01891cd42fa3876a39f0f81ab1f4645b989ae344fd1b','expense','posted',NULL,'2026-01-24 13:00:00',3400,'CNY',NULL,NULL,'合成餐桌小馆','合成商品','餐饮美食',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('4c5f095be8a41d91cd723ac6cbeb9b2329c99ac8e96c87495f68e07dd835f211','4c5f095be8a41d91cd723ac6cbeb9b2329c99ac8e96c87495f68e07dd835f211','refund','posted','unlinked_refund','2026-01-26 13:00:00',3600,'CNY',NULL,NULL,'合成餐桌小馆','合成商品',NULL,NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('761f7433a83724ece9e38f900d8df220375eb3b4825430d6f343b648beae1de4','761f7433a83724ece9e38f900d8df220375eb3b4825430d6f343b648beae1de4','expense','posted',NULL,'2026-01-23 13:00:00',3300,'CNY',NULL,NULL,'合成商城平台商户','合成商品','日用百货',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('878c9524d5ea700d9bd57085de243aa5dc90f8565d952eaabbd2cc7351159030','878c9524d5ea700d9bd57085de243aa5dc90f8565d952eaabbd2cc7351159030','refund','posted','unlinked_refund','2026-01-27 13:00:00',3700,'CNY',NULL,NULL,'合成陌生卖家','合成商品',NULL,NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('d766569be37a6b5f0ab7731c1c04fa36d561c549f713ae03ae7dbb0aca3eb1ad','d766569be37a6b5f0ab7731c1c04fa36d561c549f713ae03ae7dbb0aca3eb1ad','expense','posted',NULL,'2026-01-22 13:00:00',3200,'CNY',NULL,NULL,'合成商城平台商户','合成商品','日用百货',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('dcbcfff6b116ecad9c9f5c6e8ba6477f3e8221a00742bb18fc6a5a58fb717d63','dcbcfff6b116ecad9c9f5c6e8ba6477f3e8221a00742bb18fc6a5a58fb717d63','refund','posted','unlinked_refund','2026-01-25 13:00:00',3500,'CNY',NULL,NULL,'合成商城平台商户','合成商品',NULL,NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('0028c46b82655b8f1035a508efb57845fc1b0dfa508d475fc737c447e9da2f62','0028c46b82655b8f1035a508efb57845fc1b0dfa508d475fc737c447e9da2f62','expense','posted',NULL,'2026-01-23',10300,'CNY',NULL,NULL,'京东支付-合成确定商户','京东支付-合成确定商户',NULL,NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('6469e1d7860f4c112676b0b1f80ac95b8c2d64594d1631316667cc9dc580c29f','6469e1d7860f4c112676b0b1f80ac95b8c2d64594d1631316667cc9dc580c29f','expense','posted',NULL,'2026-01-23',10100,'CNY',NULL,NULL,'支付宝-合成江城文化发展有限公','支付宝-合成江城文化发展有限公',NULL,NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('9a5c26f50d7b09c1cb7a526ec4e7ff8dd6dd5ad0b09776fecfdc4e7d5329dcaf','9a5c26f50d7b09c1cb7a526ec4e7ff8dd6dd5ad0b09776fecfdc4e7d5329dcaf','expense','posted',NULL,'2026-01-23',10500,'CNY',NULL,NULL,'支付宝-合成确定商户','支付宝-合成确定商户',NULL,NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('a9cbf4324c4e1b43bd2a5f3def3c2a9f19c823621e88de383705eb59fc2342b9','a9cbf4324c4e1b43bd2a5f3def3c2a9f19c823621e88de383705eb59fc2342b9','expense','posted',NULL,'2026-01-23',10400,'CNY',NULL,NULL,'财付通-合成规则店','财付通-合成规则店',NULL,NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('ac97ce237a707b01135ac2c826672624c4392c53d62c798b434b61c5bdf81e7d','ac97ce237a707b01135ac2c826672624c4392c53d62c798b434b61c5bdf81e7d','expense','posted',NULL,'2026-01-23',10200,'CNY',NULL,NULL,'合成江城文化发展有限公司','合成江城文化发展有限公司',NULL,NULL,NULL,NULL,0);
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
INSERT INTO postings VALUES('cmxyk46cu000054zyarjo57bo','0469e5f2fb123e674255be2d736358f711060bd68ba35f478599254d888d4f29','wechat-balance',-2700,'CNY','2026-01-17 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000154zy3e6abstr','16769152d4f9a59c4b40d52d0d4c00bf308d9ac112a6eb5b32171b941f5446cc','wechat-balance',-1400,'CNY','2026-01-04 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000254zydssayq3v','2289faae8c7de98a0797529ffc2a4dc49d2f801a056353aa21a234f099e3a5e4','wechat-balance',-2500,'CNY','2026-01-15 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000354zym20x29kn','28d4eb005e48a8e93e09f5bdac9bff0ef2275fb130fdba62ebd296510cd0028d','wechat-balance',-2100,'CNY','2026-01-11 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000454zyhaa25ann','2e531b1c29f8e7c82bbbf936a0d695fd44f15c9879cb1b7a613f8574caa96ea7','wechat-balance',3000,'CNY','2026-01-20 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000554zyx0uejwad','352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4','wechat-balance',-1900,'CNY','2026-01-09 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000654zy65wnbx01','3ac75fa5754b73e924e2e102ef1090f722634e17ac77fcb05d7b8b3d3e3e901c','wechat-balance',-2600,'CNY','2026-01-16 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000754zyof8o2202','453debc3501fb8f26d7e62792d91f4900ce032ad1a23331dfc18c867bf769c35','wechat-balance',-2900,'CNY','2026-01-19 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000854zyuxh4jfcv','512f4c7c3a76f2056603895d525145106788a01c3b63bb68376910378b2b0030','wechat-balance',-1800,'CNY','2026-01-08 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000954zy89xe9dxc','65e6f7cf4f5eb5225cb5892ff2a116cd5ba6ee3edf549163e740e91a20e986a0','wechat-balance',-1500,'CNY','2026-01-05 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000a54zy9ovq69ff','666020f76b63a0447ffd95da85af2e3eac0b37a4e8a77f3583047d514f650813','wechat-balance',3100,'CNY','2026-01-21 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000b54zyoap7fymx','6d52a4cc4744f28dac79b2a839afe1dd70d701450b87573238d15fa1c83cb5c8','wechat-balance',-1100,'CNY','2026-01-01 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000c54zytc2yn8r3','6e4cd8e2bc79ecb61f213acb923a179f0e47e8aeecdaed5d6a92aa2d5749962c','wechat-balance',-1700,'CNY','2026-01-07 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000d54zywb613uyw','9f5671c7a4752598c7c35e3ab06595dd8e0822670d91b8bc66c371f8fbd638aa','wechat-balance',-1200,'CNY','2026-01-02 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000e54zyrw2smrhy','b00d8ed09c98c8c7d03dbfa69df7c9f5e7bde239dca010d6d81e838111174276','wechat-balance',-2000,'CNY','2026-01-10 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000f54zy5l4100a6','b2e1cfbf63545c26f38803d7b4880f8ea314685b56a34e3806b75371d1c24ffc','wechat-balance',-1600,'CNY','2026-01-06 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000g54zywlh5mzkm','bd0f2b67f542bcf0d967517731b78be82250d68f379d858644c044557c9422c5','wechat-balance',-2300,'CNY','2026-01-13 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000h54zytxkn2aky','c70432d6ac53333909a565ac578675dbd298eb5be1429a2942cc629ff95f7524','wechat-balance',-2800,'CNY','2026-01-18 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000i54zyz7gqapjp','d03760c1a496f1d6b3672e266f2424bdd2924d026effceb3308c5ed08e19f0d8','wechat-balance',-1300,'CNY','2026-01-03 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000j54zys6a0lj8y','d485f5710dcd80d3a81befece3228a412c9c53469c42dfadf7295f961fabe9a2','wechat-balance',-2400,'CNY','2026-01-14 12:00:00');
INSERT INTO postings VALUES('cmxyk46cu000k54zy6q8zzjb2','d57e2e6b0607a8f3ffce9903fb578547d85a7b942ef7108e231cb159dd369ef7','wechat-balance',-2200,'CNY','2026-01-12 12:00:00');
INSERT INTO postings VALUES('cmxyk46dj000l54zyxpq0kftb','1408b575d34f608d330b01891cd42fa3876a39f0f81ab1f4645b989ae344fd1b','alipay-balance',-3400,'CNY','2026-01-24 13:00:00');
INSERT INTO postings VALUES('cmxyk46dj000m54zyx1k9yiuw','4c5f095be8a41d91cd723ac6cbeb9b2329c99ac8e96c87495f68e07dd835f211','alipay-balance',3600,'CNY','2026-01-26 13:00:00');
INSERT INTO postings VALUES('cmxyk46dj000n54zy66ddazjo','761f7433a83724ece9e38f900d8df220375eb3b4825430d6f343b648beae1de4','alipay-balance',-3300,'CNY','2026-01-23 13:00:00');
INSERT INTO postings VALUES('cmxyk46dj000o54zyryrlh94d','878c9524d5ea700d9bd57085de243aa5dc90f8565d952eaabbd2cc7351159030','alipay-balance',3700,'CNY','2026-01-27 13:00:00');
INSERT INTO postings VALUES('cmxyk46dj000p54zy3byeidyy','d766569be37a6b5f0ab7731c1c04fa36d561c549f713ae03ae7dbb0aca3eb1ad','alipay-balance',-3200,'CNY','2026-01-22 13:00:00');
INSERT INTO postings VALUES('cmxyk46dj000q54zyu59k35u2','dcbcfff6b116ecad9c9f5c6e8ba6477f3e8221a00742bb18fc6a5a58fb717d63','alipay-balance',3500,'CNY','2026-01-25 13:00:00');
INSERT INTO postings VALUES('cmxyk46e1000r54zyts47qorj','0028c46b82655b8f1035a508efb57845fc1b0dfa508d475fc737c447e9da2f62','bank:招商银行:8848',-10300,'CNY','2026-01-23');
INSERT INTO postings VALUES('cmxyk46e1000s54zy83pybpcf','6469e1d7860f4c112676b0b1f80ac95b8c2d64594d1631316667cc9dc580c29f','bank:招商银行:8848',-10100,'CNY','2026-01-23');
INSERT INTO postings VALUES('cmxyk46e1000t54zyjnpulurh','9a5c26f50d7b09c1cb7a526ec4e7ff8dd6dd5ad0b09776fecfdc4e7d5329dcaf','bank:招商银行:8848',-10500,'CNY','2026-01-23');
INSERT INTO postings VALUES('cmxyk46e1000u54zyxjiu9v8z','a9cbf4324c4e1b43bd2a5f3def3c2a9f19c823621e88de383705eb59fc2342b9','bank:招商银行:8848',-10400,'CNY','2026-01-23');
INSERT INTO postings VALUES('cmxyk46e1000v54zyvd3xm2co','ac97ce237a707b01135ac2c826672624c4392c53d62c798b434b61c5bdf81e7d','bank:招商银行:8848',-10200,'CNY','2026-01-23');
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
CREATE TABLE IF NOT EXISTS "transaction_annotations" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "userCategory" BOOLEAN NOT NULL DEFAULT false,
    "categoryId" TEXT,
    "note" TEXT,
    "categoryEditedAt" DATETIME,
    "noteEditedAt" DATETIME
);
INSERT INTO transaction_annotations VALUES('352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4',1,'transport',NULL,'2026-12-22T10:24:24.428+00:00',NULL);
CREATE TABLE IF NOT EXISTS "classifications" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT,
    "source" TEXT,
    "ruleId" TEXT,
    "label" TEXT,
    "kind" TEXT NOT NULL
);
INSERT INTO classifications VALUES('0469e5f2fb123e674255be2d736358f711060bd68ba35f478599254d888d4f29',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('16769152d4f9a59c4b40d52d0d4c00bf308d9ac112a6eb5b32171b941f5446cc',NULL,NULL,NULL,'合成户外旗舰店','expense');
INSERT INTO classifications VALUES('2289faae8c7de98a0797529ffc2a4dc49d2f801a056353aa21a234f099e3a5e4',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('28d4eb005e48a8e93e09f5bdac9bff0ef2275fb130fdba62ebd296510cd0028d',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('2e531b1c29f8e7c82bbbf936a0d695fd44f15c9879cb1b7a613f8574caa96ea7',NULL,NULL,NULL,NULL,'income');
INSERT INTO classifications VALUES('352329080d6f0670e610f3d314666f5881fe71da5558d86a123b363b408c82f4','food','ai',NULL,'合成修改店','expense');
INSERT INTO classifications VALUES('3ac75fa5754b73e924e2e102ef1090f722634e17ac77fcb05d7b8b3d3e3e901c',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('453debc3501fb8f26d7e62792d91f4900ce032ad1a23331dfc18c867bf769c35',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('512f4c7c3a76f2056603895d525145106788a01c3b63bb68376910378b2b0030','services','rule','783eb352-36e6-484a-ae0f-8550b080b17c','合成规则店','expense');
INSERT INTO classifications VALUES('65e6f7cf4f5eb5225cb5892ff2a116cd5ba6ee3edf549163e740e91a20e986a0',NULL,NULL,NULL,'合成无名公司','expense');
INSERT INTO classifications VALUES('666020f76b63a0447ffd95da85af2e3eac0b37a4e8a77f3583047d514f650813',NULL,NULL,NULL,NULL,'income');
INSERT INTO classifications VALUES('6d52a4cc4744f28dac79b2a839afe1dd70d701450b87573238d15fa1c83cb5c8',NULL,NULL,NULL,'合成会员商店旗舰店','expense');
INSERT INTO classifications VALUES('6e4cd8e2bc79ecb61f213acb923a179f0e47e8aeecdaed5d6a92aa2d5749962c','food-2','ai',NULL,'合成确定商户','expense');
INSERT INTO classifications VALUES('9f5671c7a4752598c7c35e3ab06595dd8e0822670d91b8bc66c371f8fbd638aa',NULL,NULL,NULL,'合成平台商户','expense');
INSERT INTO classifications VALUES('b00d8ed09c98c8c7d03dbfa69df7c9f5e7bde239dca010d6d81e838111174276',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('b2e1cfbf63545c26f38803d7b4880f8ea314685b56a34e3806b75371d1c24ffc',NULL,NULL,NULL,'合成平台商户','expense');
INSERT INTO classifications VALUES('bd0f2b67f542bcf0d967517731b78be82250d68f379d858644c044557c9422c5',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('c70432d6ac53333909a565ac578675dbd298eb5be1429a2942cc629ff95f7524',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('d03760c1a496f1d6b3672e266f2424bdd2924d026effceb3308c5ed08e19f0d8',NULL,NULL,NULL,'合成北高峰观光','expense');
INSERT INTO classifications VALUES('d485f5710dcd80d3a81befece3228a412c9c53469c42dfadf7295f961fabe9a2',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('d57e2e6b0607a8f3ffce9903fb578547d85a7b942ef7108e231cb159dd369ef7',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('1408b575d34f608d330b01891cd42fa3876a39f0f81ab1f4645b989ae344fd1b','food','provider',NULL,'合成餐桌小馆','expense');
INSERT INTO classifications VALUES('4c5f095be8a41d91cd723ac6cbeb9b2329c99ac8e96c87495f68e07dd835f211',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('761f7433a83724ece9e38f900d8df220375eb3b4825430d6f343b648beae1de4','shopping-1','provider',NULL,'合成商城平台商户','expense');
INSERT INTO classifications VALUES('878c9524d5ea700d9bd57085de243aa5dc90f8565d952eaabbd2cc7351159030',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('d766569be37a6b5f0ab7731c1c04fa36d561c549f713ae03ae7dbb0aca3eb1ad','shopping-1','provider',NULL,'合成商城平台商户','expense');
INSERT INTO classifications VALUES('dcbcfff6b116ecad9c9f5c6e8ba6477f3e8221a00742bb18fc6a5a58fb717d63',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('0028c46b82655b8f1035a508efb57845fc1b0dfa508d475fc737c447e9da2f62',NULL,NULL,NULL,'京东支付-合成确定商户','expense');
INSERT INTO classifications VALUES('6469e1d7860f4c112676b0b1f80ac95b8c2d64594d1631316667cc9dc580c29f','leisure-1','ai',NULL,'支付宝-合成江城文化发展有限公','expense');
INSERT INTO classifications VALUES('9a5c26f50d7b09c1cb7a526ec4e7ff8dd6dd5ad0b09776fecfdc4e7d5329dcaf',NULL,NULL,NULL,'支付宝-合成确定商户','expense');
INSERT INTO classifications VALUES('a9cbf4324c4e1b43bd2a5f3def3c2a9f19c823621e88de383705eb59fc2342b9',NULL,NULL,NULL,'财付通-合成规则店','expense');
INSERT INTO classifications VALUES('ac97ce237a707b01135ac2c826672624c4392c53d62c798b434b61c5bdf81e7d',NULL,NULL,NULL,'合成江城文化发展有限公司','expense');
CREATE TABLE IF NOT EXISTS "category_rules" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "field" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "createdFrom" TEXT NOT NULL
);
INSERT INTO category_rules VALUES('783eb352-36e6-484a-ae0f-8550b080b17c','counterparty','equals','合成规则店','services',0,'learned');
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
INSERT INTO dashboard_settings VALUES(1,0.5,1);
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
, "navFrom" TEXT, "navTo" TEXT, "purchaseFee" INTEGER);
CREATE TABLE IF NOT EXISTS "holdings" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "securityId" TEXT NOT NULL, "mayMissShares" BOOLEAN NOT NULL DEFAULT false,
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
  "cashTransactionId" TEXT, "targetShares" BIGINT,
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
INSERT INTO merchant_ai_decisions VALUES('京东支付-合成确定商户','expense','food-2',0);
INSERT INTO merchant_ai_decisions VALUES('合成会员商店旗舰店','expense','shopping-1',0);
INSERT INTO merchant_ai_decisions VALUES('合成修改店','expense','food',1);
INSERT INTO merchant_ai_decisions VALUES('合成北高峰观光','expense','leisure-3',0);
INSERT INTO merchant_ai_decisions VALUES('合成江城文化发展有限公司','expense','leisure-1',0);
INSERT INTO merchant_ai_decisions VALUES('合成平台商户','expense','shopping',0);
INSERT INTO merchant_ai_decisions VALUES('合成户外旗舰店','expense','leisure-2',0);
INSERT INTO merchant_ai_decisions VALUES('合成无名公司','expense',NULL,0);
INSERT INTO merchant_ai_decisions VALUES('合成确定商户','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成江城文化发展有限公','expense','leisure-1',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成确定商户','expense','food-2',0);
INSERT INTO merchant_ai_decisions VALUES('财付通-合成规则店','expense','food',0);
CREATE TABLE IF NOT EXISTS "startup_tasks" (
    "name" TEXT NOT NULL PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS "fund_events" (
    "securityId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" BIGINT NOT NULL,

    PRIMARY KEY ("securityId", "date"),
    CONSTRAINT "fund_events_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "securities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE IF NOT EXISTS "fund_lookups" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL,
    "code" TEXT,
    "type" TEXT,
    "checkedAt" DATETIME NOT NULL
);
INSERT INTO sqlite_sequence VALUES('dashboard_settings',1);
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
