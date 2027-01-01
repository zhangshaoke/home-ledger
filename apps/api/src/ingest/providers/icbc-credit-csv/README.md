# ICBC credit card, CSV

- **From:** the online bank of ICBC, 「明细查询」, download as CSV. GB18030 or UTF-8.
- **Layout:** lines with the card number and an empty 「子账户类别」, the column names, the rows with the newest first, 「合计金额」.
- **Proves:** the balance of every row, and the totals in and out. What is owed is a balance below zero.
- **Not printed:** the period, the day of the export, the name of the owner. So the first and the last day of booking count as incomplete.
- **Amounts:** 「记账金额」 is what the bank books. 「交易金额」 is the price in the currency of the shop, kept as the original amount.
- **Identity:** day, amount, currency, day of booking, balance and 「摘要」.
- **Hidden words:** the bank can print stars as 「摘要」. They stay as printed.
- **Card number:** a file without it is accepted, and the ledger asks which card it is. An unreadable one is refused.
- **Refused:** a file with a row booked in another currency than yuan, because 「合计金额」 names no currency. Debit accounts have folders of their own.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
