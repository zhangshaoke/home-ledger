# HSBC Hong Kong debit card, CSV

- **From:** the online bank of HSBC Hong Kong, the transactions of an account, download.
- **Layout:** the column names, then the rows with the newest first. No title, no footer. The name of the bank is not printed, so only the columns tell the format. There is a tab behind every amount.
- **Currency:** printed in every row. One file can have rows in several currencies, and each currency is an account of its own, with balances of its own. An amount and a balance in two currencies refuse the file.
- **Proves:** the balance of every row, for each currency. A missing row at either end of a currency and the amount of its oldest row cannot be noticed.
- **Not printed:** the account number, so the ledger asks which one it is. The answer is for all currencies in the file. The period: the first and the last day count as incomplete.
- **Days:** day, month, year.
- **Identity:** day, amount, currency, balance and the description.
- **Exchange:** the file does not say that a transfer is an exchange or that the other side is the owner. Such a row is income or spending in its currency until the owner says otherwise. It is never in a sum in yuan, except for the yuan side.
- **Left out:** rows with zero as amount. They are counted.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
