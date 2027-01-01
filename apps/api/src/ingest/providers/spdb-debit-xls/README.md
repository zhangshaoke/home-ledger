# SPDB debit card, XLS

- **From:** the online bank of SPDB, 「交易明细」, download. An old workbook (BIFF8).
- **Layout:** one line with the account number, 「账户类型」 and 「日期范围」, the column names, the rows with the oldest first. A line that begins with 「合计」 ends the table.
- **Proves:** the balance of every row. A missing row at either end and the amount of the oldest row cannot be noticed.
- **Period:** printed. The day of the export is not, so the last day counts as incomplete.
- **Currency:** not printed. Every row is read as yuan, so do not import the file of an account in another currency.
- **Identity:** day, amount, currency, balance and 「交易类型」.
- **Left out:** rows with zero as amount. They are counted.
- **Card number:** a file without it is accepted, and the ledger asks which card it is. An unreadable one is refused.
- **Not checked:** amounts in a line with 「合计」. Its layout is not known.

**Real statement:** none read yet. Column names and words come from double-entry-generator, some ordinary words for 「交易类型」 such as 贷款还款 are our own.
