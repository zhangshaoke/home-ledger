# ABC debit card, PDF

- **From:** the app of ABC, 「账户活期交易明细清单」, sent as a PDF.
- **Layout:** title, 「户名」「账户」「币种」「起止日期」, and one table that goes on over all pages. Cells begin below the beginning of their name. A long name has several lines around the line of its row. The names of the columns are drawn last, and the last lines are a note.
- **Proves:** the balance of every row. It prints no totals and no number of rows, so a missing first or last row is not noticed.
- **Period:** printed. The day of the export is not, so the last day counts as incomplete.
- **Identity:** day, amount, currency, time, balance and 「日志号」. The number alone is not enough: interest has only zeros.
- **Not booked:** 「利息税」 of 0.00, listed as no payment.
- **Own transfers:** the other side has the name of 「户名」.
- **Refused:** accounts in another currency, an amount without a sign, a row without 「日志号」, any text without a place in the table.

**Real statement:** none read yet. The layout comes from bill-parser, the words from double-entry-generator.
