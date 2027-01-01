# HSBC Hong Kong credit card, CSV

- **From:** the online bank of HSBC Hong Kong, the transactions of a credit card, download.
- **Layout:** the column names, then the rows with the newest first. No title, no footer. The name of the bank is not printed, so only the columns tell the format.
- **Currency:** printed in every row. A card with Hong Kong dollars and yuan becomes two accounts.
- **Proves:** nothing. It prints no balance, no totals and no number of rows, so the page shows a mark.
- **Not printed:** the card number, so the ledger asks which card it is. The period: the first and the last day of booking count as incomplete.
- **Signs:** a payment is below zero. 「Credit / Debit」 has to say the same, or the file is refused.
- **Status:** only POSTED is booked. PENDING is left out and counted, because the payment comes again when it is booked. That word is our own guess. Any other one refuses the file.
- **Identity:** day, amount, currency, day of booking, the text in front of the shop and the shop. Equal rows of one day are counted.
- **Refused:** a booked currency other than Hong Kong dollars, yuan and US dollars.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
