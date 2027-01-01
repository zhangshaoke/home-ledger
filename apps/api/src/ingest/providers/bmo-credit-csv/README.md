# BMO credit card, CSV

- **From:** the online bank of the Bank of Montreal, the transactions of a credit card, download.
- **Layout:** the line 「Following data is valid as of …」, an empty line, the column names, the rows.
- **Currency:** not printed. Every row is read as Canadian dollars, so do not import the file of a card in US dollars.
- **Proves:** nothing. It prints no balance, no totals and no number of rows, so the page shows a mark.
- **Signs:** the file prints what is owed. Money back is below zero.
- **Period:** not printed. The first and the last day of booking count as incomplete.
- **Repayment:** a description such as PAYMENT RECEIVED - THANK YOU. These words are our own. Any other money that comes back is a refund.
- **Identity:** day, amount, currency, day of booking and the description. Equal rows of one day are counted. 「Item #」 is only the place in the file.
- **Left out:** rows with zero as amount. They are counted.

**Real statement:** none read yet. Column names come from double-entry-generator.
