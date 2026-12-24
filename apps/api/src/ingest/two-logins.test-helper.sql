-- Written by commit ab55507 from the invented statements in two-logins.test-helper.ts.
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
INSERT INTO _prisma_migrations VALUES('6bdb3e37-fb10-4ab0-a4b0-7f5132300e80','03c2a6a9249d7c2e4cdeac40b73e63c3709d92015660932b50eddd2e429d60f6',1798034708600,'20261222000000_m1',NULL,NULL,1798034708599,1);
INSERT INTO _prisma_migrations VALUES('cd57677f-1980-4016-8bc7-12792389d5a2','338fff6ac0b07893a54be941926ef46576b652e463094d74f360dae320f4c05e',1798034708600,'20261223010000_m2_metrics',NULL,NULL,1798034708600,1);
INSERT INTO _prisma_migrations VALUES('d8c44b6c-0401-4ac2-ba90-1684af8c7c68','2b05623e774679e9a7677b0fd236e84012e1e614a90bb83a8564986b6a286f15',1798034708601,'20261223020000_m3_matching',NULL,NULL,1798034708601,1);
INSERT INTO _prisma_migrations VALUES('02472e27-45c3-4180-94ed-39919479bc8d','3f7df42b8e9d3a563313e475513f6290d8a3fb23fb9ab2c47b2e31a8b1fc4084',1798034708601,'20261223030000_m4_investments',NULL,NULL,1798034708601,1);
INSERT INTO _prisma_migrations VALUES('678f39ce-503f-4f48-8f41-27df4893986e','25bba382cf964ebe2d1ec7ae7bbc5ad18a6611474821ae3c8aee0b1c32819116',1798034708601,'20261223040000_m5_jobs',NULL,NULL,1798034708601,1);
INSERT INTO _prisma_migrations VALUES('60438af0-5eef-46ad-9fa9-706c94498e24','a7248777d4c2a38000bc6979294db857249def0efd7f47d57d9fb2a392395d65',1798034708602,'20261223050000_merchant_ai',NULL,NULL,1798034708602,1);
INSERT INTO _prisma_migrations VALUES('3cd5ff3d-5901-41fc-805b-a34628aef69c','7c25103212fad6d7a1105b1248847951d9b0c98ab54f6c0408d3c0d69a1903fb',1798034708602,'20261223060000_card_matching',NULL,NULL,1798034708602,1);
INSERT INTO _prisma_migrations VALUES('6e6d76f7-d567-429f-a951-a773ce905242','73db128870cd875b61e72c3389195ea57f83e137520c1c8307fc7895cd034475',1798034708602,'20261223070000_wallet_moves',NULL,NULL,1798034708602,1);
INSERT INTO _prisma_migrations VALUES('e49a3a1f-9e51-467c-90a0-264d488299ea','592dc86e8e6f064013d261081030904e2b1e3fa38d16d8c5726a0128fd9f1f85',1798034708603,'20261223080000_fund_holdings',NULL,NULL,1798034708602,1);
INSERT INTO _prisma_migrations VALUES('928cb3bc-08f3-4286-9c98-96c9dcd7c8b2','4f3cd99ac15a8c9b1890fb499800b258c9098210076c9d0b47ef7cc309711cd8',1798034708603,'20261223090000_auto_category',NULL,NULL,1798034708603,1);
INSERT INTO _prisma_migrations VALUES('74c5d837-f924-4fb5-9672-218f57e6a52a','ed32d79e8d1fe9ff0ddf14bfee4aa7f54cce9f849b7a20bee8c081cc1b011f5b',1798034708604,'20261223100000_net_worth',NULL,NULL,1798034708604,1);
INSERT INTO _prisma_migrations VALUES('49a57f0f-f5d9-4f78-9ea4-94da339ea73f','c73cba1c7185ae0e76416b4721ae16e8ae58c4f3bee12f4d9c70243f6fe6962c',1798034708604,'20261223110000_one_alipay',NULL,NULL,1798034708604,1);
INSERT INTO _prisma_migrations VALUES('0a2ffda6-10ed-40d3-b2b4-44adbdc75e57','368ea78e37d841d063e7953aea416a8ba0229d2fc0fc46a0b5f1ed89367254cb',1798034708604,'20261223120000_money_advice',NULL,NULL,1798034708604,1);
INSERT INTO _prisma_migrations VALUES('044b2ba2-aab6-46dd-beb8-692f50ab4609','f78cddb22f9c60130c6966ab51d3758d6ac0419250f6424fdc175a5bf1e1b6d4',1798034708604,'20261223130000_private_names',NULL,NULL,1798034708604,1);
INSERT INTO _prisma_migrations VALUES('6d58d538-8255-430a-87ba-505bcc5b757b','a475c96b5d3448a11da0ce9bafc27a3a393e8f27fd61eac877b9f8b50af0b998',1798034708605,'20261223140000_chat',NULL,NULL,1798034708605,1);
INSERT INTO _prisma_migrations VALUES('39830eb8-4571-4ed1-be26-30c25e1a9104','29088d11dc29d5087d8f126eac8aea03463edca1a1011c1a0ba73e33bb4c4e64',1798034708605,'20261223150000_delete_transactions',NULL,NULL,1798034708605,1);
INSERT INTO _prisma_migrations VALUES('e77860fd-80f7-463b-a6c4-7d86cd609e41','3a4ad5a5f494b36f509ae9a5e5ca02c996e0469825248e3f981994cb1adfb9b4',1798034708605,'20261223160000_family_login',NULL,NULL,1798034708605,1);
INSERT INTO _prisma_migrations VALUES('eb2104fc-25c0-44b4-946d-4c92c5bb4e58','eeec7b34c1fb551288ab649d9437387999a7b0a2af1c91356e9e59e366a11a74',1798034708605,'20261223170000_hide_transactions',NULL,NULL,1798034708605,1);
INSERT INTO _prisma_migrations VALUES('82d286cc-2348-44ba-921a-2f728addbded','326902546bc8286b1fc1d0571732746c409d3c5f13a315bee38680b1bf4582ff',1798034708606,'20261223180000_daily_card_mail',NULL,NULL,1798034708605,1);
INSERT INTO _prisma_migrations VALUES('ca437a9c-b0eb-4abd-98e2-ca32267b8e88','3e075966cf63a59e91afd3809a9f3caacb08637e35144a03c0315bf9ed6ad838',1798034708606,'20261223190000_card_payments',NULL,NULL,1798034708606,1);
INSERT INTO _prisma_migrations VALUES('71399775-a326-4377-b0b4-d033f0911454','2dd19e78683cea915d755b8c4f96a5d823019f740342afa40c8b27920576cf09',1798034708606,'20261223200000_utilities',NULL,NULL,1798034708606,1);
INSERT INTO _prisma_migrations VALUES('23d0a610-f327-4bdb-8ee7-829f83d75cc2','1c38a9c3f73e31f43289a681d6b5e5108c353669c62973e88d5f02ad1fe292e0',1798034708606,'20261223210000_mcp_write',NULL,NULL,1798034708606,1);
CREATE TABLE IF NOT EXISTS "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto'
, "dashboardGroup" TEXT, "institution" TEXT, "last4" TEXT, "currency" TEXT NOT NULL DEFAULT 'CNY', "repaymentDay" INTEGER);
INSERT INTO accounts VALUES('alipay-balance','支付宝','wallet','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('in-transit','在途资金','clearing','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('huabei','花呗','liability','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('alipay-invest','支付宝基金','invest','auto',NULL,'支付宝',NULL,'CNY',NULL);
INSERT INTO accounts VALUES('bank:光大银行:1234','光大银行 1234','bank','auto',NULL,NULL,NULL,'CNY',NULL);
INSERT INTO accounts VALUES('bank:中国光大银行:1234','中国光大银行 1234','bank','auto',NULL,NULL,NULL,'CNY',NULL);
CREATE TABLE IF NOT EXISTS "import_batches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "error" TEXT,
    "coverage" TEXT
, "day" TEXT);
INSERT INTO import_batches VALUES('fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','a.csv','completed','2026-12-23T14:05:08.716+00:00','2026-12-23T14:05:08.745+00:00',NULL,'[{"hash":"fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172","source":"alipay","parsed":7,"skipped":0,"rejected":0,"headerTotal":7,"coverageNote":null}]',NULL);
INSERT INTO import_batches VALUES('3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','b.csv','completed','2026-12-23T14:05:08.756+00:00','2026-12-23T14:05:08.776+00:00',NULL,'[{"hash":"3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657","source":"alipay","parsed":15,"skipped":0,"rejected":0,"headerTotal":15,"coverageNote":null}]',NULL);
CREATE TABLE IF NOT EXISTS "source_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceAccount" TEXT NOT NULL,
    "providerId" TEXT,
    "contentHash" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL
, "confirmedById" TEXT);
INSERT INTO source_records VALUES('200dfd676e48c4389c6cc4ae1ae46e936c403ebf02010364720836b02336bf57','alipay','alipay','a-lunch','200dfd676e48c4389c6cc4ae1ae46e936c403ebf02010364720836b02336bf57',1,NULL);
INSERT INTO source_records VALUES('626c4e4a2d538e2c087b69ee06291192245a55bdc5763cad1b24421220f78472','alipay','alipay','a-huabei','626c4e4a2d538e2c087b69ee06291192245a55bdc5763cad1b24421220f78472',1,NULL);
INSERT INTO source_records VALUES('9a8b7e6118cbbc1b0209037fe2e3ce600fd17eb54a2fa25356165c2c8779032d','alipay','alipay','a-salary','9a8b7e6118cbbc1b0209037fe2e3ce600fd17eb54a2fa25356165c2c8779032d',1,NULL);
INSERT INTO source_records VALUES('5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','alipay','alipay','a-fund','5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a',1,NULL);
INSERT INTO source_records VALUES('b9c42d9baa22465f207b07f6e8d980dc9baf384001c2129735c7fa5f4da5d4d0','alipay','alipay','a-to-b','b9c42d9baa22465f207b07f6e8d980dc9baf384001c2129735c7fa5f4da5d4d0',1,NULL);
INSERT INTO source_records VALUES('f87258fa394e2f12cac2e9526fd972cc6064c1d452841069111f243b42888fe5','alipay','alipay','a-family','f87258fa394e2f12cac2e9526fd972cc6064c1d452841069111f243b42888fe5',1,NULL);
INSERT INTO source_records VALUES('b3803df5fbc22fb121fed02629ce6edd29eba6b2dd55eab7f5b5359e27396fc5','alipay','alipay','a-family-refund','b3803df5fbc22fb121fed02629ce6edd29eba6b2dd55eab7f5b5359e27396fc5',1,NULL);
INSERT INTO source_records VALUES('62282ba0e5ae7be1dc81021c19a206a0d577d5dc6abaa2d6900e0334cd49d324','alipay','alipay','b-lunch','62282ba0e5ae7be1dc81021c19a206a0d577d5dc6abaa2d6900e0334cd49d324',1,NULL);
INSERT INTO source_records VALUES('c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7','alipay','alipay','b-open','c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7',1,NULL);
INSERT INTO source_records VALUES('4c66a1bdb394e8f47022faf420d9f43034854f9e53e44ee065d4eee16f9212f4','alipay','alipay','b-huabei','4c66a1bdb394e8f47022faf420d9f43034854f9e53e44ee065d4eee16f9212f4',1,NULL);
INSERT INTO source_records VALUES('afa746c5d22180a2374ec9b166cb041f6cde2f816f231936c44ee68c34f37170','alipay','alipay','b-income','afa746c5d22180a2374ec9b166cb041f6cde2f816f231936c44ee68c34f37170',1,NULL);
INSERT INTO source_records VALUES('81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','alipay','alipay','b-fund','81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86',1,NULL);
INSERT INTO source_records VALUES('d556e8a3283726c44ece60330b6f2ff1b4f85e5d248a254c61fba22e98f60294','alipay','alipay','b-from-a','d556e8a3283726c44ece60330b6f2ff1b4f85e5d248a254c61fba22e98f60294',1,NULL);
INSERT INTO source_records VALUES('c2c6840801aae060c3547be06a490da2c7ae6594a0bce9cfa3ca29e3d216412e','alipay','alipay','b-family','c2c6840801aae060c3547be06a490da2c7ae6594a0bce9cfa3ca29e3d216412e',1,NULL);
INSERT INTO source_records VALUES('1af15b4d05bd23b0c5ff39e4b2109ccde7e0cb3063e8b9951a119088425bc8d1','alipay','alipay','b-family-refund','1af15b4d05bd23b0c5ff39e4b2109ccde7e0cb3063e8b9951a119088425bc8d1',1,NULL);
INSERT INTO source_records VALUES('d9e306097d927ac111715e6a09fab92db800a505b688c5c9105ff4d2ea1f117e','alipay','alipay','b-personal','d9e306097d927ac111715e6a09fab92db800a505b688c5c9105ff4d2ea1f117e',1,NULL);
INSERT INTO source_records VALUES('4be94dcb7ada9c52de0f92328e4a2c6f0f4c31caf5de21dd2718989d8612d1a9','alipay','alipay','b-credit','4be94dcb7ada9c52de0f92328e4a2c6f0f4c31caf5de21dd2718989d8612d1a9',1,NULL);
INSERT INTO source_records VALUES('9fda135f730077c1bb0765f9a7d37b5e0669b26fee5b0df6f02328426270e7a8','alipay','alipay','b-credit-plain','9fda135f730077c1bb0765f9a7d37b5e0669b26fee5b0df6f02328426270e7a8',1,NULL);
INSERT INTO source_records VALUES('c208d882148aae8df3c5031a53b6fedcb13f0a6154cdda048a4c02bb850cd0d0','alipay','alipay','b-repay','c208d882148aae8df3c5031a53b6fedcb13f0a6154cdda048a4c02bb850cd0d0',1,NULL);
INSERT INTO source_records VALUES('41dc79f276746721d6c1d2b72ad97d6089bcbde34f5fe1e40e8fbfda1d2a72e7','alipay','alipay','b-upgrade','41dc79f276746721d6c1d2b72ad97d6089bcbde34f5fe1e40e8fbfda1d2a72e7',1,NULL);
INSERT INTO source_records VALUES('ab8bea3dce2ee14d397870278e7c9a9d968fd663393086cdcb0c76d2c70cf42c','alipay','alipay','b-card-long','ab8bea3dce2ee14d397870278e7c9a9d968fd663393086cdcb0c76d2c70cf42c',1,NULL);
INSERT INTO source_records VALUES('a82f1d42b2dc02c284e6ce15dc38b0a70ab53009d8a2cbdfe52130b449ce2b34','alipay','alipay','b-card-short','a82f1d42b2dc02c284e6ce15dc38b0a70ab53009d8a2cbdfe52130b449ce2b34',1,NULL);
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
INSERT INTO observations VALUES('6a71c0f44a3ef04b65262750be08c9e257b1ab741846ac5a868569d21cb3b7f9','200dfd676e48c4389c6cc4ae1ae46e936c403ebf02010364720836b02336bf57','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"a-lunch","originalId":"","fee":0,"cents":2000,"merchantRef":"","method":"余额宝","counterparty":"合成面馆","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('4b5f2399d94208e511f56fbde028f0b6b3462e3cc4ab234f77ec402395c08b63','626c4e4a2d538e2c087b69ee06291192245a55bdc5763cad1b24421220f78472','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','2026-04-01 08:00:00','交易成功','{"date":"2026-02-10 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"a-huabei","originalId":"","fee":0,"cents":3000,"merchantRef":"","method":"花呗","counterparty":"合成面馆","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('efec51b17fbd4287566102ff1a889efe9bed791cf8eca07332bdec24571cffc8','9a8b7e6118cbbc1b0209037fe2e3ce600fd17eb54a2fa25356165c2c8779032d','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','2026-04-01 08:00:00','交易成功','{"date":"2026-02-01 09:00:00","type":"收入","status":"交易成功","providerId":"a-salary","originalId":"","fee":0,"cents":90000,"merchantRef":"","method":"余额","counterparty":"合成公司","description":"合成收款","direction":"收入"}');
INSERT INTO observations VALUES('86c849bda9941f8fb6c00286ee0a2ccbbce99218a93f9ec5f0fd102dc3b83d33','5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','2026-04-01 08:00:00','交易成功','{"date":"2026-02-03 10:00:00","type":"投资理财","status":"交易成功","providerId":"a-fund","originalId":"","fee":0,"cents":10000,"merchantRef":"","method":"余额宝","counterparty":"合成基金","description":"蚂蚁财富-合成成长混合A-买入","direction":"不计收支"}');
INSERT INTO observations VALUES('b60d4c9fb8b85bd989c037a543b68ff012fc6f6c5c39a85eb652a2eeb7b115f7','b9c42d9baa22465f207b07f6e8d980dc9baf384001c2129735c7fa5f4da5d4d0','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','2026-04-01 08:00:00','交易成功','{"date":"2026-03-08 09:00:00","type":"转账红包","status":"交易成功","providerId":"a-to-b","originalId":"","fee":0,"cents":6600,"merchantRef":"","method":"余额","counterparty":"合成乙","description":"转账","direction":"支出"}');
INSERT INTO observations VALUES('5822afde4836c12c0a69997ca561aa2671355483abb67d442749d81d87d96973','f87258fa394e2f12cac2e9526fd972cc6064c1d452841069111f243b42888fe5','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','2026-04-01 08:00:00','交易成功','{"date":"2026-03-09 18:00:00","type":"亲友代付","status":"交易成功","providerId":"a-family","originalId":"","fee":0,"cents":880,"merchantRef":"","method":"余额宝","counterparty":"合成超市","description":"亲情卡","direction":"支出"}');
INSERT INTO observations VALUES('a8e813c308d67bc07a08c2f0c8c7a0626df45d783a0528048523229546e741c8','b3803df5fbc22fb121fed02629ce6edd29eba6b2dd55eab7f5b5359e27396fc5','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','fda72a19178b5ef94c840423e22a88310048c0e86bb041d6eb07f2709d9b5172','2026-04-01 08:00:00','退款成功','{"date":"2026-03-10 18:00:00","type":"退款","status":"退款成功","providerId":"a-family-refund","originalId":"","fee":0,"cents":180,"merchantRef":"","method":"余额宝","counterparty":"合成超市","description":"退款-亲情卡","direction":"不计收支"}');
INSERT INTO observations VALUES('be05b86d1490d59c437135a004e1787fca64b3de598b54f9a51b8107ba9be1aa','62282ba0e5ae7be1dc81021c19a206a0d577d5dc6abaa2d6900e0334cd49d324','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-lunch","originalId":"","fee":0,"cents":700,"merchantRef":"","method":"余额宝","counterparty":"合成面馆","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('ebf35cba85417647fdd3dad03c5ae78c439a8f9fce3481d5ba0c408ac13e4545','c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-06 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-open","originalId":"","fee":0,"cents":300,"merchantRef":"","method":"","counterparty":"合成书店","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('664b37f6d67a64ec5d9ce75e25dc63ddbd21cd43034c0e77d8be6a3b0a26ed82','4c66a1bdb394e8f47022faf420d9f43034854f9e53e44ee065d4eee16f9212f4','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-02-11 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-huabei","originalId":"","fee":0,"cents":4000,"merchantRef":"","method":"花呗","counterparty":"合成面馆","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('8e8e6cd42e1c6d3ed67aab606db07e8e93b7cb0d5921dcb489ff3ccdd7149f99','afa746c5d22180a2374ec9b166cb041f6cde2f816f231936c44ee68c34f37170','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-02-02 09:00:00","type":"收入","status":"交易成功","providerId":"b-income","originalId":"","fee":0,"cents":50000,"merchantRef":"","method":"余额","counterparty":"合成工厂","description":"合成收款","direction":"收入"}');
INSERT INTO observations VALUES('63efe814891b97ff191be746502d4a0545c3ed09eb353b46e5758f5eaf5d763a','81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-02-04 10:00:00","type":"投资理财","status":"交易成功","providerId":"b-fund","originalId":"","fee":0,"cents":5000,"merchantRef":"","method":"余额宝","counterparty":"合成基金","description":"蚂蚁财富-合成成长混合A-买入","direction":"不计收支"}');
INSERT INTO observations VALUES('6df8e80079078608323899ee4d98f1eb1c14fc22ffe4639622e5ec5e99df4029','d556e8a3283726c44ece60330b6f2ff1b4f85e5d248a254c61fba22e98f60294','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-08 09:00:02","type":"转账红包","status":"交易成功","providerId":"b-from-a","originalId":"","fee":0,"cents":6600,"merchantRef":"","method":"余额","counterparty":"合成甲","description":"转账","direction":"收入"}');
INSERT INTO observations VALUES('12800fc73e24e6f720307aead06e935ed6118c6e0c68ee3055592ffddfbd10c0','c2c6840801aae060c3547be06a490da2c7ae6594a0bce9cfa3ca29e3d216412e','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-09 18:00:01","type":"日用百货","status":"交易成功","providerId":"b-family","originalId":"","fee":0,"cents":880,"merchantRef":"","method":"亲情卡(合成甲)","counterparty":"合成超市","description":"合成日用品","direction":"不计收支"}');
INSERT INTO observations VALUES('647a07c8b3001e3f14a7d952c02a65c51c82741305262a42ae344807c3363c86','1af15b4d05bd23b0c5ff39e4b2109ccde7e0cb3063e8b9951a119088425bc8d1','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','退款成功','{"date":"2026-03-10 18:00:00","type":"退款","status":"退款成功","providerId":"b-family-refund","originalId":"","fee":0,"cents":180,"merchantRef":"","method":"亲情卡(合成甲)","counterparty":"合成超市","description":"退款-合成日用品","direction":"不计收支"}');
INSERT INTO observations VALUES('915034502a53a25e8218785dcf5fcb84c57188a525df5741e6aa67ab4a12cd0e','d9e306097d927ac111715e6a09fab92db800a505b688c5c9105ff4d2ea1f117e','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-personal","originalId":"","fee":0,"cents":400,"merchantRef":"","method":"账户余额(个人余额)","counterparty":"合成面馆","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('275af6a447a308671a5ad8e5e91d333394e3ca4b287cf312a2b56813826b980a','4be94dcb7ada9c52de0f92328e4a2c6f0f4c31caf5de21dd2718989d8612d1a9','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-credit","originalId":"","fee":0,"cents":1100,"merchantRef":"","method":"光大银行信用购","counterparty":"合成面馆","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('b27c986dd2ebd17c70ba758af60355954b3d0f93cf8f1501a208ebca71b6805e','9fda135f730077c1bb0765f9a7d37b5e0669b26fee5b0df6f02328426270e7a8','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-credit-plain","originalId":"","fee":0,"cents":1200,"merchantRef":"","method":"信用购&合成立减金","counterparty":"合成面馆","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('bb7dd5d979e749518e266375728b41c63696d8c4c7317ee0dfc3d8e298919980','c208d882148aae8df3c5031a53b6fedcb13f0a6154cdda048a4c02bb850cd0d0','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','还款成功','{"date":"2026-03-20 08:00:00","type":"信用借还","status":"还款成功","providerId":"b-repay","originalId":"","fee":0,"cents":2300,"merchantRef":"","method":"余额宝","counterparty":"信用购","description":"信用购自动还款","direction":"不计收支"}');
INSERT INTO observations VALUES('4a72759e949f98f6fbfc5e6aeeb24d928f63c2f66a76276a403fc8efa4fcafea','41dc79f276746721d6c1d2b72ad97d6089bcbde34f5fe1e40e8fbfda1d2a72e7','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"投资理财","status":"交易成功","providerId":"b-upgrade","originalId":"","fee":0,"cents":12,"merchantRef":"","method":"余额","counterparty":"网商银行","description":"余额升级服务收益发放","direction":"不计收支"}');
INSERT INTO observations VALUES('412045096b74940ad4e8f80a3d0001025e80d7dc4d7ddd95bb389f11defaba05','ab8bea3dce2ee14d397870278e7c9a9d968fd663393086cdcb0c76d2c70cf42c','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-card-long","originalId":"","fee":0,"cents":1300,"merchantRef":"","method":"中国光大银行储蓄卡(1234)","counterparty":"合成药店","description":"合成午餐","direction":"支出"}');
INSERT INTO observations VALUES('437395cc53cd701fb09768b9b2d77d16b0f9b49b4d28d1b438c9544fedd6bd54','a82f1d42b2dc02c284e6ce15dc38b0a70ab53009d8a2cbdfe52130b449ce2b34','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','3bdf6f7ce5396e0296a2378757532c2e117180274737bb3908dbf5c6bc45e657','2026-04-01 08:00:00','交易成功','{"date":"2026-03-05 12:00:00","type":"餐饮美食","status":"交易成功","providerId":"b-card-short","originalId":"","fee":0,"cents":1400,"merchantRef":"","method":"光大银行储蓄卡(1234)","counterparty":"合成花店","description":"合成午餐","direction":"支出"}');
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
    "parentId" TEXT, "aiPrivate" BOOLEAN NOT NULL DEFAULT false, "card" TEXT, "method" TEXT,
    CONSTRAINT "transactions_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "source_records" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transactions_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO transactions VALUES('200dfd676e48c4389c6cc4ae1ae46e936c403ebf02010364720836b02336bf57','200dfd676e48c4389c6cc4ae1ae46e936c403ebf02010364720836b02336bf57','expense','posted',NULL,'2026-03-05 12:00:00',2000,'CNY',NULL,NULL,'合成面馆','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','transfer','posted','fund_in_transit','2026-02-03 10:00:00',10000,'CNY',NULL,NULL,'合成基金','蚂蚁财富-合成成长混合A-买入','投资理财',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('626c4e4a2d538e2c087b69ee06291192245a55bdc5763cad1b24421220f78472','626c4e4a2d538e2c087b69ee06291192245a55bdc5763cad1b24421220f78472','expense','posted',NULL,'2026-02-10 12:00:00',3000,'CNY',NULL,NULL,'合成面馆','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('9a8b7e6118cbbc1b0209037fe2e3ce600fd17eb54a2fa25356165c2c8779032d','9a8b7e6118cbbc1b0209037fe2e3ce600fd17eb54a2fa25356165c2c8779032d','income','posted',NULL,'2026-02-01 09:00:00',90000,'CNY',NULL,NULL,'合成公司','合成收款','收入',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('b3803df5fbc22fb121fed02629ce6edd29eba6b2dd55eab7f5b5359e27396fc5','b3803df5fbc22fb121fed02629ce6edd29eba6b2dd55eab7f5b5359e27396fc5','refund','posted','unlinked_refund','2026-03-10 18:00:00',180,'CNY',NULL,NULL,'合成超市','退款-亲情卡',NULL,NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('b9c42d9baa22465f207b07f6e8d980dc9baf384001c2129735c7fa5f4da5d4d0','b9c42d9baa22465f207b07f6e8d980dc9baf384001c2129735c7fa5f4da5d4d0','expense','posted',NULL,'2026-03-08 09:00:00',6600,'CNY',NULL,NULL,'合成乙','转账','转账红包',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('f87258fa394e2f12cac2e9526fd972cc6064c1d452841069111f243b42888fe5','f87258fa394e2f12cac2e9526fd972cc6064c1d452841069111f243b42888fe5','expense','posted',NULL,'2026-03-09 18:00:00',880,'CNY',NULL,NULL,'合成超市','亲情卡','亲友代付',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('1af15b4d05bd23b0c5ff39e4b2109ccde7e0cb3063e8b9951a119088425bc8d1','1af15b4d05bd23b0c5ff39e4b2109ccde7e0cb3063e8b9951a119088425bc8d1','refund','unresolved','unknown_funding_account','2026-03-10 18:00:00',180,'CNY',NULL,NULL,'合成超市','退款-合成日用品',NULL,NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('41dc79f276746721d6c1d2b72ad97d6089bcbde34f5fe1e40e8fbfda1d2a72e7','41dc79f276746721d6c1d2b72ad97d6089bcbde34f5fe1e40e8fbfda1d2a72e7','expense','unresolved','unknown_direction','2026-03-05 12:00:00',12,'CNY',NULL,NULL,'网商银行','余额升级服务收益发放','投资理财',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('4be94dcb7ada9c52de0f92328e4a2c6f0f4c31caf5de21dd2718989d8612d1a9','4be94dcb7ada9c52de0f92328e4a2c6f0f4c31caf5de21dd2718989d8612d1a9','expense','unresolved','unknown_funding_account','2026-03-05 12:00:00',1100,'CNY',NULL,NULL,'合成面馆','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('4c66a1bdb394e8f47022faf420d9f43034854f9e53e44ee065d4eee16f9212f4','4c66a1bdb394e8f47022faf420d9f43034854f9e53e44ee065d4eee16f9212f4','expense','posted',NULL,'2026-02-11 12:00:00',4000,'CNY',NULL,NULL,'合成面馆','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('62282ba0e5ae7be1dc81021c19a206a0d577d5dc6abaa2d6900e0334cd49d324','62282ba0e5ae7be1dc81021c19a206a0d577d5dc6abaa2d6900e0334cd49d324','expense','posted',NULL,'2026-03-05 12:00:00',700,'CNY',NULL,NULL,'合成面馆','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','transfer','posted','fund_in_transit','2026-02-04 10:00:00',5000,'CNY',NULL,NULL,'合成基金','蚂蚁财富-合成成长混合A-买入','投资理财',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('9fda135f730077c1bb0765f9a7d37b5e0669b26fee5b0df6f02328426270e7a8','9fda135f730077c1bb0765f9a7d37b5e0669b26fee5b0df6f02328426270e7a8','expense','unresolved','unproven_split_funding','2026-03-05 12:00:00',1200,'CNY',NULL,NULL,'合成面馆','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('a82f1d42b2dc02c284e6ce15dc38b0a70ab53009d8a2cbdfe52130b449ce2b34','a82f1d42b2dc02c284e6ce15dc38b0a70ab53009d8a2cbdfe52130b449ce2b34','expense','posted',NULL,'2026-03-05 12:00:00',1400,'CNY',NULL,NULL,'合成花店','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('ab8bea3dce2ee14d397870278e7c9a9d968fd663393086cdcb0c76d2c70cf42c','ab8bea3dce2ee14d397870278e7c9a9d968fd663393086cdcb0c76d2c70cf42c','expense','posted',NULL,'2026-03-05 12:00:00',1300,'CNY',NULL,NULL,'合成药店','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('afa746c5d22180a2374ec9b166cb041f6cde2f816f231936c44ee68c34f37170','afa746c5d22180a2374ec9b166cb041f6cde2f816f231936c44ee68c34f37170','income','posted',NULL,'2026-02-02 09:00:00',50000,'CNY',NULL,NULL,'合成工厂','合成收款','收入',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('c208d882148aae8df3c5031a53b6fedcb13f0a6154cdda048a4c02bb850cd0d0','c208d882148aae8df3c5031a53b6fedcb13f0a6154cdda048a4c02bb850cd0d0','expense','unresolved','unknown_direction','2026-03-20 08:00:00',2300,'CNY',NULL,NULL,'信用购','信用购自动还款','信用借还',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('c2c6840801aae060c3547be06a490da2c7ae6594a0bce9cfa3ca29e3d216412e','c2c6840801aae060c3547be06a490da2c7ae6594a0bce9cfa3ca29e3d216412e','expense','unresolved','unknown_direction','2026-03-09 18:00:01',880,'CNY',NULL,NULL,'合成超市','合成日用品','日用百货',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7','c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7','expense','posted',NULL,'2026-03-06 12:00:00',300,'CNY',NULL,NULL,'合成书店','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('d556e8a3283726c44ece60330b6f2ff1b4f85e5d248a254c61fba22e98f60294','d556e8a3283726c44ece60330b6f2ff1b4f85e5d248a254c61fba22e98f60294','income','posted',NULL,'2026-03-08 09:00:02',6600,'CNY',NULL,NULL,'合成甲','转账','转账红包',NULL,NULL,NULL,0,NULL,NULL);
INSERT INTO transactions VALUES('d9e306097d927ac111715e6a09fab92db800a505b688c5c9105ff4d2ea1f117e','d9e306097d927ac111715e6a09fab92db800a505b688c5c9105ff4d2ea1f117e','expense','unresolved','unknown_funding_account','2026-03-05 12:00:00',400,'CNY',NULL,NULL,'合成面馆','合成午餐','餐饮美食',NULL,NULL,NULL,0,NULL,NULL);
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
INSERT INTO postings VALUES('cmy07fwfs0000p3zye16d16m4','200dfd676e48c4389c6cc4ae1ae46e936c403ebf02010364720836b02336bf57','alipay-balance',-2000,'CNY','2026-03-05 12:00:00');
INSERT INTO postings VALUES('cmy07fwfs0001p3zy1z7c63aw','5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','alipay-balance',-10000,'CNY','2026-02-03 10:00:00');
INSERT INTO postings VALUES('cmy07fwfs0002p3zytakzkep6','5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','in-transit',10000,'CNY','2026-02-03 10:00:00');
INSERT INTO postings VALUES('cmy07fwfs0003p3zyh349gacs','626c4e4a2d538e2c087b69ee06291192245a55bdc5763cad1b24421220f78472','huabei',-3000,'CNY','2026-02-10 12:00:00');
INSERT INTO postings VALUES('cmy07fwfs0004p3zynfjhznrf','9a8b7e6118cbbc1b0209037fe2e3ce600fd17eb54a2fa25356165c2c8779032d','alipay-balance',90000,'CNY','2026-02-01 09:00:00');
INSERT INTO postings VALUES('cmy07fwfs0005p3zyy1qs0rg0','b3803df5fbc22fb121fed02629ce6edd29eba6b2dd55eab7f5b5359e27396fc5','alipay-balance',180,'CNY','2026-03-10 18:00:00');
INSERT INTO postings VALUES('cmy07fwfs0006p3zy67pgq363','b9c42d9baa22465f207b07f6e8d980dc9baf384001c2129735c7fa5f4da5d4d0','alipay-balance',-6600,'CNY','2026-03-08 09:00:00');
INSERT INTO postings VALUES('cmy07fwfs0007p3zyp4vs8m0m','f87258fa394e2f12cac2e9526fd972cc6064c1d452841069111f243b42888fe5','alipay-balance',-880,'CNY','2026-03-09 18:00:00');
INSERT INTO postings VALUES('cmy07fwgv0008p3zy3ohn0gxh','4c66a1bdb394e8f47022faf420d9f43034854f9e53e44ee065d4eee16f9212f4','huabei',-4000,'CNY','2026-02-11 12:00:00');
INSERT INTO postings VALUES('cmy07fwgv0009p3zyt79znvw0','62282ba0e5ae7be1dc81021c19a206a0d577d5dc6abaa2d6900e0334cd49d324','alipay-balance',-700,'CNY','2026-03-05 12:00:00');
INSERT INTO postings VALUES('cmy07fwgv000ap3zy5zqz06de','81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','alipay-balance',-5000,'CNY','2026-02-04 10:00:00');
INSERT INTO postings VALUES('cmy07fwgv000bp3zy5dhzhpt0','81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','in-transit',5000,'CNY','2026-02-04 10:00:00');
INSERT INTO postings VALUES('cmy07fwgv000cp3zyp0b93ubl','a82f1d42b2dc02c284e6ce15dc38b0a70ab53009d8a2cbdfe52130b449ce2b34','bank:光大银行:1234',-1400,'CNY','2026-03-05 12:00:00');
INSERT INTO postings VALUES('cmy07fwgv000dp3zypuwpt9f3','ab8bea3dce2ee14d397870278e7c9a9d968fd663393086cdcb0c76d2c70cf42c','bank:中国光大银行:1234',-1300,'CNY','2026-03-05 12:00:00');
INSERT INTO postings VALUES('cmy07fwgv000ep3zyvraxi83g','afa746c5d22180a2374ec9b166cb041f6cde2f816f231936c44ee68c34f37170','alipay-balance',50000,'CNY','2026-02-02 09:00:00');
INSERT INTO postings VALUES('cmy07fwgv000fp3zyea1cnt17','d556e8a3283726c44ece60330b6f2ff1b4f85e5d248a254c61fba22e98f60294','alipay-balance',6600,'CNY','2026-03-08 09:00:02');
INSERT INTO postings VALUES('correction:c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7:funding','c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7','alipay-balance',-300,'CNY','2026-03-06 12:00:00');
CREATE TABLE IF NOT EXISTS "sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expiresAt" DATETIME NOT NULL
, "role" TEXT NOT NULL DEFAULT 'owner');
CREATE TABLE IF NOT EXISTS "balance_snapshots" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "effectiveAt" TEXT NOT NULL,
    "balanceCents" BIGINT NOT NULL,
    "cnyCents" BIGINT,
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "balance_snapshots_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO balance_snapshots VALUES('9352420c-bda3-4597-9f74-6e396652fc85','alipay-balance','2026-03-31 23:59:59.999',100000,NULL,0);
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
INSERT INTO classifications VALUES('200dfd676e48c4389c6cc4ae1ae46e936c403ebf02010364720836b02336bf57','food','provider',NULL,'合成面馆','expense','合成面馆',0,0,0);
INSERT INTO classifications VALUES('5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','transfer','provider',NULL,NULL,'transfer','合成基金',0,1,0);
INSERT INTO classifications VALUES('626c4e4a2d538e2c087b69ee06291192245a55bdc5763cad1b24421220f78472','food','provider',NULL,'合成面馆','expense','合成面馆',0,0,0);
INSERT INTO classifications VALUES('9a8b7e6118cbbc1b0209037fe2e3ce600fd17eb54a2fa25356165c2c8779032d','other-income-3','provider',NULL,'合成公司','income','合成公司',0,0,0);
INSERT INTO classifications VALUES('b9c42d9baa22465f207b07f6e8d980dc9baf384001c2129735c7fa5f4da5d4d0','social-1','provider',NULL,NULL,'expense','合成乙',0,1,0);
INSERT INTO classifications VALUES('f87258fa394e2f12cac2e9526fd972cc6064c1d452841069111f243b42888fe5','shopping-1','keyword',NULL,NULL,'expense','合成超市',0,1,0);
INSERT INTO classifications VALUES('b3803df5fbc22fb121fed02629ce6edd29eba6b2dd55eab7f5b5359e27396fc5','shopping-1','merchant',NULL,NULL,'expense','合成超市',0,0,0);
INSERT INTO classifications VALUES('4c66a1bdb394e8f47022faf420d9f43034854f9e53e44ee065d4eee16f9212f4','food','provider',NULL,'合成面馆','expense','合成面馆',0,0,0);
INSERT INTO classifications VALUES('62282ba0e5ae7be1dc81021c19a206a0d577d5dc6abaa2d6900e0334cd49d324','food','provider',NULL,'合成面馆','expense','合成面馆',0,0,0);
INSERT INTO classifications VALUES('81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','transfer','provider',NULL,NULL,'transfer','合成基金',0,1,0);
INSERT INTO classifications VALUES('a82f1d42b2dc02c284e6ce15dc38b0a70ab53009d8a2cbdfe52130b449ce2b34','food','provider',NULL,'合成花店','expense','合成花店',0,0,0);
INSERT INTO classifications VALUES('ab8bea3dce2ee14d397870278e7c9a9d968fd663393086cdcb0c76d2c70cf42c','food','provider',NULL,'合成药店','expense','合成药店',0,0,0);
INSERT INTO classifications VALUES('afa746c5d22180a2374ec9b166cb041f6cde2f816f231936c44ee68c34f37170','other-income-3','provider',NULL,'合成工厂','income','合成工厂',0,0,0);
INSERT INTO classifications VALUES('d556e8a3283726c44ece60330b6f2ff1b4f85e5d248a254c61fba22e98f60294',NULL,NULL,NULL,NULL,'income','合成甲',0,1,0);
INSERT INTO classifications VALUES('c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7','food','provider',NULL,'合成书店','expense','合成书店',0,0,0);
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
, "chatEnabled" BOOLEAN NOT NULL DEFAULT false);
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
INSERT INTO owner_corrections VALUES('c6bd73b92b4cd74d4b61802e36415bd3608e9e952f381dd01e8c2d20dffa4fa7','account','alipay-balance','2026-12-23T14:05:08.789+00:00');
CREATE TABLE IF NOT EXISTS "securities" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "market" TEXT NOT NULL,
  "priceCurrencyUnverifiedAt" TEXT
, "navFrom" TEXT, "navTo" TEXT, "purchaseFee" INTEGER);
INSERT INTO securities VALUES('synthetic-fund','900001','合成成长混合A','mixed','fund',NULL,'2025-12-01','2026-03-05',0);
CREATE TABLE IF NOT EXISTS "holdings" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "securityId" TEXT NOT NULL, "mayMissShares" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "holdings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "holdings_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "securities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO holdings VALUES('fund:900001','alipay-invest','synthetic-fund',1);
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
INSERT INTO holding_trades VALUES('fund:opening:900001','fund:900001','opening','2026-02-02',0,0,0,NULL,NULL);
INSERT INTO holding_trades VALUES('fund:5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a','fund:900001','buy','2026-02-03',10000,10000,0,'5fd0314feecda3c58fec6c32e6954ca47f19a123798627859949eb5cd66ab66a',NULL);
INSERT INTO holding_trades VALUES('fund:81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86','fund:900001','buy','2026-02-04',5000,5000,0,'81efc14ce0da3ef62f1af9f19faca3d1aa614f8953b971971ed46ed7a3b20c86',NULL);
CREATE TABLE IF NOT EXISTS "daily_prices" (
  "securityId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "price" BIGINT NOT NULL,
  PRIMARY KEY ("securityId", "date"),
  CONSTRAINT "daily_prices_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "securities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-05',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-06',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-07',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-08',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-09',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-12',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-13',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-14',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-15',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-16',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-19',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-20',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-21',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-22',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-23',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-26',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-27',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-28',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-29',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-01-30',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-02',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-03',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-04',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-05',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-06',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-09',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-10',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-11',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-12',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-13',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-16',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-17',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-18',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-19',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-20',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-23',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-24',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-25',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-26',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-02-27',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-03-02',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-03-03',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-03-04',1000000);
INSERT INTO daily_prices VALUES('synthetic-fund','2026-03-05',1000000);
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
INSERT INTO fund_lookups VALUES('合成成长混合A','matched','900001','混合型','2026-04-01T00:00:00.000+00:00');
CREATE TABLE IF NOT EXISTS "advice_state" (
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
CREATE TABLE IF NOT EXISTS "advice_dismissals" (
    "findingId" TEXT NOT NULL PRIMARY KEY,
    "ratios" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "hidden_transactions" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "hiddenAt" DATETIME
);
CREATE TABLE IF NOT EXISTS "hidden_merchants" (
    "merchant" TEXT NOT NULL PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS "utility_tariffs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "validFrom" TEXT NOT NULL,
    "tiers" TEXT NOT NULL,
    "timeOfUse" BOOLEAN NOT NULL DEFAULT false,
    "valleyShare" REAL,
    "source" TEXT,
    "sourceDate" TEXT
);
INSERT INTO utility_tariffs VALUES('electricity-zhejiang','electricity','2024-05-30','[{"upTo":2760,"price":0.538,"peak":0.568,"valley":0.288},{"upTo":4800,"price":0.588,"peak":0.618,"valley":0.338},{"upTo":null,"price":0.838,"peak":0.868,"valley":0.588}]',1,NULL,'浙江省电网销售电价表（象山县政府公开）https://www.xiangshan.gov.cn/art/2024/5/30/art_1229796252_59176250.html','2024-05-30');
CREATE TABLE IF NOT EXISTS "utility_readings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "fromDate" TEXT,
    "cents" BIGINT,
    "units" REAL
);
CREATE TABLE IF NOT EXISTS "utility_known" (
    "kind" TEXT NOT NULL PRIMARY KEY,
    "paidOn" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "petrol_prices" (
    "province" TEXT NOT NULL PRIMARY KEY,
    "validFrom" TEXT NOT NULL,
    "price92" REAL NOT NULL,
    "price95" REAL NOT NULL,
    "change92" REAL,
    "change95" REAL,
    "fetchedAt" DATETIME NOT NULL
);
CREATE TABLE IF NOT EXISTS "ai_changes" (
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
CREATE UNIQUE INDEX "utility_tariffs_kind_validFrom_key" ON "utility_tariffs"("kind", "validFrom");
CREATE UNIQUE INDEX "utility_readings_kind_type_date_key" ON "utility_readings"("kind", "type", "date");
CREATE UNIQUE INDEX "ai_changes_tokenId_requestKey_key" ON "ai_changes"("tokenId", "requestKey");
CREATE INDEX "ai_changes_createdAt_idx" ON "ai_changes"("createdAt");
COMMIT;
