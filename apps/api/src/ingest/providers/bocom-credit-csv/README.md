# BOCOM credit card, CSV of bill-parser

- **From:** the mail of `bocom-credit-mail`, converted by bill-parser. It is the file that double-entry-generator reads. BOCOM itself gives no such file.
- **Layout:** the column names and the rows of both tables, one after the other, without the line that says which is which.
- **Proves:** nothing. bill-parser leaves out all sums, so the page shows a mark.
- **Signs:** only the first word tells paid from received. An unknown word refuses the file, as double-entry-generator does.
- **Not printed:** the card and the period. The ledger asks which card it is. **A bill with a supplementary card (「附属卡」) should be imported as the mail**: here its rows cannot be told from those of the main card, so they would all get the card of the answer, and the mail would book them a second time.
- **Identity:** the same as in the mail, so the same bill of one card in both formats is booked once.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
