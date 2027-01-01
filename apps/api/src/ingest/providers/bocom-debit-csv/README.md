# BOCOM debit card, CSV of bill-parser

- **From:** the PDF of `bocom-debit-pdf`, converted by bill-parser. It is the file that double-entry-generator reads. BOCOM itself gives no such file.
- **Layout:** the column names and the rows, oldest first. An empty 「摘要」 at the end of a row is left out.
- **Proves:** the balance of every row, and the numbers from 1 without a gap. So a missing first row is noticed, a missing last one is not.
- **Not printed:** the card, the currency, the period, the sums and the name of the owner. The ledger asks which card it is. The amounts are taken as yuan, because the file cannot say anything else: **an account in another currency must be imported as the PDF**.
- **Identity:** the same as in the PDF, so the same month in both formats is booked once.
- **Own transfers:** look like a payment to a person, because the name of the owner is missing. Behind a repayment of a credit card, a name is left out.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
