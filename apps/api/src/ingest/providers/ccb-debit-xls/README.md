# CCB debit card, XLS and CSV

- **From:** the online bank of CCB, 「交易明细」, download. An old workbook (BIFF8), or the same table as CSV.
- **Layout:** 「China Construction Bank」, the branch, the currency, the account number, the column names, the rows with the oldest first, one line that begins with 「以上数据仅供参考」.
- **Proves:** the balance of every row. It prints no totals, so a missing row at either end and the amount of the oldest row cannot be noticed.
- **Not printed:** the period, the day of the export, the name of the owner. So the first and the last day count as incomplete.
- **Day:** 「记账日」, because the balances count by it. 「交易日期」 can be earlier. Then it stands in the note with its time. 「交易时间」 is kept as the time of the row if both days are the same. Some files leave its column out.
- **Identity:** day, amount, currency, balance and 「摘要」.
- **The shop:** 「交易地点」 is like 支付宝-支付宝外部商户-示例店. The shop is its last part, the wallet goes into the note. The bank hides a part of 「对方户名」.
- **Left out:** rows with zero in both amounts, such as a query of the balance. They are counted.
- **Account number:** a file without it is accepted, and the ledger asks which card it is. An unreadable one is refused.
- **Refused:** money in and out in one row, amounts below zero, files without 「账户余额」, accounts in another currency.

**Real statement:** none read yet. Column names and words come from double-entry-generator, some ordinary words for 「摘要」 such as 贷款还款 are our own.
