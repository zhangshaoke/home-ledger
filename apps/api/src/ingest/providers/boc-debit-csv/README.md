# BOC debit card, CSV of bill-parser

- **From:** the PDF of `boc-debit-pdf`, converted by bill-parser. It is the file that double-entry-generator reads. BOC itself gives no such file.
- **Layout:** the title, the column names and the rows, the newest first. 「借记卡号」 behind every row has the last four digits of the card.
- **Proves:** the balance of every row. bill-parser leaves the sums and the number of rows out.
- **Not printed:** the period and the name of the owner. So the first and the last day count as incomplete, and a transfer between two own accounts looks like one to a person.
- **Identity:** the same as in the PDF, so the same month in both formats is booked once.
- **Currency and exchange:** as in the PDF. Here the balances prove a file with several currencies too, each for itself. double-entry-generator takes everything but yuan as US dollars.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
