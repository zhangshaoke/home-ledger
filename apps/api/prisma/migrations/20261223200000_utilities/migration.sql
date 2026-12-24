-- Prices the owner can edit. tiers is JSON: [{ upTo, price, peak, valley }], upTo in units per calendar year, prices in yuan. Without a valleyShare, the bills show it.
CREATE TABLE "utility_tariffs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "validFrom" TEXT NOT NULL,
    "tiers" TEXT NOT NULL,
    "timeOfUse" BOOLEAN NOT NULL DEFAULT false,
    "valleyShare" REAL,
    "source" TEXT,
    "sourceDate" TEXT
);
CREATE UNIQUE INDEX "utility_tariffs_kind_validFrom_key" ON "utility_tariffs"("kind", "validFrom");

-- One meter, below 1 kV, with taxes and surcharges. The page names no first day, so its own date stands here.
INSERT INTO "utility_tariffs" ("id", "kind", "validFrom", "tiers", "timeOfUse", "source", "sourceDate") VALUES (
    'electricity-zhejiang', 'electricity', '2024-05-30',
    '[{"upTo":2760,"price":0.538,"peak":0.568,"valley":0.288},{"upTo":4800,"price":0.588,"peak":0.618,"valley":0.338},{"upTo":null,"price":0.838,"peak":0.868,"valley":0.588}]', true,
    '浙江省电网销售电价表（象山县政府公开）https://www.xiangshan.gov.cn/art/2024/5/30/art_1229796252_59176250.html', '2024-05-30'
);

-- What the provider shows: the balance left, the meter, or a bill.
CREATE TABLE "utility_readings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "fromDate" TEXT,
    "cents" BIGINT,
    "units" REAL
);
CREATE UNIQUE INDEX "utility_readings_kind_type_date_key" ON "utility_readings"("kind", "type", "date");

-- The owner knows that this balance runs out. Valid until a payment after paidOn.
CREATE TABLE "utility_known" (
    "kind" TEXT NOT NULL PRIMARY KEY,
    "paidOn" TEXT NOT NULL
);

-- The last good price of petrol in yuan per litre, and the change to the one before.
CREATE TABLE "petrol_prices" (
    "province" TEXT NOT NULL PRIMARY KEY,
    "validFrom" TEXT NOT NULL,
    "price92" REAL NOT NULL,
    "price95" REAL NOT NULL,
    "change92" REAL,
    "change95" REAL,
    "fetchedAt" DATETIME NOT NULL
);

-- An empty label tells web startup to classify the stored rows again, now with the finer categories below 居住缴费 and 交通出行.
UPDATE "classifications" SET "label" = '';
