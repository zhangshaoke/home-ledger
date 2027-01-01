# ICBC debit card, CSV, first format

- **From:** the online bank of ICBC, 「明细查询」, download as CSV. The older layout. GB18030 or UTF-8.
- **Layout:** as [`icbc-debit-csv-2`](../icbc-debit-csv-2), without 「交易详情」 and 「对方账户」.
- **Proves:** the balance of every row, and the totals in and out. The totals also notice a missing first or last row.
- **Not printed:** the period, the day of the export, the name of the owner. So the first and the last day count as incomplete.
- **Identity:** the same as in the second format: day, amount, currency, balance and 「摘要」. A payment in both files is booked once.
- **Dashes:** a payment in yuan has 「-」 in the three columns of the original amount.
- **The shop:** with 财付通 or 支付宝 as 「对方户名」, the shop is in 「交易场所」.
- **Card number:** a file without it is accepted, and the ledger asks which card it is. An unreadable one is refused.
- **Refused:** accounts in another currency.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
