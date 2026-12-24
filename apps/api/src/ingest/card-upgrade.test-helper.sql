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
INSERT INTO _prisma_migrations VALUES('d8fe4e98-2d09-415b-9e0c-433ff1627800','03c2a6a9249d7c2e4cdeac40b73e63c3709d92015660932b50eddd2e429d60f6',1797930546610,'20261222000000_m1',NULL,NULL,1797930546606,1);
INSERT INTO _prisma_migrations VALUES('9509564c-9e67-4295-acf2-22f67af61987','338fff6ac0b07893a54be941926ef46576b652e463094d74f360dae320f4c05e',1797930546613,'20261223010000_m2_metrics',NULL,NULL,1797930546610,1);
INSERT INTO _prisma_migrations VALUES('33da47e2-6963-4695-861e-d8e94e809714','2b05623e774679e9a7677b0fd236e84012e1e614a90bb83a8564986b6a286f15',1797930546614,'20261223020000_m3_matching',NULL,NULL,1797930546613,1);
INSERT INTO _prisma_migrations VALUES('cf491aa8-4b84-4594-8dd6-ae3c219a8700','3f7df42b8e9d3a563313e475513f6290d8a3fb23fb9ab2c47b2e31a8b1fc4084',1797930546616,'20261223030000_m4_investments',NULL,NULL,1797930546614,1);
INSERT INTO _prisma_migrations VALUES('a279813d-bad1-438b-b241-058604e6c95d','25bba382cf964ebe2d1ec7ae7bbc5ad18a6611474821ae3c8aee0b1c32819116',1797930546619,'20261223040000_m5_jobs',NULL,NULL,1797930546616,1);
INSERT INTO _prisma_migrations VALUES('f54aabef-1315-4523-9a99-9f3421529dc9','a7248777d4c2a38000bc6979294db857249def0efd7f47d57d9fb2a392395d65',1797930546620,'20261223050000_merchant_ai',NULL,NULL,1797930546619,1);
CREATE TABLE IF NOT EXISTS "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto'
, "dashboardGroup" TEXT, "institution" TEXT, "last4" TEXT, "currency" TEXT NOT NULL DEFAULT 'CNY', "repaymentDay" INTEGER);
INSERT INTO accounts VALUES('bank:招商银行:8848','招商银行 8848','liability','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('alipay-balance','支付宝余额','wallet','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('alipay-fund','余额宝','fund','auto',NULL,NULL,NULL,'CNY',NULL);
CREATE TABLE IF NOT EXISTS "import_batches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "error" TEXT,
    "coverage" TEXT
);
INSERT INTO import_batches VALUES('1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','wallet.csv','completed','2026-12-22T09:09:06.817+00:00','2026-12-22T09:09:06.855+00:00',NULL,'[{"hash":"1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98","source":"alipay","parsed":16,"skipped":0,"rejected":0,"headerTotal":16,"coverageNote":null}]');
INSERT INTO import_batches VALUES('1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','card.eml','completed','2026-12-22T09:09:06.867+00:00','2026-12-22T09:09:06.880+00:00',NULL,'[{"hash":"1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a","source":"cmb_credit","parsed":15,"skipped":0,"rejected":0,"headerTotal":null,"coverageNote":"CMB account summary not printed"}]');
CREATE TABLE IF NOT EXISTS "source_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceAccount" TEXT NOT NULL,
    "providerId" TEXT,
    "contentHash" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL
);
INSERT INTO source_records VALUES('cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51','alipay','alipay','1001','cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51',1);
INSERT INTO source_records VALUES('e93428d89e5671b3391021dec6d99a709937f207c1202812a2f37a643afaec7c','alipay','alipay','1002','e93428d89e5671b3391021dec6d99a709937f207c1202812a2f37a643afaec7c',1);
INSERT INTO source_records VALUES('6059bb4bfdb2ade72adc02434f6274f5868b7b28cf1b891763706411512fdeb9','alipay','alipay','1003','6059bb4bfdb2ade72adc02434f6274f5868b7b28cf1b891763706411512fdeb9',1);
INSERT INTO source_records VALUES('b3068160ec4050586a92525a0470a97bf593d894e6af4afb8c61caf4004ac50e','alipay','alipay','1004','b3068160ec4050586a92525a0470a97bf593d894e6af4afb8c61caf4004ac50e',1);
INSERT INTO source_records VALUES('01dee683b757a99289c424d1a6d4b0ba2acad8a190b57a7b8d81f17b32c89a33','alipay','alipay','1005','01dee683b757a99289c424d1a6d4b0ba2acad8a190b57a7b8d81f17b32c89a33',1);
INSERT INTO source_records VALUES('4077d9b7353642eff7a88c5410576af822217d216e285e1447c70fc15242d2e0','alipay','alipay','1006','4077d9b7353642eff7a88c5410576af822217d216e285e1447c70fc15242d2e0',1);
INSERT INTO source_records VALUES('6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','alipay','alipay','1007','6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a',1);
INSERT INTO source_records VALUES('efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7','alipay','alipay','1008','efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7',1);
INSERT INTO source_records VALUES('2afb47a0f349a393efa3fe392618de102b5a6b326b44c38e7c6cfc54e798b2d6','alipay','alipay','1009','2afb47a0f349a393efa3fe392618de102b5a6b326b44c38e7c6cfc54e798b2d6',1);
INSERT INTO source_records VALUES('7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef','alipay','alipay','1010','7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef',1);
INSERT INTO source_records VALUES('73161459f0e166e08a91074424ae579939b4bec2d65cda8f7022075097260d96','alipay','alipay','1011','73161459f0e166e08a91074424ae579939b4bec2d65cda8f7022075097260d96',1);
INSERT INTO source_records VALUES('cf1b9025d960d0b5e85530001f57d070dbf52de3d498611b933696f373c17312','alipay','alipay','1012','cf1b9025d960d0b5e85530001f57d070dbf52de3d498611b933696f373c17312',1);
INSERT INTO source_records VALUES('77b0398826ce7c53cbc1123a63cbf629de1020820f13e742574aaacc3e39197a','alipay','alipay','1001_R1','77b0398826ce7c53cbc1123a63cbf629de1020820f13e742574aaacc3e39197a',1);
INSERT INTO source_records VALUES('24343f16a088193993b968363f45aceaf55499952374070d83ecb03bdfc673fb','alipay','alipay','2001','24343f16a088193993b968363f45aceaf55499952374070d83ecb03bdfc673fb',1);
INSERT INTO source_records VALUES('02ed75055466b842f8b701876d7aa864c4574a22439c506fa1aa233f3e298d98','alipay','alipay','2002','02ed75055466b842f8b701876d7aa864c4574a22439c506fa1aa233f3e298d98',1);
INSERT INTO source_records VALUES('769ccceb220463b94fdb40a618d1f664bcae9775f8421f24c4539d85ab4765f8','alipay','alipay','2003','769ccceb220463b94fdb40a618d1f664bcae9775f8421f24c4539d85ab4765f8',1);
INSERT INTO source_records VALUES('4b20c1d235d950f1ddfeb739ba1bf6675c558ff47f8918f42ae9018192f191cf','cmb_credit','cmb_credit:CNY:8848',NULL,'165d6745ce5b509ed087e2c64a925b36b7ef34a1302544cc35ed16d57717502a',1);
INSERT INTO source_records VALUES('8cb8ecf1e84bfdb10fb81ab4d2e001c42e32968f57a1bd43f9e4be7e3bd79a31','cmb_credit','cmb_credit:CNY:8848',NULL,'21201f368ad58a8a7b27a57e17fb05ff5bbf06f808582c7eb2534ad1ce2e69da',1);
INSERT INTO source_records VALUES('24c198d5bf7e783dc8b26d0965a634e0cfa8e90664f40ecc51f7a5a6764dd09b','cmb_credit','cmb_credit:CNY:8848',NULL,'21201f368ad58a8a7b27a57e17fb05ff5bbf06f808582c7eb2534ad1ce2e69da',2);
INSERT INTO source_records VALUES('cab7eb956cef820a86d42006215ee2c7d8adf4b634ae46af93f8765f3dde31c6','cmb_credit','cmb_credit:CNY:8848',NULL,'ef2bf925e536fdd63c867b6107c117b634e020e7e97f1d35a9533fa5ea262bca',1);
INSERT INTO source_records VALUES('e2fad5bedfa4e9ee4d7d06e70d426857407cd8862fa2aad14f69b4142c80fb41','cmb_credit','cmb_credit:CNY:8848',NULL,'b72d9482f1d3a138525b2f40d7f7f09f4fe1660cbbd1f34ea226b8ae3f21a22d',1);
INSERT INTO source_records VALUES('625dfca211a80c11169abaff3fd26c46568f84a8f751dc8e2d4753751a236b60','cmb_credit','cmb_credit:CNY:8848',NULL,'ee9094e08c1c9f87a66a830faa4de83cb06fc7a015df4a8d746114921ce53fb3',1);
INSERT INTO source_records VALUES('df1115d95d0f112398ce495e0526d94acd86a30c26ed2e2603e610d3e9af1fff','cmb_credit','cmb_credit:CNY:8848',NULL,'68b7e966106b6f845a84f5dd8a087a24c7dc0abc9ec182329410a3128bfd0c8a',1);
INSERT INTO source_records VALUES('28c82a43a3cac983486c6c2f4b78f220d948ba228cf8503fd8f79400f00a6c76','cmb_credit','cmb_credit:CNY:8848',NULL,'a81a9d888f4954975614da3773cd2cc1a3801418f4cd1f1228490919c21de027',1);
INSERT INTO source_records VALUES('f3135d9a2948290aef8cc4178803acc595c5053fe33105f42ab3216188a86e61','cmb_credit','cmb_credit:CNY:8848',NULL,'214a628d5611a964752e00e0a856ba6ba8000b0656f678ba510c1b2e5e929039',1);
INSERT INTO source_records VALUES('97373b4051b701585869882103032be5dd04caa99b2b6d7d8a68a3c9f5506cca','cmb_credit','cmb_credit:CNY:8848',NULL,'464074619ff4b90923ad0cd27ad0e20d6dc53c29cb1110a2d78de91b5cb8981f',1);
INSERT INTO source_records VALUES('509e681fbb0e776d17bd21d7e71fdba685f0ee94931d51b94b1bf58984eedd52','cmb_credit','cmb_credit:CNY:8848',NULL,'e14c6be8d1a810f9247d3e8b126c39ed3ac676b38e0ba13c482b676b5fa9a464',1);
INSERT INTO source_records VALUES('1537be6b8f75242a28e891a04676b49a58e90cdb1f3d0a933a80c9db0c774f1c','cmb_credit','cmb_credit:CNY:8848',NULL,'433ccfed46dd085ee0642424216f494c2578d4cae19684d90f8e1f3e9467b5ea',1);
INSERT INTO source_records VALUES('40969e8c5e8f5c7228f001a372abcc9aa87cb36474f12ac600b36f09ca8a3b7c','cmb_credit','cmb_credit:CNY:8848',NULL,'dcf8eedd63083a9850f4ff1545c937e5cebc8baf9e2c40388bb2e16d5ac7ad9c',1);
INSERT INTO source_records VALUES('f0010aa9152c895837ad928140a4e9b6e71efb134745be43c90f11ad7239a961','cmb_credit','cmb_credit:CNY:8848',NULL,'2b0a56264f0c82967ab7ef14e2cc5648554825c9e610fe86c3608d87b3f4fd83',1);
INSERT INTO source_records VALUES('c0df85766598fa7183eca6e5925fcbbbbe2bd3a756a0a1879d1070bf73436d34','cmb_credit','cmb_credit:CNY:8848',NULL,'05fef8084107c58cb0f7db170636113ee319d68fe2ad90b48dff9b6ef30218ac',1);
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
INSERT INTO observations VALUES('a5619c1ef9e84e8f8f29ad255b487a22f58d0c2728e04095b5d64836df923848','cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-05 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1001","originalId":"","fee":0,"cents":1100,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成小店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('90d9787a93f1aeaccf4eecb729630ea99c8898ede5f206b166138dea667593d6','e93428d89e5671b3391021dec6d99a709937f207c1202812a2f37a643afaec7c','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-06 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1002","originalId":"","fee":0,"cents":2200,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成便利","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('d069b5217a75ed69ad3a1061232507b652502523b34081b083630bdded686208','6059bb4bfdb2ade72adc02434f6274f5868b7b28cf1b891763706411512fdeb9','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-06 18:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1003","originalId":"","fee":0,"cents":2200,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成便利","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('ae0460b983c32cf088bbe07f8db52c5c8337522c8fb702e484845ef4f0d697fc','b3068160ec4050586a92525a0470a97bf593d894e6af4afb8c61caf4004ac50e','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-07 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1004","originalId":"","fee":0,"cents":3300,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合*","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('150fb3814743f59b1522e8864efde4ec291e6212a0af9ec2f4b3bf781415ed00','01dee683b757a99289c424d1a6d4b0ba2acad8a190b57a7b8d81f17b32c89a33','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-08 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1005","originalId":"","fee":0,"cents":4400,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成甲店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('57147b2f7e22ce41258a88c1aa36c5da64f84eae7f289955569022f2a4253091','4077d9b7353642eff7a88c5410576af822217d216e285e1447c70fc15242d2e0','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-08 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1006","originalId":"","fee":0,"cents":4400,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成乙店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('2fb23ef4414957eaaaee50bcdce2f6c02e1daba69c41627018bccee57f9b5e27','6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-11 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1007","originalId":"","fee":0,"cents":5500,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成名同店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('0d6ada8ff8f40c0845e9bf960d5e55c9e1d6a9e622cab3f74a8722255e8c3c6d','efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-12 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1008","originalId":"","fee":0,"cents":6600,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成撤销店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('f8f99d575e95d0f507e8114726f2f2e6393b45b9eac6d6d49d76e3ebf42142f7','2afb47a0f349a393efa3fe392618de102b5a6b326b44c38e7c6cfc54e798b2d6','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-13 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1009","originalId":"","fee":0,"cents":7700,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成确认店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('5f9659f82ec6c6762004f805eac6c90e0ee6014927a4516617c65760d61bd41a','7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-13 12:00:00","type":"服装鞋帽","status":"交易成功","providerId":"1010","originalId":"","fee":0,"cents":7700,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成确认店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('43cf0fea37f0c5b84a82c6ac063559c6134e74d460e3538a996b6e75b7df177e','73161459f0e166e08a91074424ae579939b4bec2d65cda8f7022075097260d96','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-14 12:00:00","type":"文化休闲","status":"交易成功","providerId":"1011","originalId":"","fee":0,"cents":8800,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成规则店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('676cae2748e96f359fd810e3baaa2235c3e0555a214cc426b237176e687a3fe4','cf1b9025d960d0b5e85530001f57d070dbf52de3d498611b933696f373c17312','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-15 12:00:00","type":"文化休闲","status":"交易成功","providerId":"1012","originalId":"","fee":0,"cents":9900,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成备注店","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('d4606c11661c8e546c01bf402bb9632e095e8778562940c431f1cd03aad1ccec','77b0398826ce7c53cbc1123a63cbf629de1020820f13e742574aaacc3e39197a','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','退款成功','{"date":"2026-01-09 12:00:00","type":"退款","status":"退款成功","providerId":"1001_R1","originalId":"1001","fee":0,"cents":300,"merchantRef":"","method":"招商银行信用卡(8848)","counterparty":"合成小店","description":"合成商品","direction":"不计收支"}');
INSERT INTO observations VALUES('2234ed94f8df917ecb25d97918cbda805e6ce521e7d98cbc49baf8d774d75ae5','24343f16a088193993b968363f45aceaf55499952374070d83ecb03bdfc673fb','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-16 12:00:00","type":"投资理财","status":"交易成功","providerId":"2001","originalId":"","fee":0,"cents":23,"merchantRef":"","method":"","counterparty":"余额宝","description":"余额宝-2026.01.15-收益发放","direction":"不计收支"}');
INSERT INTO observations VALUES('06fd8812d599356799b8c5436ac631241a6b51d9213a1975344b872a10952de7','02ed75055466b842f8b701876d7aa864c4574a22439c506fa1aa233f3e298d98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-16 12:00:00","type":"爱车养车","status":"交易成功","providerId":"2002","originalId":"","fee":0,"cents":700,"merchantRef":"","method":"账户余额","counterparty":"合成车行","description":"合成商品","direction":"支出"}');
INSERT INTO observations VALUES('039ddfe6faa35c03173b869bc748019f21002be2eed49c16aeaba5fb12509e6c','769ccceb220463b94fdb40a618d1f664bcae9775f8421f24c4539d85ab4765f8','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','1bcf9e2d1cf916687d687cd8662e83618def2715aed2471078d50b4adb308e98','2026-02-01 12:00:00','交易成功','{"date":"2026-01-16 12:00:00","type":"收入","status":"交易成功","providerId":"2003","originalId":"","fee":0,"cents":800,"merchantRef":"","method":"账户余额","counterparty":"合成来源","description":"合成商品","direction":"收入"}');
INSERT INTO observations VALUES('e9de29ff762f072b7acad688d0cb9686ad28cbee4548b63782cc60453e1e4425','4b20c1d235d950f1ddfeb739ba1bf6675c558ff47f8918f42ae9018192f191cf','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-05","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成餐饮有限公司","description":"支付宝-合成餐饮有限公司","direction":"支出","cents":1100,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-06"}}');
INSERT INTO observations VALUES('c36a4a4d21cc01f75d48eaedeecb1e52bc57bf6d399777ab2e46c01678c7fe29','8cb8ecf1e84bfdb10fb81ab4d2e001c42e32968f57a1bd43f9e4be7e3bd79a31','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-06","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成零售有限公司","description":"支付宝-合成零售有限公司","direction":"支出","cents":2200,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-07"}}');
INSERT INTO observations VALUES('0bf268977cb89f323ed341cc08f5318f3d6a8d7e6458e8d7718225436e4ebeb5','24c198d5bf7e783dc8b26d0965a634e0cfa8e90664f40ecc51f7a5a6764dd09b','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-06","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成零售有限公司","description":"支付宝-合成零售有限公司","direction":"支出","cents":2200,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-07"}}');
INSERT INTO observations VALUES('25e848e8cdaafb2152604a97e782929f16665cc144c6acb84417a4b4499412b3','cab7eb956cef820a86d42006215ee2c7d8adf4b634ae46af93f8765f3dde31c6','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-07","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成某某百货经营部","description":"支付宝-合成某某百货经营部","direction":"支出","cents":3300,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-08"}}');
INSERT INTO observations VALUES('da787e4496aa793b01fb35f997c8edd3504c7927ddfd961d015c9a7b7105b34f','e2fad5bedfa4e9ee4d7d06e70d426857407cd8862fa2aad14f69b4142c80fb41','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-08","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成丙有限公司","description":"支付宝-合成丙有限公司","direction":"支出","cents":4400,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-09"}}');
INSERT INTO observations VALUES('cfc0eb681268e87d60564d8d2ae303973035a17dbf5e5c180e09773c0928e1e3','625dfca211a80c11169abaff3fd26c46568f84a8f751dc8e2d4753751a236b60','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-11","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成名同店","description":"支付宝-合成名同店","direction":"支出","cents":5500,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-12"}}');
INSERT INTO observations VALUES('d3412bf45cf237ef0d89691c25f7b625d6eb25306f79b08e3a902c71a23e0f6e','df1115d95d0f112398ce495e0526d94acd86a30c26ed2e2603e610d3e9af1fff','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-12","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成撤销店","description":"支付宝-合成撤销店","direction":"支出","cents":6600,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-13"}}');
INSERT INTO observations VALUES('04203fe4141606d7e615f6afea5db8b035edf83ef4c8fb7640aae880b81241b1','28c82a43a3cac983486c6c2f4b78f220d948ba228cf8503fd8f79400f00a6c76','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-13","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成确认店","description":"支付宝-合成确认店","direction":"支出","cents":7700,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-14"}}');
INSERT INTO observations VALUES('9d7c0cb9e722da54257b4f4e0fdfd22799382bb6cf524daf597425d46c93e2da','f3135d9a2948290aef8cc4178803acc595c5053fe33105f42ab3216188a86e61','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-14","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成规则有限公司","description":"支付宝-合成规则有限公司","direction":"支出","cents":8800,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-15"}}');
INSERT INTO observations VALUES('7f3322747dbcc874ae031a24750f3722f108ec7e2bd855a742a48399f6e8002b','97373b4051b701585869882103032be5dd04caa99b2b6d7d8a68a3c9f5506cca','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-15","type":"purchase","status":"posted","method":"8848","counterparty":"支付宝-合成备注有限公司","description":"支付宝-合成备注有限公司","direction":"支出","cents":9900,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-16"}}');
INSERT INTO observations VALUES('b2763efea26b935ca5f05319ca288e119506e3f86e149db22b04dd17d1a7a56f','509e681fbb0e776d17bd21d7e71fdba685f0ee94931d51b94b1bf58984eedd52','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-09","type":"refund","status":"posted","method":"8848","counterparty":"支付宝-合成餐饮有限公司","description":"支付宝-合成餐饮有限公司","direction":"收入","cents":300,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-10"}}');
INSERT INTO observations VALUES('6d75f56d6fb588612269977a69491fe9f49f64d0611c8266f9194f844f231e01','1537be6b8f75242a28e891a04676b49a58e90cdb1f3d0a933a80c9db0c774f1c','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-10","type":"purchase","status":"posted","method":"8848","counterparty":"合成航空公司","description":"合成航空公司","direction":"支出","cents":12000,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-11"}}');
INSERT INTO observations VALUES('a2f9af2dd39b12ab36ba14b0bcf25c851952faf7b352ca77212228f2b70ff82d','40969e8c5e8f5c7228f001a372abcc9aa87cb36474f12ac600b36f09ca8a3b7c','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-17","type":"refund","status":"posted","method":"8848","counterparty":"合成航空公司","description":"合成航空公司","direction":"收入","cents":2000,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-18"}}');
INSERT INTO observations VALUES('c0da4c0c9cf23a6d5bc12aee38b549202a040afa90006a3fe6e134ede664515f','f0010aa9152c895837ad928140a4e9b6e71efb134745be43c90f11ad7239a961','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-18","type":"refund","status":"posted","method":"8848","counterparty":"合成无源公司","description":"合成无源公司","direction":"收入","cents":900,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-19"}}');
INSERT INTO observations VALUES('e4dbcf933dcb6483d9b0ca28c9b27dc6e6b2e4df30fe399db2db37b868eac6e4','c0df85766598fa7183eca6e5925fcbbbbe2bd3a756a0a1879d1070bf73436d34','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','1bf07ef4197b40a1edecb997c8612f12733faa41f7599efe5441b4c2d04a9e3a','2026-01-31','posted','{"providerId":"","originalId":"","merchantRef":"","date":"2026-01-19","type":"refund","status":"posted","method":"8848","counterparty":"合成手动公司","description":"合成手动公司","direction":"收入","cents":500,"fee":0,"card":{"currency":"CNY","postedAt":"2026-01-20"}}');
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
    "parentId" TEXT,
    CONSTRAINT "transactions_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "source_records" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO transactions VALUES('01dee683b757a99289c424d1a6d4b0ba2acad8a190b57a7b8d81f17b32c89a33','01dee683b757a99289c424d1a6d4b0ba2acad8a190b57a7b8d81f17b32c89a33','expense','posted',NULL,'2026-01-08 12:00:00',4400,'CNY',NULL,NULL,'合成甲店','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('02ed75055466b842f8b701876d7aa864c4574a22439c506fa1aa233f3e298d98','02ed75055466b842f8b701876d7aa864c4574a22439c506fa1aa233f3e298d98','expense','posted',NULL,'2026-01-16 12:00:00',700,'CNY',NULL,NULL,'合成车行','合成商品','爱车养车',NULL,NULL,NULL);
INSERT INTO transactions VALUES('24343f16a088193993b968363f45aceaf55499952374070d83ecb03bdfc673fb','24343f16a088193993b968363f45aceaf55499952374070d83ecb03bdfc673fb','income','posted',NULL,'2026-01-16 12:00:00',23,'CNY',NULL,NULL,'余额宝','余额宝-2026.01.15-收益发放','理财收益',NULL,NULL,NULL);
INSERT INTO transactions VALUES('2afb47a0f349a393efa3fe392618de102b5a6b326b44c38e7c6cfc54e798b2d6','2afb47a0f349a393efa3fe392618de102b5a6b326b44c38e7c6cfc54e798b2d6','expense','posted',NULL,'2026-01-13 12:00:00',7700,'CNY',NULL,NULL,'合成确认店','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('4077d9b7353642eff7a88c5410576af822217d216e285e1447c70fc15242d2e0','4077d9b7353642eff7a88c5410576af822217d216e285e1447c70fc15242d2e0','expense','posted',NULL,'2026-01-08 12:00:00',4400,'CNY',NULL,NULL,'合成乙店','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('6059bb4bfdb2ade72adc02434f6274f5868b7b28cf1b891763706411512fdeb9','6059bb4bfdb2ade72adc02434f6274f5868b7b28cf1b891763706411512fdeb9','expense','posted',NULL,'2026-01-06 18:00:00',2200,'CNY',NULL,NULL,'合成便利','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','expense','posted',NULL,'2026-01-11 12:00:00',5500,'CNY',NULL,NULL,'合成名同店','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('73161459f0e166e08a91074424ae579939b4bec2d65cda8f7022075097260d96','73161459f0e166e08a91074424ae579939b4bec2d65cda8f7022075097260d96','expense','posted',NULL,'2026-01-14 12:00:00',8800,'CNY',NULL,NULL,'合成规则店','合成商品','文化休闲',NULL,NULL,NULL);
INSERT INTO transactions VALUES('769ccceb220463b94fdb40a618d1f664bcae9775f8421f24c4539d85ab4765f8','769ccceb220463b94fdb40a618d1f664bcae9775f8421f24c4539d85ab4765f8','income','posted',NULL,'2026-01-16 12:00:00',800,'CNY',NULL,NULL,'合成来源','合成商品','收入',NULL,NULL,NULL);
INSERT INTO transactions VALUES('77b0398826ce7c53cbc1123a63cbf629de1020820f13e742574aaacc3e39197a','77b0398826ce7c53cbc1123a63cbf629de1020820f13e742574aaacc3e39197a','refund','posted',NULL,'2026-01-09 12:00:00',300,'CNY',NULL,NULL,'合成小店','合成商品','服装鞋帽',NULL,NULL,'cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51');
INSERT INTO transactions VALUES('7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef','7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef','expense','posted',NULL,'2026-01-13 12:00:00',7700,'CNY',NULL,NULL,'合成确认店','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('b3068160ec4050586a92525a0470a97bf593d894e6af4afb8c61caf4004ac50e','b3068160ec4050586a92525a0470a97bf593d894e6af4afb8c61caf4004ac50e','expense','posted',NULL,'2026-01-07 12:00:00',3300,'CNY',NULL,NULL,'合*','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('cf1b9025d960d0b5e85530001f57d070dbf52de3d498611b933696f373c17312','cf1b9025d960d0b5e85530001f57d070dbf52de3d498611b933696f373c17312','expense','posted',NULL,'2026-01-15 12:00:00',9900,'CNY',NULL,NULL,'合成备注店','合成商品','文化休闲',NULL,NULL,NULL);
INSERT INTO transactions VALUES('cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51','cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51','expense','posted',NULL,'2026-01-05 12:00:00',1100,'CNY',NULL,NULL,'合成小店','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('e93428d89e5671b3391021dec6d99a709937f207c1202812a2f37a643afaec7c','e93428d89e5671b3391021dec6d99a709937f207c1202812a2f37a643afaec7c','expense','posted',NULL,'2026-01-06 12:00:00',2200,'CNY',NULL,NULL,'合成便利','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7','efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7','expense','posted',NULL,'2026-01-12 12:00:00',6600,'CNY',NULL,NULL,'合成撤销店','合成商品','服装鞋帽',NULL,NULL,NULL);
INSERT INTO transactions VALUES('1537be6b8f75242a28e891a04676b49a58e90cdb1f3d0a933a80c9db0c774f1c','1537be6b8f75242a28e891a04676b49a58e90cdb1f3d0a933a80c9db0c774f1c','expense','posted',NULL,'2026-01-10',12000,'CNY',NULL,NULL,'合成航空公司','合成航空公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('24c198d5bf7e783dc8b26d0965a634e0cfa8e90664f40ecc51f7a5a6764dd09b','24c198d5bf7e783dc8b26d0965a634e0cfa8e90664f40ecc51f7a5a6764dd09b','expense','posted',NULL,'2026-01-06',2200,'CNY',NULL,NULL,'支付宝-合成零售有限公司','支付宝-合成零售有限公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('28c82a43a3cac983486c6c2f4b78f220d948ba228cf8503fd8f79400f00a6c76','28c82a43a3cac983486c6c2f4b78f220d948ba228cf8503fd8f79400f00a6c76','expense','posted',NULL,'2026-01-13',7700,'CNY',NULL,NULL,'支付宝-合成确认店','支付宝-合成确认店',NULL,NULL,'7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef',NULL);
INSERT INTO transactions VALUES('40969e8c5e8f5c7228f001a372abcc9aa87cb36474f12ac600b36f09ca8a3b7c','40969e8c5e8f5c7228f001a372abcc9aa87cb36474f12ac600b36f09ca8a3b7c','refund','posted','unlinked_refund','2026-01-17',2000,'CNY',NULL,NULL,'合成航空公司','合成航空公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('4b20c1d235d950f1ddfeb739ba1bf6675c558ff47f8918f42ae9018192f191cf','4b20c1d235d950f1ddfeb739ba1bf6675c558ff47f8918f42ae9018192f191cf','expense','posted',NULL,'2026-01-05',1100,'CNY',NULL,NULL,'支付宝-合成餐饮有限公司','支付宝-合成餐饮有限公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('509e681fbb0e776d17bd21d7e71fdba685f0ee94931d51b94b1bf58984eedd52','509e681fbb0e776d17bd21d7e71fdba685f0ee94931d51b94b1bf58984eedd52','refund','posted','unlinked_refund','2026-01-09',300,'CNY',NULL,NULL,'支付宝-合成餐饮有限公司','支付宝-合成餐饮有限公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('625dfca211a80c11169abaff3fd26c46568f84a8f751dc8e2d4753751a236b60','625dfca211a80c11169abaff3fd26c46568f84a8f751dc8e2d4753751a236b60','expense','posted',NULL,'2026-01-11',5500,'CNY',NULL,NULL,'支付宝-合成名同店','支付宝-合成名同店',NULL,NULL,'6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a',NULL);
INSERT INTO transactions VALUES('8cb8ecf1e84bfdb10fb81ab4d2e001c42e32968f57a1bd43f9e4be7e3bd79a31','8cb8ecf1e84bfdb10fb81ab4d2e001c42e32968f57a1bd43f9e4be7e3bd79a31','expense','posted',NULL,'2026-01-06',2200,'CNY',NULL,NULL,'支付宝-合成零售有限公司','支付宝-合成零售有限公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('97373b4051b701585869882103032be5dd04caa99b2b6d7d8a68a3c9f5506cca','97373b4051b701585869882103032be5dd04caa99b2b6d7d8a68a3c9f5506cca','expense','posted',NULL,'2026-01-15',9900,'CNY',NULL,NULL,'支付宝-合成备注有限公司','支付宝-合成备注有限公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('c0df85766598fa7183eca6e5925fcbbbbe2bd3a756a0a1879d1070bf73436d34','c0df85766598fa7183eca6e5925fcbbbbe2bd3a756a0a1879d1070bf73436d34','refund','posted',NULL,'2026-01-19',500,'CNY',NULL,NULL,'合成手动公司','合成手动公司',NULL,NULL,NULL,'6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a');
INSERT INTO transactions VALUES('cab7eb956cef820a86d42006215ee2c7d8adf4b634ae46af93f8765f3dde31c6','cab7eb956cef820a86d42006215ee2c7d8adf4b634ae46af93f8765f3dde31c6','expense','posted',NULL,'2026-01-07',3300,'CNY',NULL,NULL,'支付宝-合成某某百货经营部','支付宝-合成某某百货经营部',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('df1115d95d0f112398ce495e0526d94acd86a30c26ed2e2603e610d3e9af1fff','df1115d95d0f112398ce495e0526d94acd86a30c26ed2e2603e610d3e9af1fff','expense','posted',NULL,'2026-01-12',6600,'CNY',NULL,NULL,'支付宝-合成撤销店','支付宝-合成撤销店',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('e2fad5bedfa4e9ee4d7d06e70d426857407cd8862fa2aad14f69b4142c80fb41','e2fad5bedfa4e9ee4d7d06e70d426857407cd8862fa2aad14f69b4142c80fb41','expense','posted',NULL,'2026-01-08',4400,'CNY',NULL,NULL,'支付宝-合成丙有限公司','支付宝-合成丙有限公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('f0010aa9152c895837ad928140a4e9b6e71efb134745be43c90f11ad7239a961','f0010aa9152c895837ad928140a4e9b6e71efb134745be43c90f11ad7239a961','refund','posted','unlinked_refund','2026-01-18',900,'CNY',NULL,NULL,'合成无源公司','合成无源公司',NULL,NULL,NULL,NULL);
INSERT INTO transactions VALUES('f3135d9a2948290aef8cc4178803acc595c5053fe33105f42ab3216188a86e61','f3135d9a2948290aef8cc4178803acc595c5053fe33105f42ab3216188a86e61','expense','posted',NULL,'2026-01-14',8800,'CNY',NULL,NULL,'支付宝-合成规则有限公司','支付宝-合成规则有限公司',NULL,NULL,NULL,NULL);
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
INSERT INTO postings VALUES('cmxyhfcm4000057zy2jwjl1am','01dee683b757a99289c424d1a6d4b0ba2acad8a190b57a7b8d81f17b32c89a33','bank:招商银行:8848',-4400,'CNY','2026-01-08 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000157zyzg72yyhx','02ed75055466b842f8b701876d7aa864c4574a22439c506fa1aa233f3e298d98','alipay-balance',-700,'CNY','2026-01-16 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000257zyhzu7zd6c','24343f16a088193993b968363f45aceaf55499952374070d83ecb03bdfc673fb','alipay-fund',23,'CNY','2026-01-16 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000357zyhejirnjd','2afb47a0f349a393efa3fe392618de102b5a6b326b44c38e7c6cfc54e798b2d6','bank:招商银行:8848',-7700,'CNY','2026-01-13 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000457zytgx001uc','4077d9b7353642eff7a88c5410576af822217d216e285e1447c70fc15242d2e0','bank:招商银行:8848',-4400,'CNY','2026-01-08 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000557zykmzs3hx6','6059bb4bfdb2ade72adc02434f6274f5868b7b28cf1b891763706411512fdeb9','bank:招商银行:8848',-2200,'CNY','2026-01-06 18:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000657zyrwy2shku','6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','bank:招商银行:8848',-5500,'CNY','2026-01-11 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000757zy4nszl1ua','73161459f0e166e08a91074424ae579939b4bec2d65cda8f7022075097260d96','bank:招商银行:8848',-8800,'CNY','2026-01-14 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000857zy4waf026m','769ccceb220463b94fdb40a618d1f664bcae9775f8421f24c4539d85ab4765f8','alipay-balance',800,'CNY','2026-01-16 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000957zype1xee3e','77b0398826ce7c53cbc1123a63cbf629de1020820f13e742574aaacc3e39197a','bank:招商银行:8848',300,'CNY','2026-01-09 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000a57zyghix0tzp','7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef','bank:招商银行:8848',-7700,'CNY','2026-01-13 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000b57zyoxw6mf3z','b3068160ec4050586a92525a0470a97bf593d894e6af4afb8c61caf4004ac50e','bank:招商银行:8848',-3300,'CNY','2026-01-07 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000c57zyn8jp7lvy','cf1b9025d960d0b5e85530001f57d070dbf52de3d498611b933696f373c17312','bank:招商银行:8848',-9900,'CNY','2026-01-15 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000d57zy7l36rfs4','cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51','bank:招商银行:8848',-1100,'CNY','2026-01-05 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000e57zy2qqhjm6y','e93428d89e5671b3391021dec6d99a709937f207c1202812a2f37a643afaec7c','bank:招商银行:8848',-2200,'CNY','2026-01-06 12:00:00');
INSERT INTO postings VALUES('cmxyhfcm4000f57zyvsih295a','efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7','bank:招商银行:8848',-6600,'CNY','2026-01-12 12:00:00');
INSERT INTO postings VALUES('cmxyhfcn0000g57zyeg8j0afz','1537be6b8f75242a28e891a04676b49a58e90cdb1f3d0a933a80c9db0c774f1c','bank:招商银行:8848',-12000,'CNY','2026-01-10');
INSERT INTO postings VALUES('cmxyhfcn0000h57zyojdcubnn','24c198d5bf7e783dc8b26d0965a634e0cfa8e90664f40ecc51f7a5a6764dd09b','bank:招商银行:8848',-2200,'CNY','2026-01-06');
INSERT INTO postings VALUES('cmxyhfcn0000i57zypsfckju9','28c82a43a3cac983486c6c2f4b78f220d948ba228cf8503fd8f79400f00a6c76','bank:招商银行:8848',-7700,'CNY','2026-01-13');
INSERT INTO postings VALUES('cmxyhfcn0000j57zycqs4nnvn','40969e8c5e8f5c7228f001a372abcc9aa87cb36474f12ac600b36f09ca8a3b7c','bank:招商银行:8848',2000,'CNY','2026-01-17');
INSERT INTO postings VALUES('cmxyhfcn0000k57zyn08ubqcd','4b20c1d235d950f1ddfeb739ba1bf6675c558ff47f8918f42ae9018192f191cf','bank:招商银行:8848',-1100,'CNY','2026-01-05');
INSERT INTO postings VALUES('cmxyhfcn0000l57zyle0ch0vv','509e681fbb0e776d17bd21d7e71fdba685f0ee94931d51b94b1bf58984eedd52','bank:招商银行:8848',300,'CNY','2026-01-09');
INSERT INTO postings VALUES('cmxyhfcn0000m57zyt0zphugx','625dfca211a80c11169abaff3fd26c46568f84a8f751dc8e2d4753751a236b60','bank:招商银行:8848',-5500,'CNY','2026-01-11');
INSERT INTO postings VALUES('cmxyhfcn0000n57zyxvgx5j8b','8cb8ecf1e84bfdb10fb81ab4d2e001c42e32968f57a1bd43f9e4be7e3bd79a31','bank:招商银行:8848',-2200,'CNY','2026-01-06');
INSERT INTO postings VALUES('cmxyhfcn0000o57zyddb2xwzm','97373b4051b701585869882103032be5dd04caa99b2b6d7d8a68a3c9f5506cca','bank:招商银行:8848',-9900,'CNY','2026-01-15');
INSERT INTO postings VALUES('cmxyhfcn0000p57zyfln4upcb','c0df85766598fa7183eca6e5925fcbbbbe2bd3a756a0a1879d1070bf73436d34','bank:招商银行:8848',500,'CNY','2026-01-19');
INSERT INTO postings VALUES('cmxyhfcn0000q57zyvzbx0kqu','cab7eb956cef820a86d42006215ee2c7d8adf4b634ae46af93f8765f3dde31c6','bank:招商银行:8848',-3300,'CNY','2026-01-07');
INSERT INTO postings VALUES('cmxyhfcn0000r57zy92vk404f','df1115d95d0f112398ce495e0526d94acd86a30c26ed2e2603e610d3e9af1fff','bank:招商银行:8848',-6600,'CNY','2026-01-12');
INSERT INTO postings VALUES('cmxyhfcn0000s57zywbuzbwom','e2fad5bedfa4e9ee4d7d06e70d426857407cd8862fa2aad14f69b4142c80fb41','bank:招商银行:8848',-4400,'CNY','2026-01-08');
INSERT INTO postings VALUES('cmxyhfcn0000t57zy5xuj8pyc','f0010aa9152c895837ad928140a4e9b6e71efb134745be43c90f11ad7239a961','bank:招商银行:8848',900,'CNY','2026-01-18');
INSERT INTO postings VALUES('cmxyhfcn0000u57zyw6csbgod','f3135d9a2948290aef8cc4178803acc595c5053fe33105f42ab3216188a86e61','bank:招商银行:8848',-8800,'CNY','2026-01-14');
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
INSERT INTO transaction_annotations VALUES('97373b4051b701585869882103032be5dd04caa99b2b6d7d8a68a3c9f5506cca',1,'housing','合成备注','2026-12-22T09:09:06.914+00:00','2026-12-22T09:09:06.915+00:00');
CREATE TABLE IF NOT EXISTS "classifications" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT,
    "source" TEXT,
    "ruleId" TEXT,
    "label" TEXT,
    "kind" TEXT NOT NULL
);
INSERT INTO classifications VALUES('01dee683b757a99289c424d1a6d4b0ba2acad8a190b57a7b8d81f17b32c89a33','food-2','ai',NULL,'合成甲店','expense');
INSERT INTO classifications VALUES('02ed75055466b842f8b701876d7aa864c4574a22439c506fa1aa233f3e298d98','food-2','ai',NULL,'合成车行','expense');
INSERT INTO classifications VALUES('24343f16a088193993b968363f45aceaf55499952374070d83ecb03bdfc673fb',NULL,NULL,NULL,'余额宝','income');
INSERT INTO classifications VALUES('2afb47a0f349a393efa3fe392618de102b5a6b326b44c38e7c6cfc54e798b2d6','food-2','ai',NULL,'合成确认店','expense');
INSERT INTO classifications VALUES('4077d9b7353642eff7a88c5410576af822217d216e285e1447c70fc15242d2e0','food-2','ai',NULL,'合成乙店','expense');
INSERT INTO classifications VALUES('6059bb4bfdb2ade72adc02434f6274f5868b7b28cf1b891763706411512fdeb9','food-2','ai',NULL,'合成便利','expense');
INSERT INTO classifications VALUES('6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','food-2','ai',NULL,'合成名同店','expense');
INSERT INTO classifications VALUES('73161459f0e166e08a91074424ae579939b4bec2d65cda8f7022075097260d96','leisure-1','provider',NULL,'合成规则店','expense');
INSERT INTO classifications VALUES('769ccceb220463b94fdb40a618d1f664bcae9775f8421f24c4539d85ab4765f8',NULL,NULL,NULL,'合成来源','income');
INSERT INTO classifications VALUES('7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef','food-2','ai',NULL,'合成确认店','expense');
INSERT INTO classifications VALUES('b3068160ec4050586a92525a0470a97bf593d894e6af4afb8c61caf4004ac50e',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('cf1b9025d960d0b5e85530001f57d070dbf52de3d498611b933696f373c17312','leisure-1','provider',NULL,'合成备注店','expense');
INSERT INTO classifications VALUES('cfcab0f26c5a936d2d7e4990af8122f65e54922e1c3dee807f73ec20cba1ff51','food-2','ai',NULL,'合成小店','expense');
INSERT INTO classifications VALUES('e93428d89e5671b3391021dec6d99a709937f207c1202812a2f37a643afaec7c','food-2','ai',NULL,'合成便利','expense');
INSERT INTO classifications VALUES('efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7','food-2','ai',NULL,'合成撤销店','expense');
INSERT INTO classifications VALUES('1537be6b8f75242a28e891a04676b49a58e90cdb1f3d0a933a80c9db0c774f1c','food-2','ai',NULL,'合成航空公司','expense');
INSERT INTO classifications VALUES('24c198d5bf7e783dc8b26d0965a634e0cfa8e90664f40ecc51f7a5a6764dd09b','food-2','ai',NULL,'支付宝-合成零售有限公司','expense');
INSERT INTO classifications VALUES('40969e8c5e8f5c7228f001a372abcc9aa87cb36474f12ac600b36f09ca8a3b7c',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('4b20c1d235d950f1ddfeb739ba1bf6675c558ff47f8918f42ae9018192f191cf','food-2','ai',NULL,'支付宝-合成餐饮有限公司','expense');
INSERT INTO classifications VALUES('509e681fbb0e776d17bd21d7e71fdba685f0ee94931d51b94b1bf58984eedd52',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('8cb8ecf1e84bfdb10fb81ab4d2e001c42e32968f57a1bd43f9e4be7e3bd79a31','food-2','ai',NULL,'支付宝-合成零售有限公司','expense');
INSERT INTO classifications VALUES('97373b4051b701585869882103032be5dd04caa99b2b6d7d8a68a3c9f5506cca','housing','rule','236077f2-4dd2-4641-b067-4b9b68d57bb6','支付宝-合成备注有限公司','expense');
INSERT INTO classifications VALUES('cab7eb956cef820a86d42006215ee2c7d8adf4b634ae46af93f8765f3dde31c6','food-2','ai',NULL,'支付宝-合成某某百货经营部','expense');
INSERT INTO classifications VALUES('e2fad5bedfa4e9ee4d7d06e70d426857407cd8862fa2aad14f69b4142c80fb41','food-2','ai',NULL,'支付宝-合成丙有限公司','expense');
INSERT INTO classifications VALUES('f0010aa9152c895837ad928140a4e9b6e71efb134745be43c90f11ad7239a961',NULL,NULL,NULL,NULL,'expense');
INSERT INTO classifications VALUES('f3135d9a2948290aef8cc4178803acc595c5053fe33105f42ab3216188a86e61','shopping','rule','9fa5507d-e83c-4bbf-ad8e-a63847dfe551','支付宝-合成规则有限公司','expense');
INSERT INTO classifications VALUES('df1115d95d0f112398ce495e0526d94acd86a30c26ed2e2603e610d3e9af1fff','food-2','ai',NULL,'支付宝-合成撤销店','expense');
CREATE TABLE IF NOT EXISTS "category_rules" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "field" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "createdFrom" TEXT NOT NULL
);
INSERT INTO category_rules VALUES('9fa5507d-e83c-4bbf-ad8e-a63847dfe551','counterparty','equals','支付宝-合成规则有限公司','shopping',0,'learned');
INSERT INTO category_rules VALUES('236077f2-4dd2-4641-b067-4b9b68d57bb6','counterparty','equals','支付宝-合成备注有限公司','housing',0,'learned');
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
INSERT INTO match_decisions VALUES('5678afb3c3dee957d59edf62534a1a710c12e6cd52daf5d5deefb8e41a79a7bd','6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','625dfca211a80c11169abaff3fd26c46568f84a8f751dc8e2d4753751a236b60','auto','{"before":{},"after":{},"legs":[],"added":[],"witness":"cmxyhfcm4000657zyrwy2shku"}');
INSERT INTO match_decisions VALUES('626f95ac668d7162c7e0a9e477fafced404c95559df290a7cedef4518e2548ac','efa315049bf3c0d4d736a698db74dd9be97e1e136b78d2014deba010eb8efff7','df1115d95d0f112398ce495e0526d94acd86a30c26ed2e2603e610d3e9af1fff','undone',NULL);
INSERT INTO match_decisions VALUES('2bdf3b4e563e394c9b87949c17c45db55b173e909b7df4b9f09acf47c4a7b5ac','7e2524b98d98c3a6a4db3a1765b49c0757c08a1bd67bd2c9798a3fe77f18a1ef','28c82a43a3cac983486c6c2f4b78f220d948ba228cf8503fd8f79400f00a6c76','confirmed','{"before":{},"after":{},"legs":[],"added":[],"witness":"cmxyhfcm4000a57zyghix0tzp"}');
CREATE TABLE IF NOT EXISTS "owner_corrections" (
    "eventId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("eventId", "field")
);
INSERT INTO owner_corrections VALUES('c0df85766598fa7183eca6e5925fcbbbbe2bd3a756a0a1879d1070bf73436d34','parent','6cd1dd95e188f4b1638b0225d1b33a11a94bb536ad8371419f074ff1c807b54a','2026-12-22T09:09:06.896+00:00');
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
INSERT INTO merchant_ai_decisions VALUES('合成乙店','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成便利','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成名同店','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成小店','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成撤销店','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成甲店','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成确认店','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成航空公司','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('合成车行','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成丙有限公司','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成备注有限公司','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成撤销店','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成某某百货经营部','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成规则有限公司','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成零售有限公司','expense','food-2',1);
INSERT INTO merchant_ai_decisions VALUES('支付宝-合成餐饮有限公司','expense','food-2',1);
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
