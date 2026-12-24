-- 支付宝余额 and 余额宝 are two pockets of one wallet. alipay-balance becomes the account 支付宝 and takes over alipay-fund.

-- An entry without a time was typed after the other entries of its day, or it would have been replaced by them.
UPDATE "balance_snapshots" SET "acknowledged" = 1
WHERE "effectiveAt" LIKE '% 23:59:59.999' AND "id" NOT LIKE 'statement:%' AND EXISTS (
  SELECT 1 FROM "balance_snapshots" other WHERE other."accountId" = "balance_snapshots"."accountId" AND other."id" <> "balance_snapshots"."id"
    AND substr(other."effectiveAt", 1, 10) = substr("balance_snapshots"."effectiveAt", 1, 10)
    AND other."acknowledged" AND other."balanceCents" = "balance_snapshots"."balanceCents"
);
DELETE FROM "balance_snapshots" WHERE "accountId" IN (SELECT "id" FROM "accounts" WHERE "currency" = 'CNY') AND EXISTS (
  SELECT 1 FROM "balance_snapshots" typed WHERE typed."accountId" = "balance_snapshots"."accountId" AND typed."id" <> "balance_snapshots"."id"
    AND typed."id" NOT LIKE 'statement:%' AND typed."effectiveAt" = substr("balance_snapshots"."effectiveAt", 1, 10) || ' 23:59:59.999'
);

CREATE TEMP TABLE "pocket_legs" AS
SELECT p."accountId" AS account, p."amountCents" AS cents, a."mode" <> 'manual' AS counts,
  CASE length(p."effectiveAt") WHEN 10 THEN p."effectiveAt" || ' 23:59:59.999' WHEN 16 THEN replace(p."effectiveAt", 'T', ' ') || ':00.000'
    WHEN 19 THEN replace(p."effectiveAt", 'T', ' ') || '.000' ELSE replace(p."effectiveAt", 'T', ' ') END AS at
FROM "postings" p JOIN "transactions" t ON t."id" = p."transactionId" JOIN "accounts" a ON a."id" = p."accountId"
WHERE p."accountId" IN ('alipay-balance', 'alipay-fund') AND p."currency" = 'CNY' AND t."state" = 'posted' AND t."mergedIntoId" IS NULL;

-- The entries of both pockets. gap marks one that is still a question.
CREATE TEMP TABLE "pocket_entries" AS
SELECT s."id" AS id, s."accountId" AS account, s."effectiveAt" AS at, substr(s."effectiveAt", 1, 10) AS day, s."balanceCents" AS cents, s."acknowledged" AS acknowledged, 0 AS gap
FROM "balance_snapshots" s WHERE s."accountId" IN ('alipay-balance', 'alipay-fund');
UPDATE "pocket_entries" SET gap = 1 WHERE NOT acknowledged AND cents <> (
  SELECT prior.cents + coalesce((SELECT sum(leg.cents) FROM "pocket_legs" leg
    WHERE leg.account = prior.account AND leg.counts AND leg.at > prior.at AND leg.at <= "pocket_entries".at), 0)
  FROM "pocket_entries" prior WHERE prior.account = "pocket_entries".account AND prior.at < "pocket_entries".at ORDER BY prior.at DESC LIMIT 1
);

-- Entries of both pockets on one day are one entry, at the time of the earlier pocket. Later rows of that day still count.
CREATE TEMP TABLE "wallet_moments" AS
SELECT min(last) AS at, day, 1 AS shared FROM (SELECT account, day, max(at) AS last FROM "pocket_entries" GROUP BY account, day)
GROUP BY day HAVING count(*) = 2;
INSERT INTO "wallet_moments" SELECT at, day, 0 FROM "pocket_entries" WHERE day NOT IN (SELECT day FROM "wallet_moments");

-- What each pocket showed at that moment: its last entry and the rows since, or its first entry without the rows until then.
CREATE TEMP TABLE "pocket_values" AS
SELECT moment.at AS at, account.id AS account, CASE WHEN moment.shared
  THEN (SELECT max(e.at) FROM "pocket_entries" e WHERE e.account = account.id AND e.day = moment.day)
  ELSE coalesce((SELECT max(e.at) FROM "pocket_entries" e WHERE e.account = account.id AND e.at <= moment.at),
    (SELECT min(e.at) FROM "pocket_entries" e WHERE e.account = account.id AND EXISTS (SELECT 1 FROM "pocket_legs" leg WHERE leg.account = account.id AND leg.counts)))
  END AS anchor
FROM "wallet_moments" moment JOIN (SELECT DISTINCT account AS id FROM "pocket_entries") account;

CREATE TEMP TABLE "wallet_entries" AS
SELECT moment.at AS at,
  (SELECT min(e.id) FROM "pocket_entries" e WHERE CASE WHEN moment.shared THEN e.day = moment.day ELSE e.at = moment.at END) AS id,
  (SELECT min(e.acknowledged) FROM "pocket_entries" e WHERE CASE WHEN moment.shared THEN e.day = moment.day ELSE e.at = moment.at END) AS acknowledged,
  (SELECT max(e.gap) FROM "pocket_entries" e WHERE CASE WHEN moment.shared THEN e.day = moment.day ELSE e.at = moment.at END) AS gap,
  (SELECT sum(e.cents
      + coalesce((SELECT sum(leg.cents) FROM "pocket_legs" leg WHERE leg.account = e.account AND leg.counts AND leg.at > e.at AND leg.at <= moment.at), 0)
      - coalesce((SELECT sum(leg.cents) FROM "pocket_legs" leg WHERE leg.account = e.account AND leg.counts AND leg.at > moment.at AND leg.at <= e.at), 0))
    FROM "pocket_values" v JOIN "pocket_entries" e ON e.account = v.account AND e.at = v.anchor WHERE v.at = moment.at) AS cents
FROM "wallet_moments" moment;
-- A pocket whose first entry no row explains was no question before, so it is none now.
UPDATE "wallet_entries" SET acknowledged = 1 WHERE NOT gap AND cents <> (
  SELECT prior.cents + coalesce((SELECT sum(leg.cents) FROM "pocket_legs" leg WHERE leg.at > prior.at AND leg.at <= "wallet_entries".at), 0)
  FROM "wallet_entries" prior WHERE prior.at < "wallet_entries".at ORDER BY prior.at DESC LIMIT 1
);

INSERT INTO "accounts" ("id", "name", "kind", "mode", "dashboardGroup", "institution", "last4", "currency", "repaymentDay")
SELECT 'alipay-balance', '支付宝', 'wallet', "mode", NULL, "institution", "last4", "currency", NULL FROM "accounts"
WHERE "id" = 'alipay-fund' AND NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = 'alipay-balance');
UPDATE "accounts" SET "name" = '支付宝' WHERE "id" = 'alipay-balance';
UPDATE "accounts" SET "mode" = 'auto' WHERE "id" = 'alipay-balance' AND EXISTS (
  SELECT 1 FROM "accounts" fund WHERE fund."id" = 'alipay-fund' AND fund."mode" <> (SELECT "mode" FROM "accounts" WHERE "id" = 'alipay-balance')
);

DELETE FROM "balance_snapshots" WHERE "accountId" IN ('alipay-balance', 'alipay-fund');
INSERT INTO "balance_snapshots" ("id", "accountId", "effectiveAt", "balanceCents", "acknowledged")
SELECT id, 'alipay-balance', at, cents, acknowledged FROM "wallet_entries";

UPDATE "postings" SET "accountId" = 'alipay-balance' WHERE "accountId" = 'alipay-fund';
UPDATE "owner_corrections" SET "value" = 'alipay-balance' WHERE "field" = 'account' AND "value" = 'alipay-fund';
UPDATE "recurring_charges" SET "accountId" = 'alipay-balance' WHERE "accountId" = 'alipay-fund';
UPDATE "match_decisions" SET "patch" = replace("patch", '"accountId":"alipay-fund"', '"accountId":"alipay-balance"') WHERE "patch" LIKE '%"alipay-fund"%';
UPDATE "holding_trades" SET "holdingId" = (
  SELECT kept."id" FROM "holdings" moved JOIN "holdings" kept ON kept."securityId" = moved."securityId" AND kept."accountId" = 'alipay-balance'
  WHERE moved."id" = "holding_trades"."holdingId"
) WHERE "holdingId" IN (SELECT moved."id" FROM "holdings" moved JOIN "holdings" kept ON kept."securityId" = moved."securityId"
  AND kept."accountId" = 'alipay-balance' WHERE moved."accountId" = 'alipay-fund');
DELETE FROM "holdings" WHERE "accountId" = 'alipay-fund' AND "securityId" IN (SELECT "securityId" FROM "holdings" WHERE "accountId" = 'alipay-balance');
UPDATE "holdings" SET "accountId" = 'alipay-balance' WHERE "accountId" = 'alipay-fund';
DELETE FROM "accounts" WHERE "id" = 'alipay-fund';

DROP TABLE "wallet_entries";
DROP TABLE "pocket_values";
DROP TABLE "wallet_moments";
DROP TABLE "pocket_entries";
DROP TABLE "pocket_legs";

-- Web startup reads the open Alipay transfers again. Those between the pockets are no question any more.
INSERT OR IGNORE INTO "startup_tasks" ("name") VALUES ('rematch');
