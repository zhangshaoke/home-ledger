# CGB credit card, CSV

- **From:** not the bank itself. The bank gives a PDF, and the tool bill-file-converter makes this CSV from it.
- **Layout:** the column names, then the rows. No title, no footer. The name of the bank is not printed, so only the columns tell the format.
- **Proves:** nothing. It prints no balance, no totals and no number of rows, so the page shows a mark.
- **Not printed:** the card number, so the ledger asks which card it is. The period: the first and the last day of booking count as incomplete.
- **Signs:** the file prints what is owed. Money back is below zero.
- **Kind of payment:** in brackets at the beginning of 「交易摘要」, such as （消费）. A row without it is refused.
- **Amounts:** 「入账金额」 is what the bank books. 「交易金额」 is the price in the currency of the shop, kept as the original amount.
- **Names:** a repayment ends with the name of a person. It is left out.
- **Identity:** day, amount, currency, day of booking, kind of payment and the text behind it. Equal rows of one day are counted.
- **Left out:** rows with zero as amount. They are counted.
- **Refused:** a booked currency other than yuan and US dollars.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
