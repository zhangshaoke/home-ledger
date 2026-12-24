# Contributing

[简体中文](CONTRIBUTING.zh-CN.md)

Reports of problems and changes are welcome. For a larger change, please open an issue first and describe your idea.

## Never upload real data

**Do not attach a real statement to an issue, discussion, PR or test, and no screenshot with real data either. Not even a redacted one.**

Public content is copied and searched, and copies can remain after it is deleted. Statement files also contain things that you do not see, such as names, account numbers, card numbers and transaction numbers. The same is true for databases, backups and logs.

If you published real data by accident, delete it at once and ask [GitHub Support](https://support.github.com/) to clear the cache. Revoke passwords, authorization codes, tokens and keys immediately.

## How to make an invented sample

When a statement cannot be read, we need its **format**, not your data. Create a new empty file and type a few rows yourself. Do not edit a real statement.

### CSV and XLSX

1. Copy the text above the table and **the header row** exactly, with punctuation and spaces. Replace names, account numbers and nicknames by a name like 「测试甲」 (Test A).
2. Write two or three rows and invent every column: `2026-01-02 12:00:00` as the time, `12.34` as the amount, 「示例商户」 (Example merchant) as the merchant and `test-1` as the number.
3. If something is special about the row that fails, for example an amount with a comma or a rare word as the status, put that into the invented row.
4. Paste it into the issue as text.

For example:

```text
微信支付账单明细
微信昵称：[测试甲]
导出时间：[2026-02-01 12:00:00]
共1笔记录
交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注
2026-01-02 12:00:00,商户消费,示例商户,测试商品,支出,12.34,零钱,支付成功,test-1,,
```

### PDF and mail

Do not upload the file. Write down as text:

1. The title and the header of each column, from left to right.
2. Two or three invented rows, and where a row wraps.
3. The text of the page header, the page footer and the row with totals, also with invented content.
4. The number of pages, and whether there is a password for opening it.

If you know the code, you can write a test directly. The `*.test-helper.ts` files in `apps/api/src/ingest/parsers/` make invented PDFs and mails, and `apps/api/src/ingest/fixtures.test-helper.ts` makes invented CSV, XLSX and ZIP files.

### Check before you send it

Read it once from the beginning. It must not contain names, mobile numbers, mail addresses, card numbers (not even the last four digits) or transaction numbers of you or anybody else, and no real merchants, amounts or times.

## Submit code

[Development](docs/development.md) explains how to run and test it.

- Code, comments and commit messages are in English, the text on the pages is in simple Chinese.
- A change needs tests, and tests use invented data only.
- Do not add dependencies without need. The license of a new dependency must be compatible with MIT. CI checks this.
- What you submit is published under the MIT license.
