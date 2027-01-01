# TD debit card, CSV

- **From:** the online bank of TD Canada Trust, the transactions of an account, download.
- **Layout:** only rows, with the newest first: day, text, money out, money in, balance. **No title and no column names**, so the format is known by what stands in the first line: a day as 01/31/2026, a text, exactly one of two amounts, and a balance.
- **Currency:** not printed. Every row is read as Canadian dollars, so do not import the file of an account in US dollars.
- **Proves:** the balance of every row. A missing row at either end and the amount of the oldest row cannot be noticed.
- **Not printed:** the account number, so the ledger asks which one it is. The period: the first and the last day count as incomplete.
- **Days:** month, day, year.
- **Identity:** day, amount, currency, balance and the text.
- **Refused:** a credit card with the same five columns, whose balance is what is owed. The balances then do not continue. A file with one single row cannot show that.

**Real statement:** none read yet. The order of the columns comes from double-entry-generator.
