# BMO debit card, CSV

- **From:** the online bank of the Bank of Montreal, the transactions of an account, download.
- **Layout:** the line 「Following data is valid as of …」, empty lines, the column names, two empty lines, the rows with the oldest first.
- **Currency:** not printed. Every row is read as Canadian dollars, so do not import the file of an account in US dollars.
- **Card number:** that of the bank card. Two accounts under one card, such as chequing and savings, print the same number and become one account here.
- **Proves:** nothing. It prints no balance, no totals and no number of rows, so the page shows a mark.
- **Signs:** a payment is below zero. 「Transaction Type」 has to say the same, or the file is refused.
- **Period:** not printed. The first and the last day count as incomplete.
- **Identity:** day, amount, currency and the description. Equal rows of one day are counted.
- **Kind of payment:** the letters in front of the description, such as [CW], are not explained in the file, so nothing is concluded from them. Only the words TFR, TRANSFER and E-TFR count as a transfer, which can also be one to an own account.
- **Left out:** rows with zero as amount. They are counted.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
