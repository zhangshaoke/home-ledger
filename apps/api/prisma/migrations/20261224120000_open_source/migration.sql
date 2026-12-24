-- The defaults no longer fit one household. A database that was used before keeps what applied to it until now.
CREATE TEMP TABLE "used_before" AS SELECT 1 AS yes
WHERE EXISTS (SELECT 1 FROM "dashboard_settings") OR EXISTS (SELECT 1 FROM "accounts") OR EXISTS (SELECT 1 FROM "import_batches")
  OR EXISTS (SELECT 1 FROM "sessions") OR EXISTS (SELECT 1 FROM "job_runs") OR EXISTS (SELECT 1 FROM "recurring_charges")
  OR EXISTS (SELECT 1 FROM "utility_readings") OR EXISTS (SELECT 1 FROM "petrol_prices");

-- SQLite cannot change the default of a column.
CREATE TABLE "new_dashboard_settings" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "savingsTarget" REAL NOT NULL DEFAULT 0.5,
  "aiEnabled" BOOLEAN NOT NULL DEFAULT false,
  "chatEnabled" BOOLEAN NOT NULL DEFAULT false,
  "firstPerson" TEXT NOT NULL DEFAULT '我',
  "secondPerson" TEXT NOT NULL DEFAULT '家人',
  "province" TEXT
);
INSERT INTO "new_dashboard_settings" ("id", "savingsTarget", "aiEnabled", "chatEnabled", "firstPerson", "secondPerson", "province")
SELECT "id", "savingsTarget", "aiEnabled", "chatEnabled", "firstPerson", "secondPerson", '浙江' FROM "dashboard_settings";
DROP TABLE "dashboard_settings";
ALTER TABLE "new_dashboard_settings" RENAME TO "dashboard_settings";
INSERT INTO "dashboard_settings" ("id", "secondPerson", "province")
SELECT 1, '老婆', '浙江' FROM "used_before" WHERE NOT EXISTS (SELECT 1 FROM "dashboard_settings");

-- A new database gets electricity prices only with the province they are for.
DELETE FROM "utility_tariffs" WHERE "id" = 'electricity-zhejiang' AND NOT EXISTS (SELECT 1 FROM "used_before");

DROP TABLE "used_before";
