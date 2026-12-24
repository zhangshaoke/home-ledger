-- The wallet of every Alipay login is called 余额宝. A name that the owner chose stays.
UPDATE "accounts" SET "name" = '余额宝'
WHERE ("id" = 'alipay-balance' OR "id" GLOB 'alipay-balance:*') AND "name" = '支付宝';
