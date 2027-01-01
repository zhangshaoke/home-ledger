# ABC debit card, CSV of bill-parser

- **From:** the PDF of `abc-debit-pdf`, converted by bill-parser. It is the file that double-entry-generator reads. ABC itself gives no such file.
- **Layout:** the column names and the rows, oldest first. Empty cells at the end of a row are left out.
- **Proves:** the balance of every row.
- **Not printed:** the card, the currency, the period and the name of the owner. The ledger asks which card it is. The amounts are taken as yuan, because the file cannot say anything else: **an account in another currency must be imported as the PDF**.
- **Identity:** the same as in the PDF, so the same month in both formats is booked once.
- **Own transfers:** look like a payment to a person, because the name of the owner is missing.
- **Refused:** an amount without a sign, a row without 「日志号」.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
