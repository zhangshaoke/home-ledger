# ICBC debit card, CSV, second format

- **From:** the online bank of ICBC, 「明细查询」, download as CSV. GB18030 or UTF-8.
- **Layout:** lines with the card number and the kind of account, the column names, the rows with the newest first, 「人民币合计」.
- **Proves:** the balance of every row, and the totals in and out. The totals also notice a missing first or last row.
- **Not printed:** the period, the day of the export, the name of the owner. So the first and the last day count as incomplete.
- **Identity:** day, amount, currency, balance and 「摘要」. The first format has neither 「交易详情」 nor 「对方账户」, so they are left out.
- **Dashes:** a payment in yuan has 「-」 in the three columns of the original amount.
- **The shop:** with 财付通 or 支付宝 as 「对方户名」, the shop is in 「交易场所」.
- **Card number:** a file without it is accepted, and the ledger asks which card it is. An unreadable one is refused.
- **Refused:** accounts in another currency. The first format, and credit cards, have other columns and need folders of their own.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
