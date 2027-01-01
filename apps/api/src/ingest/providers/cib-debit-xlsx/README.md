# CIB debit card, XLSX and XLS

- **From:** the online bank of CIB, 「交易明细」, download. A new workbook, or the same table as an old one (BIFF8).
- **Layout:** the title 「兴业银行交易明细」, lines with the owner, the account number, 「卡内账户」, the period and the day of the download, the column names, the rows with the oldest first, 「说明」.
- **Proves:** the balance of every row. A missing row at either end and the amount of the oldest row cannot be noticed.
- **Period:** printed, with the day of the download. So the first and the last day are complete.
- **Day:** 「记账日」, because the balances count by it. An earlier day in 「交易时间」 stays in the note.
- **Signs:** a payment that is taken back (冲账) is printed below zero in the column of the payment. The name on the other side is left out.
- **The owner:** 「账户户名」 becomes 本人. A transfer to the same name is one between two accounts of the owner.
- **Identity:** day, amount, currency, balance and 「摘要」.
- **Left out:** rows with zero as amount. They are counted.
- **Card number:** a file without it is accepted, and the ledger asks which card it is. An unreadable one is refused.
- **Currency:** the third word of 「卡内账户」, such as 「002 活期储蓄存款 港币 现汇」. Each currency under the card has a file and an account of its own: yuan, Hong Kong dollars, US dollars.
- **Exchange:** 购汇 and 结汇 are a transfer between two own accounts, never income or spending. Each side stays open, because the amounts are not equal.
- **Refused:** accounts in any other currency, and time deposits.

**Real statement:** none read yet. Column names and words come from double-entry-generator, some ordinary words for 「摘要」 such as 贷款还款 are our own.
