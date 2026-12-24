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
INSERT INTO _prisma_migrations VALUES('620e4a74-e70a-46e8-86e2-497b80080ed4','03c2a6a9249d7c2e4cdeac40b73e63c3709d92015660932b50eddd2e429d60f6',1797945328926,'20261222000000_m1',NULL,NULL,1797945328925,1);
INSERT INTO _prisma_migrations VALUES('e28e3607-743f-45ab-8559-246ec680c0b1','338fff6ac0b07893a54be941926ef46576b652e463094d74f360dae320f4c05e',1797945328927,'20261223010000_m2_metrics',NULL,NULL,1797945328927,1);
INSERT INTO _prisma_migrations VALUES('52a14fba-7933-40f2-9f24-5cdbf42448b6','2b05623e774679e9a7677b0fd236e84012e1e614a90bb83a8564986b6a286f15',1797945328928,'20261223020000_m3_matching',NULL,NULL,1797945328928,1);
INSERT INTO _prisma_migrations VALUES('7dd12791-9614-4c97-aa79-da1f46a8a536','3f7df42b8e9d3a563313e475513f6290d8a3fb23fb9ab2c47b2e31a8b1fc4084',1797945328928,'20261223030000_m4_investments',NULL,NULL,1797945328928,1);
INSERT INTO _prisma_migrations VALUES('81421bb2-5213-4823-9ed8-85b41b5c9c54','25bba382cf964ebe2d1ec7ae7bbc5ad18a6611474821ae3c8aee0b1c32819116',1797945328929,'20261223040000_m5_jobs',NULL,NULL,1797945328929,1);
INSERT INTO _prisma_migrations VALUES('2e0c5e66-c619-4dc7-bd85-7d8095eac736','a7248777d4c2a38000bc6979294db857249def0efd7f47d57d9fb2a392395d65',1797945328929,'20261223050000_merchant_ai',NULL,NULL,1797945328929,1);
INSERT INTO _prisma_migrations VALUES('89570958-ec00-41bc-b735-0f9dbc6f02dc','7c25103212fad6d7a1105b1248847951d9b0c98ab54f6c0408d3c0d69a1903fb',1797945328930,'20261223060000_card_matching',NULL,NULL,1797945328930,1);
INSERT INTO _prisma_migrations VALUES('f6765749-d5f5-4f4f-94d3-d4d22f317d89','73db128870cd875b61e72c3389195ea57f83e137520c1c8307fc7895cd034475',1797945328930,'20261223070000_wallet_moves',NULL,NULL,1797945328930,1);
INSERT INTO _prisma_migrations VALUES('f3845afe-8623-43d5-a946-ded528274b6f','592dc86e8e6f064013d261081030904e2b1e3fa38d16d8c5726a0128fd9f1f85',1797945328931,'20261223080000_fund_holdings',NULL,NULL,1797945328931,1);
INSERT INTO _prisma_migrations VALUES('23dc5644-feb6-489c-9297-adb0ba64d8e4','4f3cd99ac15a8c9b1890fb499800b258c9098210076c9d0b47ef7cc309711cd8',1797945328932,'20261223090000_auto_category',NULL,NULL,1797945328932,1);
INSERT INTO _prisma_migrations VALUES('7357b0e3-8f4b-43e2-97d0-078b7a521eff','ed32d79e8d1fe9ff0ddf14bfee4aa7f54cce9f849b7a20bee8c081cc1b011f5b',1797945328932,'20261223100000_net_worth',NULL,NULL,1797945328932,1);
CREATE TABLE IF NOT EXISTS "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto'
, "dashboardGroup" TEXT, "institution" TEXT, "last4" TEXT, "currency" TEXT NOT NULL DEFAULT 'CNY', "repaymentDay" INTEGER);
INSERT INTO accounts VALUES('alipay-fund','余额宝','fund','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('in-transit','在途资金','clearing','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('bank:招商银行:5500','招商银行 5500','bank','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('alipay-balance','支付宝余额','wallet','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('huabei','花呗','liability','auto',NULL,NULL,NULL,'CNY',NULL);
CREATE TABLE IF NOT EXISTS "import_batches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "error" TEXT,
    "coverage" TEXT
);
INSERT INTO import_batches VALUES('2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','alipay.csv','completed','2026-12-22T13:15:29.475+00:00','2026-12-22T13:15:29.654+00:00',NULL,'[{"hash":"2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e","source":"alipay","parsed":22,"skipped":0,"rejected":0,"headerTotal":22,"coverageNote":null}]');
INSERT INTO import_batches VALUES('80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','cmb.pdf','completed','2026-12-22T13:15:29.676+00:00','2026-12-22T13:15:30.762+00:00',NULL,'[{"hash":"80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf","source":"cmb_debit","parsed":5,"skipped":0,"rejected":0,"headerTotal":null,"coverageNote":null}]');
CREATE TABLE IF NOT EXISTS "source_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceAccount" TEXT NOT NULL,
    "providerId" TEXT,
    "contentHash" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL
);
INSERT INTO source_records VALUES('e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','alipay','alipay','p1','e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e',1);
INSERT INTO source_records VALUES('9621435fcd6501035c202f54088401e0e40623d09870fee0ff50581260c1f957','alipay','alipay','p2','9621435fcd6501035c202f54088401e0e40623d09870fee0ff50581260c1f957',1);
INSERT INTO source_records VALUES('62e0d4910b88105d63a0ab1de7fb1586c040a1e0d027c00179916f6898d4e366','alipay','alipay','p3','62e0d4910b88105d63a0ab1de7fb1586c040a1e0d027c00179916f6898d4e366',1);
INSERT INTO source_records VALUES('3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988','alipay','alipay','p4','3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988',1);
INSERT INTO source_records VALUES('01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f','alipay','alipay','7777777777777777777777777777','01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f',1);
INSERT INTO source_records VALUES('d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084','alipay','alipay','p5','d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084',1);
INSERT INTO source_records VALUES('77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','alipay','alipay','p6','77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea',1);
INSERT INTO source_records VALUES('a70c02b1c7af05bd1c315fe57ec71db4cf751dd7f27dc02aaadb6a53861f05bd','alipay','alipay','7777777777777777777777777777_1','a70c02b1c7af05bd1c315fe57ec71db4cf751dd7f27dc02aaadb6a53861f05bd',1);
INSERT INTO source_records VALUES('9d6b4c7574041a14a7a0490d6a39d7c3905a04be8a4a14dad9386f36bc7d43e3','alipay','alipay','p7','9d6b4c7574041a14a7a0490d6a39d7c3905a04be8a4a14dad9386f36bc7d43e3',1);
INSERT INTO source_records VALUES('6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','alipay','alipay','p8','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f',1);
INSERT INTO source_records VALUES('62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c','alipay','alipay','p9','62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c',1);
INSERT INTO source_records VALUES('da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28','alipay','alipay','8888888888888888888888888888','da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28',1);
INSERT INTO source_records VALUES('125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86','alipay','alipay','p10','125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86',1);
INSERT INTO source_records VALUES('79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56','alipay','alipay','p11','79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56',1);
INSERT INTO source_records VALUES('0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','alipay','alipay','p12','0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048',1);
INSERT INTO source_records VALUES('e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a','alipay','alipay','p13','e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a',1);
INSERT INTO source_records VALUES('f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c','alipay','alipay','p14','f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c',1);
INSERT INTO source_records VALUES('1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac','alipay','alipay','p15','1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac',1);
INSERT INTO source_records VALUES('7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','alipay','alipay','p16','7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031',1);
INSERT INTO source_records VALUES('f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a','alipay','alipay','p17','f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a',1);
INSERT INTO source_records VALUES('ae9434a6a41e192cd184daf0c2c648e5d726017088460bc7358d4c70c92b9251','alipay','alipay','p18','ae9434a6a41e192cd184daf0c2c648e5d726017088460bc7358d4c70c92b9251',1);
INSERT INTO source_records VALUES('7c6580e7098373480fd1c3dcc686d80e971180690c8978829132036fa89a7d8e','alipay','alipay','p19','7c6580e7098373480fd1c3dcc686d80e971180690c8978829132036fa89a7d8e',1);
INSERT INTO source_records VALUES('98a5c494a3e06d5f95baaab0c47eb870e6d4ebee2547884aaa7de365a62e263d','cmb_debit','cmb_debit:5500','bb43fbe22762e829f4562200c912cc5c3370634fe263dc29c3c68d529de89b07','98a5c494a3e06d5f95baaab0c47eb870e6d4ebee2547884aaa7de365a62e263d',1);
INSERT INTO source_records VALUES('13f23d91baeed3b8693beeeea1780a67812c2b393d10160a04c3ec150cb35cd3','cmb_debit','cmb_debit:5500','57257b32a1ae23d799c5194b84ca92c3949ba66b043f059cd5f1e074894179b6','13f23d91baeed3b8693beeeea1780a67812c2b393d10160a04c3ec150cb35cd3',1);
INSERT INTO source_records VALUES('5bd4979c8af364490bd6ea01b81de08e473a98afbda22e1ec30eba8c85124bce','cmb_debit','cmb_debit:5500','8ebc4be2da3f46e014562ac8389422b4a12330be71a2b424772c4a4b5cc0efe8','5bd4979c8af364490bd6ea01b81de08e473a98afbda22e1ec30eba8c85124bce',1);
INSERT INTO source_records VALUES('fde36d39b609b7f3fbe2c178b7f1f97d1402ee21df7d2bb45bd43036083a3b11','cmb_debit','cmb_debit:5500','bea132306faadec884d17d1cb5ccbbcc48479d0ef4a055dcb9eba4ffd6efe3d0','fde36d39b609b7f3fbe2c178b7f1f97d1402ee21df7d2bb45bd43036083a3b11',1);
INSERT INTO source_records VALUES('7e8e0364b472eca91cf18694468282dc189bbbc558ff92df56c9517a25243f0d','cmb_debit','cmb_debit:5500','b466af671ecdc7761c4fae5e3d58d45d29b7a0070e792dda866606f650c0cdfe','7e8e0364b472eca91cf18694468282dc189bbbc558ff92df56c9517a25243f0d',1);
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
INSERT INTO observations VALUES('55d862c5df6413a6b5ac771ca6b8822960c4013042e5676eeb1030a245202254','e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-01-02 12:00:00","type":"投资理财","status":"交易成功","providerId":"p1","originalId":"","fee":0,"cents":90000,"merchantRef":"","method":"招商银行储蓄卡(5500)","counterparty":"合成账户","description":"余额宝-转入","direction":"不计收支"}');
INSERT INTO observations VALUES('3a9dae4f58a4a04938c8b590376a2717985af646c1e0b1886d583dfe4c20a08e','9621435fcd6501035c202f54088401e0e40623d09870fee0ff50581260c1f957','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-01-03 12:00:00","type":"投资理财","status":"交易成功","providerId":"p2","originalId":"","fee":0,"cents":123,"merchantRef":"","method":"","counterparty":"合成账户","description":"余额宝-2026.01.02-收益发放","direction":"不计收支"}');
INSERT INTO observations VALUES('359edfe75c26c97b927f303be09b2e2a4b6b084673f2e8e0fea3ba1cef0f2626','62e0d4910b88105d63a0ab1de7fb1586c040a1e0d027c00179916f6898d4e366','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-01-05 12:00:00","type":"其他","status":"交易成功","providerId":"p3","originalId":"","fee":0,"cents":8000,"merchantRef":"","method":"余额","counterparty":"示例二手平台","description":"合成收款","direction":"收入"}');
INSERT INTO observations VALUES('93948b21ff66eeaf7637c8840a2b6bc79ebb79edb05ea3e56d8447ec309bcd17','3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-01-06 12:00:00","type":"投资理财","status":"交易成功","providerId":"p4","originalId":"","fee":0,"cents":5500,"merchantRef":"","method":"余额","counterparty":"合成账户","description":"余额宝-自动转入","direction":"不计收支"}');
INSERT INTO observations VALUES('323824e193cc39b77ebf959c1e4b60f8d4d9f7ed3e09a0eb968efbfe6388f179','01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-01-20 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"7777777777777777777777777777","originalId":"","fee":0,"cents":1200,"merchantRef":"","method":"余额宝","counterparty":"示例小吃店","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('2582b4c076253122a30e3615f7cc771158e4beda0c13efd326ce07656c4ff963','d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-02-01 12:00:00","type":"投资理财","status":"交易成功","providerId":"p5","originalId":"","fee":0,"cents":3000,"merchantRef":"","method":"余额宝","counterparty":"合成账户","description":"余额宝-转出到余额","direction":"不计收支"}');
INSERT INTO observations VALUES('02ae54b20807a49bc49f0c8246d2f2811e75b11c75b1949711902097a891fb92','77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-02-02 12:00:00","type":"账户存取","status":"交易成功","providerId":"p6","originalId":"","fee":0,"cents":2000,"merchantRef":"","method":"招商银行储蓄卡(5500)","counterparty":"合成账户","description":"提现-实时提现","direction":"不计收支"}');
INSERT INTO observations VALUES('6b936c523930c7a243b5fb7aac724dbc865311321317c306f073ffd3ed462a66','a70c02b1c7af05bd1c315fe57ec71db4cf751dd7f27dc02aaadb6a53861f05bd','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','退款成功','{"date":"2026-02-10 12:00:00","type":"退款","status":"退款成功","providerId":"7777777777777777777777777777_1","originalId":"","fee":0,"cents":200,"merchantRef":"","method":"","counterparty":"合成账户","description":"合成午餐","direction":"不计收支"}');
INSERT INTO observations VALUES('c9ede28aaa0255ef7cc49f9755dd33f0545aa80960538ebe236b3ce512bb98aa','9d6b4c7574041a14a7a0490d6a39d7c3905a04be8a4a14dad9386f36bc7d43e3','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-02-14 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"p7","originalId":"","fee":0,"cents":990,"merchantRef":"","method":"余额","counterparty":"示例面馆","description":"合成晚餐","direction":"支出"}');
INSERT INTO observations VALUES('f06c1362677afd2c98189d30699e3f11797906b317a8757d474f3913b3f5d51d','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-03-01 12:00:00","type":"投资理财","status":"交易成功","providerId":"p8","originalId":"","fee":0,"cents":10000,"merchantRef":"","method":"招商银行储蓄卡(5500)","counterparty":"合成账户","description":"余额宝-转出到银行卡","direction":"不计收支"}');
INSERT INTO observations VALUES('5d2560bc429d7a1762f935602ce7753d3c8937cff5dbb3962dd738f387037578','62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-03-03 12:00:00","type":"信用借还","status":"交易成功","providerId":"p9","originalId":"","fee":0,"cents":4000,"merchantRef":"","method":"余额宝","counterparty":"合成账户","description":"花呗主动还款","direction":"不计收支"}');
INSERT INTO observations VALUES('424db8c1ff7f9b9620f6c4fe1679ed860d9bcd455c6f4c3d07a1c122b6011cbd','da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"投资理财","status":"交易成功","providerId":"8888888888888888888888888888","originalId":"","fee":0,"cents":15000,"merchantRef":"","method":"余额宝","counterparty":"合成基金销售","description":"蚂蚁财富-合成甲混合A-买入","direction":"不计收支"}');
INSERT INTO observations VALUES('30c9297dbf79bdf29cc111e93f27c7aca7eb43be9c290567151f68f92b2faaec','125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-03-20 12:00:00","type":"投资理财","status":"交易成功","providerId":"p10","originalId":"","fee":0,"cents":6000,"merchantRef":"","method":"余额宝","counterparty":"合成基金销售","description":"蚂蚁财富-合成甲混合A-卖出至余额宝","direction":"不计收支"}');
INSERT INTO observations VALUES('e09a8420ace67aaad2273260050bf00dffb54c72b87066e30b6bb7569acaf815','79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-04-01 12:00:00","type":"账户存取","status":"交易成功","providerId":"p11","originalId":"","fee":0,"cents":700,"merchantRef":"","method":"余额宝","counterparty":"合成口袋","description":"提现-实时提现","direction":"不计收支"}');
INSERT INTO observations VALUES('037f6ed085c19066434d84bb3b6f3b0fb379c25950b92f3d00528659b11cc1a7','0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-04-03 12:00:00","type":"投资理财","status":"交易成功","providerId":"p12","originalId":"","fee":0,"cents":1100,"merchantRef":"","method":"余额宝","counterparty":"合成已答","description":"余额宝-单次转入","direction":"不计收支"}');
INSERT INTO observations VALUES('bef79c85b622d03e656093167595a1700dffb46a8915d57e346c2d8292c15401','e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-04-04 12:00:00","type":"投资理财","status":"交易成功","providerId":"p13","originalId":"","fee":0,"cents":1300,"merchantRef":"","method":"余额宝","counterparty":"合成未答","description":"余额宝-单次转入","direction":"不计收支"}');
INSERT INTO observations VALUES('512b4b35773b127f4b3d327e1fe21641d63ebb3d314bbc869e566b57baeb0e3d','f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-04-10 12:00:00","type":"日用百货","status":"交易成功","providerId":"p14","originalId":"","fee":0,"cents":2100,"merchantRef":"","method":"","counterparty":"示例杂货店","description":"合成用品","direction":"支出"}');
INSERT INTO observations VALUES('6f5fc80cfd4cb9795a0af35ff14d53e77c707a6d1f27c7e62a740cb25b3c18d7','1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-04-12 12:00:00","type":"日用百货","status":"交易成功","providerId":"p15","originalId":"","fee":0,"cents":3300,"merchantRef":"","method":"招商银行储蓄卡(5500)","counterparty":"示例超市","description":"合成纸巾","direction":"支出"}');
INSERT INTO observations VALUES('d7461ecda7de501fdf17924c8a21d4da7d9d18f1178dc8e2304ccde65223fa1c','7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-05-01 12:00:00","type":"投资理财","status":"交易成功","providerId":"p16","originalId":"","fee":0,"cents":1700,"merchantRef":"half","method":"余额宝","counterparty":"合成半边","description":"余额宝-转入","direction":"不计收支"}');
INSERT INTO observations VALUES('20c4c7799ea4ab2e7d244f609f15d44539259fa69945151c3082c8de00f8c897','f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-05-01 12:00:00","type":"账户存取","status":"交易成功","providerId":"p17","originalId":"","fee":0,"cents":1700,"merchantRef":"half","method":"","counterparty":"合成半边","description":"提现-实时提现","direction":"不计收支"}');
INSERT INTO observations VALUES('9bcd1ebe775c266399ef50dd22e826e862555142d65f2578f63b9fe2e2837a43','ae9434a6a41e192cd184daf0c2c648e5d726017088460bc7358d4c70c92b9251','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-05-06 12:00:00","type":"其他","status":"交易成功","providerId":"p18","originalId":"","fee":0,"cents":2500,"merchantRef":"","method":"余额","counterparty":"示例二手平台","description":"合成收款","direction":"收入"}');
INSERT INTO observations VALUES('9e552a1b31126c4fbece44eeb322139dd99e8e4456dbfa33534cb268081bcbde','7c6580e7098373480fd1c3dcc686d80e971180690c8978829132036fa89a7d8e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2ef78f613f1561b83b2b2a4567db99ab1d1c82774dd74bbdef9372e1a2f7fb2e','2026-06-30 12:00:00','交易成功','{"date":"2026-06-03 12:00:00","type":"投资理财","status":"交易成功","providerId":"p19","originalId":"","fee":0,"cents":77,"merchantRef":"","method":"","counterparty":"合成账户","description":"余额宝-2026.06.02-收益发放","direction":"不计收支"}');
INSERT INTO observations VALUES('dd1dc697e21ad60f38cfa797259b3e5e562f7f6b2825c4120f623d20c5a98cf0','98a5c494a3e06d5f95baaab0c47eb870e6d4ebee2547884aaa7de365a62e263d','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','2026-06-20','posted','{"providerId":"bb43fbe22762e829f4562200c912cc5c3370634fe263dc29c3c68d529de89b07","originalId":"","merchantRef":"","date":"2026-01-02","type":"快捷支付","status":"posted","method":"5500","counterparty":"支付宝（中国）网络技术有限公司","description":"快捷支付","direction":"支出","cents":90000,"fee":0,"private":false}');
INSERT INTO observations VALUES('f1014a61e809a2ac119e005dca22cf48da8aad79c47c84c65f2e4b8e60c3fce3','13f23d91baeed3b8693beeeea1780a67812c2b393d10160a04c3ec150cb35cd3','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','2026-06-20','posted','{"providerId":"57257b32a1ae23d799c5194b84ca92c3949ba66b043f059cd5f1e074894179b6","originalId":"","merchantRef":"","date":"2026-02-02","type":"汇入汇款","status":"posted","method":"5500","counterparty":"支付宝（中国）网络技术有限公司","description":"汇入汇款","direction":"收入","cents":2000,"fee":0,"private":true}');
INSERT INTO observations VALUES('47e0d7a7be811dba0ea17935434d6c25a65063601bd70626a4b89d37031b3193','5bd4979c8af364490bd6ea01b81de08e473a98afbda22e1ec30eba8c85124bce','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','2026-06-20','posted','{"providerId":"8ebc4be2da3f46e014562ac8389422b4a12330be71a2b424772c4a4b5cc0efe8","originalId":"","merchantRef":"","date":"2026-03-02","type":"汇入汇款","status":"posted","method":"5500","counterparty":"支付宝（中国）网络技术有限公司","description":"汇入汇款","direction":"收入","cents":10000,"fee":0,"private":true}');
INSERT INTO observations VALUES('d8a89a676635ae93b605ca688aa2979f4614fbc27985ad63feb1b2ace0646f5e','fde36d39b609b7f3fbe2c178b7f1f97d1402ee21df7d2bb45bd43036083a3b11','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','2026-06-20','posted','{"providerId":"bea132306faadec884d17d1cb5ccbbcc48479d0ef4a055dcb9eba4ffd6efe3d0","originalId":"","merchantRef":"","date":"2026-04-13","type":"快捷支付","status":"posted","method":"5500","counterparty":"支付宝（中国）网络技术有限公司","description":"快捷支付","direction":"支出","cents":3300,"fee":0,"private":false}');
INSERT INTO observations VALUES('2bf3aeeb41e3e1bcb3892be678ffe680c2b4e0c8476ee83ecdc897c4a8a8cb61','7e8e0364b472eca91cf18694468282dc189bbbc558ff92df56c9517a25243f0d','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','80f13757a90529680ada1b3817db3f7d3fa095e3383f313f2d7ac79fa54e1fcf','2026-06-20','posted','{"providerId":"b466af671ecdc7761c4fae5e3d58d45d29b7a0070e792dda866606f650c0cdfe","originalId":"","merchantRef":"","date":"2026-06-20","type":"账户结息","status":"posted","method":"5500","counterparty":"批量结息","description":"账户结息","direction":"收入","cents":5,"fee":0,"private":false}');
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
INSERT INTO transactions VALUES('01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f','01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f','expense','posted',NULL,'2026-01-20 12:00:00',1200,'CNY',NULL,NULL,'示例小吃店','合成午餐','餐饮美食',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','transfer','posted',NULL,'2026-04-03 12:00:00',1100,'CNY',NULL,NULL,'合成已答','余额宝-单次转入','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86','125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86','transfer','posted','fund_in_transit','2026-03-20 12:00:00',6000,'CNY',NULL,NULL,'合成基金销售','蚂蚁财富-合成甲混合A-卖出至余额宝','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac','1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac','expense','posted',NULL,'2026-04-12 12:00:00',3300,'CNY',NULL,NULL,'示例超市','合成纸巾','日用百货',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988','3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988','transfer','posted',NULL,'2026-01-06 12:00:00',5500,'CNY',NULL,NULL,'合成账户','余额宝-自动转入','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c','62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c','transfer','posted',NULL,'2026-03-03 12:00:00',4000,'CNY',NULL,NULL,'合成账户','花呗主动还款','信用借还',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('62e0d4910b88105d63a0ab1de7fb1586c040a1e0d027c00179916f6898d4e366','62e0d4910b88105d63a0ab1de7fb1586c040a1e0d027c00179916f6898d4e366','income','posted',NULL,'2026-01-05 12:00:00',8000,'CNY',NULL,NULL,'示例二手平台','合成收款','其他',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','transfer','posted',NULL,'2026-03-01 12:00:00',10000,'CNY',NULL,NULL,'合成账户','余额宝-转出到银行卡','投资理财',NULL,NULL,NULL,1);
INSERT INTO transactions VALUES('77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','transfer','posted',NULL,'2026-02-02 12:00:00',2000,'CNY',NULL,NULL,'合成账户','提现-实时提现','账户存取',NULL,NULL,NULL,1);
INSERT INTO transactions VALUES('79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56','79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56','transfer','posted','unknown_transfer_counterpart','2026-04-01 12:00:00',700,'CNY',NULL,NULL,'合成口袋','提现-实时提现','账户存取',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('7c6580e7098373480fd1c3dcc686d80e971180690c8978829132036fa89a7d8e','7c6580e7098373480fd1c3dcc686d80e971180690c8978829132036fa89a7d8e','income','posted',NULL,'2026-06-03 12:00:00',77,'CNY',NULL,NULL,'合成账户','余额宝-2026.06.02-收益发放','理财收益',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','transfer','posted',NULL,'2026-05-01 12:00:00',1700,'CNY',NULL,NULL,'合成半边','余额宝-转入','投资理财','half',NULL,NULL,1);
INSERT INTO transactions VALUES('9621435fcd6501035c202f54088401e0e40623d09870fee0ff50581260c1f957','9621435fcd6501035c202f54088401e0e40623d09870fee0ff50581260c1f957','income','posted',NULL,'2026-01-03 12:00:00',123,'CNY',NULL,NULL,'合成账户','余额宝-2026.01.02-收益发放','理财收益',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('9d6b4c7574041a14a7a0490d6a39d7c3905a04be8a4a14dad9386f36bc7d43e3','9d6b4c7574041a14a7a0490d6a39d7c3905a04be8a4a14dad9386f36bc7d43e3','expense','posted',NULL,'2026-02-14 12:00:00',990,'CNY',NULL,NULL,'示例面馆','合成晚餐','餐饮美食',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('a70c02b1c7af05bd1c315fe57ec71db4cf751dd7f27dc02aaadb6a53861f05bd','a70c02b1c7af05bd1c315fe57ec71db4cf751dd7f27dc02aaadb6a53861f05bd','refund','posted',NULL,'2026-02-10 12:00:00',200,'CNY',NULL,NULL,'合成账户','合成午餐','餐饮美食',NULL,NULL,'01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f',0);
INSERT INTO transactions VALUES('ae9434a6a41e192cd184daf0c2c648e5d726017088460bc7358d4c70c92b9251','ae9434a6a41e192cd184daf0c2c648e5d726017088460bc7358d4c70c92b9251','income','posted',NULL,'2026-05-06 12:00:00',2500,'CNY',NULL,NULL,'示例二手平台','合成收款','其他',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084','d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084','transfer','posted',NULL,'2026-02-01 12:00:00',3000,'CNY',NULL,NULL,'合成账户','余额宝-转出到余额','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28','da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28','transfer','posted','fund_in_transit','2026-03-05 12:00:00',15000,'CNY',NULL,NULL,'合成基金销售','蚂蚁财富-合成甲混合A-买入','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','transfer','posted',NULL,'2026-01-02 12:00:00',90000,'CNY',NULL,NULL,'合成账户','余额宝-转入','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a','e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a','transfer','posted','unknown_transfer_counterpart','2026-04-04 12:00:00',1300,'CNY',NULL,NULL,'合成未答','余额宝-单次转入','投资理财',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c','f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c','expense','posted',NULL,'2026-04-10 12:00:00',2100,'CNY',NULL,NULL,'示例杂货店','合成用品','日用百货',NULL,NULL,NULL,0);
INSERT INTO transactions VALUES('f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a','f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a','transfer','posted','unknown_transfer_counterpart','2026-05-01 12:00:00',1700,'CNY',NULL,NULL,'合成半边','提现-实时提现','账户存取','half','7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031',NULL,1);
INSERT INTO transactions VALUES('13f23d91baeed3b8693beeeea1780a67812c2b393d10160a04c3ec150cb35cd3','13f23d91baeed3b8693beeeea1780a67812c2b393d10160a04c3ec150cb35cd3','income','posted',NULL,'2026-02-02',2000,'CNY',NULL,NULL,'支付宝（中国）网络技术有限公司','汇入汇款','转账汇款',NULL,'77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea',NULL,1);
INSERT INTO transactions VALUES('5bd4979c8af364490bd6ea01b81de08e473a98afbda22e1ec30eba8c85124bce','5bd4979c8af364490bd6ea01b81de08e473a98afbda22e1ec30eba8c85124bce','income','posted',NULL,'2026-03-02',10000,'CNY',NULL,NULL,'支付宝（中国）网络技术有限公司','汇入汇款','转账汇款',NULL,'6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f',NULL,1);
INSERT INTO transactions VALUES('7e8e0364b472eca91cf18694468282dc189bbbc558ff92df56c9517a25243f0d','7e8e0364b472eca91cf18694468282dc189bbbc558ff92df56c9517a25243f0d','income','posted',NULL,'2026-06-20',5,'CNY',NULL,NULL,'批量结息','账户结息','利息',NULL,NULL,NULL,1);
INSERT INTO transactions VALUES('98a5c494a3e06d5f95baaab0c47eb870e6d4ebee2547884aaa7de365a62e263d','98a5c494a3e06d5f95baaab0c47eb870e6d4ebee2547884aaa7de365a62e263d','expense','posted',NULL,'2026-01-02',90000,'CNY',NULL,NULL,'支付宝（中国）网络技术有限公司','快捷支付',NULL,NULL,'e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e',NULL,1);
INSERT INTO transactions VALUES('fde36d39b609b7f3fbe2c178b7f1f97d1402ee21df7d2bb45bd43036083a3b11','fde36d39b609b7f3fbe2c178b7f1f97d1402ee21df7d2bb45bd43036083a3b11','expense','posted',NULL,'2026-04-13',3300,'CNY',NULL,NULL,'支付宝（中国）网络技术有限公司','快捷支付',NULL,NULL,'1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac',NULL,1);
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
INSERT INTO postings VALUES('cmxyq873c0000jdzy492i62ub','01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f','alipay-fund',-1200,'CNY','2026-01-20 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0001jdzyn85i5mt3','0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','alipay-balance',-1100,'CNY','2026-04-03 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0002jdzyirn02ox1','0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','alipay-fund',1100,'CNY','2026-04-03 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0003jdzyein5yupn','125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86','in-transit',-6000,'CNY','2026-03-20 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0004jdzyd9s1rn6v','125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86','alipay-fund',6000,'CNY','2026-03-20 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0005jdzyainpiw5b','1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac','bank:招商银行:5500',-3300,'CNY','2026-04-13');
INSERT INTO postings VALUES('cmxyq873c0006jdzyihqafmbm','3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988','alipay-balance',-5500,'CNY','2026-01-06 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0007jdzyy1mpn94x','3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988','alipay-fund',5500,'CNY','2026-01-06 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0008jdzy79jpa24t','62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c','alipay-fund',-4000,'CNY','2026-03-03 12:00:00');
INSERT INTO postings VALUES('cmxyq873c0009jdzynz3tibha','62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c','huabei',4000,'CNY','2026-03-03 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000ajdzyhqgo08vl','62e0d4910b88105d63a0ab1de7fb1586c040a1e0d027c00179916f6898d4e366','alipay-balance',8000,'CNY','2026-01-05 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000bjdzyj8fkz6bb','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','alipay-fund',-10000,'CNY','2026-03-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000cjdzymp3nvkos','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','bank:招商银行:5500',10000,'CNY','2026-03-02');
INSERT INTO postings VALUES('cmxyq873c000djdzy6dzkl9gg','77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','alipay-balance',-2000,'CNY','2026-02-02 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000ejdzy4iwhoz6p','77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','bank:招商银行:5500',2000,'CNY','2026-02-02');
INSERT INTO postings VALUES('cmxyq873c000fjdzynyu5ggks','79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56','alipay-balance',-700,'CNY','2026-04-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000gjdzygyaqk5b4','79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56','in-transit',700,'CNY','2026-04-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000hjdzy8fj5cidt','7c6580e7098373480fd1c3dcc686d80e971180690c8978829132036fa89a7d8e','alipay-fund',77,'CNY','2026-06-03 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000ijdzyf7upeu3x','7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','alipay-balance',-1700,'CNY','2026-05-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000jjdzyq8r7cjn4','7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','alipay-fund',1700,'CNY','2026-05-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000kjdzyy0m5mefi','9621435fcd6501035c202f54088401e0e40623d09870fee0ff50581260c1f957','alipay-fund',123,'CNY','2026-01-03 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000ljdzydn85tbej','9d6b4c7574041a14a7a0490d6a39d7c3905a04be8a4a14dad9386f36bc7d43e3','alipay-balance',-990,'CNY','2026-02-14 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000mjdzy7sl4tepo','a70c02b1c7af05bd1c315fe57ec71db4cf751dd7f27dc02aaadb6a53861f05bd','alipay-fund',200,'CNY','2026-02-10 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000njdzywb9zex9d','ae9434a6a41e192cd184daf0c2c648e5d726017088460bc7358d4c70c92b9251','alipay-balance',2500,'CNY','2026-05-06 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000ojdzyusgviyqb','d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084','alipay-fund',-3000,'CNY','2026-02-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000pjdzyttp2bze4','d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084','alipay-balance',3000,'CNY','2026-02-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000qjdzyy5ilro62','da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28','alipay-fund',-15000,'CNY','2026-03-05 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000rjdzygig7cqe9','da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28','in-transit',15000,'CNY','2026-03-05 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000sjdzylscdxjuw','e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','bank:招商银行:5500',-90000,'CNY','2026-01-02');
INSERT INTO postings VALUES('cmxyq873c000tjdzydia811vr','e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','alipay-fund',90000,'CNY','2026-01-02 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000ujdzyi5gx487d','e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a','in-transit',-1300,'CNY','2026-04-04 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000vjdzyh5zgt7zw','e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a','alipay-fund',1300,'CNY','2026-04-04 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000wjdzyq94h626m','f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a','alipay-balance',-1700,'CNY','2026-05-01 12:00:00');
INSERT INTO postings VALUES('cmxyq873c000xjdzy82pw1t0y','f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a','in-transit',1700,'CNY','2026-05-01 12:00:00');
INSERT INTO postings VALUES('cmxyq87y2000yjdzya3wvkatp','13f23d91baeed3b8693beeeea1780a67812c2b393d10160a04c3ec150cb35cd3','bank:招商银行:5500',2000,'CNY','2026-02-02');
INSERT INTO postings VALUES('cmxyq87y2000zjdzyj7nong8x','5bd4979c8af364490bd6ea01b81de08e473a98afbda22e1ec30eba8c85124bce','bank:招商银行:5500',10000,'CNY','2026-03-02');
INSERT INTO postings VALUES('cmxyq87y20010jdzykkcji5hp','7e8e0364b472eca91cf18694468282dc189bbbc558ff92df56c9517a25243f0d','bank:招商银行:5500',5,'CNY','2026-06-20');
INSERT INTO postings VALUES('cmxyq87y20011jdzy8tmjrkpg','98a5c494a3e06d5f95baaab0c47eb870e6d4ebee2547884aaa7de365a62e263d','bank:招商银行:5500',-90000,'CNY','2026-01-02');
INSERT INTO postings VALUES('cmxyq87y20012jdzyrpecorr7','fde36d39b609b7f3fbe2c178b7f1f97d1402ee21df7d2bb45bd43036083a3b11','bank:招商银行:5500',-3300,'CNY','2026-04-13');
INSERT INTO postings VALUES('match:6fee06ac469d06fcf9ac4c78198285e0fa9cc5b6ae3dcf6b3bcb38245164785e:home','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','in-transit',10000,'CNY','2026-03-01 12:00:00');
INSERT INTO postings VALUES('match:6fee06ac469d06fcf9ac4c78198285e0fa9cc5b6ae3dcf6b3bcb38245164785e:away','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','in-transit',-10000,'CNY','2026-03-02');
INSERT INTO postings VALUES('correction:f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c:funding','f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c','alipay-fund',-2100,'CNY','2026-04-10 12:00:00');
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
INSERT INTO balance_snapshots VALUES('statement:8b4f12a688f7aa5f72f82028cf0b4f299e965af869346ffdadac0b52b4a50063','bank:招商银行:5500','2026-01-01 23:59:59.999',1000000,NULL,0);
INSERT INTO balance_snapshots VALUES('statement:e9a88a60661b3c7bcfd9baa2626b6c056ab92c0b571b6cdb5d0d6575b515a1c6','bank:招商银行:5500','2026-06-20 23:59:59.999',918705,NULL,0);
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
, "merchant" TEXT, "guessed" BOOLEAN NOT NULL DEFAULT false, "personal" BOOLEAN NOT NULL DEFAULT false, "asked" BOOLEAN NOT NULL DEFAULT false);
INSERT INTO classifications VALUES('01ed123596e908a7f77896f67e79b47a1c8f3a7c8cb40236743166004d7fa50f','food','provider',NULL,'示例小吃店','expense','示例小吃店',0,0,0);
INSERT INTO classifications VALUES('0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','transfer','provider',NULL,NULL,'transfer','合成已答',0,1,0);
INSERT INTO classifications VALUES('125b1217794ee52c391810054bc0a861a44febdfdd5d30363116eb53ecce0f86','transfer','provider',NULL,NULL,'transfer','合成基金销售',0,1,0);
INSERT INTO classifications VALUES('1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac','shopping-1','provider',NULL,'示例超市','expense','示例超市',0,0,0);
INSERT INTO classifications VALUES('3d5753a309556dbba18c59ec469d6167a7e77321620a4f484ed0020f5ff62988','transfer','provider',NULL,NULL,'transfer','合成账户',0,1,0);
INSERT INTO classifications VALUES('62936cf5243ec5d482eaf6961df36a50f29984ccbd4bfdcd4e14d26b0adad85c','transfer','provider',NULL,NULL,'transfer','合成账户',0,1,0);
INSERT INTO classifications VALUES('62e0d4910b88105d63a0ab1de7fb1586c040a1e0d027c00179916f6898d4e366','other-income-3','provider',NULL,'示例二手平台','income','示例二手平台',0,0,0);
INSERT INTO classifications VALUES('6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','transfer','provider',NULL,NULL,'transfer','合成账户',0,1,0);
INSERT INTO classifications VALUES('77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','transfer','provider',NULL,NULL,'transfer','合成账户',0,1,0);
INSERT INTO classifications VALUES('79c71c1462b701e7916d5f1d3a8832f51a8ab069bf53cb5a6154f5fd368b8e56','transfer','provider',NULL,NULL,'transfer','合成口袋',0,1,0);
INSERT INTO classifications VALUES('7c6580e7098373480fd1c3dcc686d80e971180690c8978829132036fa89a7d8e','other-income-1','provider',NULL,'合成账户','income','合成账户',0,0,0);
INSERT INTO classifications VALUES('7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','transfer','provider',NULL,NULL,'transfer','合成半边',0,1,0);
INSERT INTO classifications VALUES('9621435fcd6501035c202f54088401e0e40623d09870fee0ff50581260c1f957','other-income-1','provider',NULL,'合成账户','income','合成账户',0,0,0);
INSERT INTO classifications VALUES('9d6b4c7574041a14a7a0490d6a39d7c3905a04be8a4a14dad9386f36bc7d43e3','food','provider',NULL,'示例面馆','expense','示例面馆',0,0,0);
INSERT INTO classifications VALUES('ae9434a6a41e192cd184daf0c2c648e5d726017088460bc7358d4c70c92b9251','other-income-3','provider',NULL,'示例二手平台','income','示例二手平台',0,0,0);
INSERT INTO classifications VALUES('d625deba331f75710719161c3b66d24367784715b9d924e8547729d389f77084','transfer','provider',NULL,NULL,'transfer','合成账户',0,1,0);
INSERT INTO classifications VALUES('da2a20edf5c1c5e401f4c3277713556511b84a4c319b9f46550f494e405c3e28','transfer','provider',NULL,NULL,'transfer','合成基金销售',0,1,0);
INSERT INTO classifications VALUES('e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','transfer','provider',NULL,NULL,'transfer','合成账户',0,1,0);
INSERT INTO classifications VALUES('e84c9de5e1cb40f6ff022aa2f223cc9bd31562a522eaeec1e2165195a745494a','transfer','provider',NULL,NULL,'transfer','合成未答',0,1,0);
INSERT INTO classifications VALUES('7e8e0364b472eca91cf18694468282dc189bbbc558ff92df56c9517a25243f0d','other-income-1','provider',NULL,NULL,'income','批量结息',0,1,0);
INSERT INTO classifications VALUES('f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c','shopping-1','provider',NULL,'示例杂货店','expense','示例杂货店',0,0,0);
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
INSERT INTO match_decisions VALUES('09281bcd4b0f743e1f60fedde3d542eed02e89b9a0a590861554f5512f833f14','7e78a3c75b92310633345855316960ffd76cef16bee77006add5c784faec3031','f3ddeb9c5c51097dc83c16a38eb3f1da6bce2455d4ccda76bb3a5ab1a66cfb3a','auto','{"before":{"reason":"unknown_transfer_counterpart"},"after":{"reason":null},"legs":[{"id":"cmxyq873c000ijdzyf7upeu3x","before":{"accountId":"in-transit","effectiveAt":"2026-05-01 12:00:00"},"after":{"accountId":"alipay-balance","effectiveAt":"2026-05-01 12:00:00"}}],"added":[],"witness":"cmxyq873c000ijdzyf7upeu3x"}');
INSERT INTO match_decisions VALUES('5090476900281693c8d90d3b98a6a287600f5f4ef8d8bac4587c601a82a61aee','e32fc65af315e984327a44174ccd2d4f3079b20775e724512a3a10022d88480e','98a5c494a3e06d5f95baaab0c47eb870e6d4ebee2547884aaa7de365a62e263d','auto','{"before":{},"after":{},"legs":[{"id":"cmxyq873c000sjdzylscdxjuw","before":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-01-02 12:00:00"},"after":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-01-02"}}],"added":[],"witness":"cmxyq873c000sjdzylscdxjuw"}');
INSERT INTO match_decisions VALUES('ec816f44267948df01f9bea0ed774f2c47ebd8e2c935b4cce4aa11064d8712ac','1f68550330aefb797c296f6eed7797430a71227d954be9bd53e0fe9b8398afac','fde36d39b609b7f3fbe2c178b7f1f97d1402ee21df7d2bb45bd43036083a3b11','auto','{"before":{},"after":{},"legs":[{"id":"cmxyq873c0005jdzyainpiw5b","before":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-04-12 12:00:00"},"after":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-04-13"}}],"added":[],"witness":"cmxyq873c0005jdzyainpiw5b"}');
INSERT INTO match_decisions VALUES('f2d3c59d5880d8302f01dfcd27092097ce84c22f574a8b0bfbaef5234bf210a1','77fb10ed1df70da39a5d7f9071540ba5b71b20e1f82b11e45ca061c00d7338ea','13f23d91baeed3b8693beeeea1780a67812c2b393d10160a04c3ec150cb35cd3','auto','{"before":{},"after":{},"legs":[{"id":"cmxyq873c000ejdzy4iwhoz6p","before":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-02-02 12:00:00"},"after":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-02-02"}}],"added":[],"witness":"cmxyq873c000djdzy6dzkl9gg"}');
INSERT INTO match_decisions VALUES('6fee06ac469d06fcf9ac4c78198285e0fa9cc5b6ae3dcf6b3bcb38245164785e','6790212eb025b5183886f018f579e28991617413a4b7b915e0a75c858bf6384f','5bd4979c8af364490bd6ea01b81de08e473a98afbda22e1ec30eba8c85124bce','auto','{"before":{},"after":{},"legs":[{"id":"cmxyq873c000cjdzymp3nvkos","before":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-03-01 12:00:00"},"after":{"accountId":"bank:招商银行:5500","effectiveAt":"2026-03-02"}}],"added":["match:6fee06ac469d06fcf9ac4c78198285e0fa9cc5b6ae3dcf6b3bcb38245164785e:home","match:6fee06ac469d06fcf9ac4c78198285e0fa9cc5b6ae3dcf6b3bcb38245164785e:away"],"witness":"cmxyq873c000bjdzyj8fkz6bb"}');
CREATE TABLE IF NOT EXISTS "owner_corrections" (
    "eventId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("eventId", "field")
);
INSERT INTO owner_corrections VALUES('0be6893b39a9216b1d3c416e5e21166b353b9b904dcbffd27842e774f77ce048','account','alipay-balance','2026-12-22T13:15:30.776+00:00');
INSERT INTO owner_corrections VALUES('f1d563bacf6508564beba3756e1b8e2cdb7a6ada27185d6af10c95fe6653815c','account','alipay-fund','2026-12-22T13:15:30.818+00:00');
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
INSERT INTO recurring_charges VALUES('charge','合成会员','alipay-fund',NULL,-1500,'CNY','monthly','2026-07-01',1);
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
    "agreed" BOOLEAN NOT NULL, "settled" BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY ("label", "kind")
);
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
