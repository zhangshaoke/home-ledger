-- Several people can have an Alipay and a WeChat of their own in the books. A login is the sourceAccount of its rows:
-- alipay, alipay:2, wechat and so on. The marker is a keyed hash of what a file prints about its owner. The key is no part of the database.
CREATE TABLE "login_markers" (
  "marker" TEXT NOT NULL PRIMARY KEY,
  "login" TEXT NOT NULL
);

-- The books are of one or two people. 1 is the first one, who has every account so far.
-- personChosen: the owner said so, and nothing else changes it.
ALTER TABLE "accounts" ADD COLUMN "personId" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "accounts" ADD COLUMN "personChosen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "dashboard_settings" ADD COLUMN "firstPerson" TEXT NOT NULL DEFAULT '我';
ALTER TABLE "dashboard_settings" ADD COLUMN "secondPerson" TEXT NOT NULL DEFAULT '老婆';

-- Whose a login is, when the owner said so. Otherwise the first login of a wallet is of the first person and a further one of the second.
CREATE TABLE "login_people" (
  "login" TEXT NOT NULL PRIMARY KEY,
  "personId" INTEGER NOT NULL
);

-- The read rows of a file that waits for the answer whose it is.
ALTER TABLE "import_batches" ADD COLUMN "waiting" TEXT;

-- Web startup reads the open rows again. It also finds the login of every stored wallet file.
INSERT OR IGNORE INTO "startup_tasks" ("name") VALUES ('rematch');
INSERT OR IGNORE INTO "startup_tasks" ("name") VALUES ('open_rows');
