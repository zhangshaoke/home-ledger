# BOC credit card, CSV of bill-parser

- **From:** the PDF of `boc-credit-pdf`, converted by bill-parser. It is the file that double-entry-generator reads. BOC itself gives no such file.
- **Layout:** the title with the month of the bill, the column names and the rows, yuan first.
- **Proves:** nothing. bill-parser leaves out all sums, so the page shows a mark.
- **Currency: bill-parser writes USD for everything that is not yuan**, whatever the bill says. This file cannot show that, so a file with one such row is refused as a whole, and the message asks for the PDF, which prints the real one. That also refuses real US dollars.
- **Years:** from a bill without years, bill-parser gives one to the day of the payment only, and in January the wrong one for December. Both days are made from the month of the bill, as in the PDF.
- **Identity, repayments, no card:** as in the PDF, so the same bill in both formats is booked once.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
