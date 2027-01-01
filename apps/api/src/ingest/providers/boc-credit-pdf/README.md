# BOC credit card, PDF

- **From:** the mail with the bill of every month, or a bill ordered again in the app, which is a PDF with a password.
- **Layout:** two kinds. The bill of every month has a heading with 「卡号」 for each card, an overview with a line for each account (「人民币/RMB」, 「外币/USD」), and days with a year. A bill ordered again (「补制」) has the sums below the title of each table, and days like 「02/27」. Both have one table for each currency. Cells stand around the middle of their name, and the two lines of a long shop around the line of the row.
- **Proves:** the sums paid and received of each currency. The overview also has to fit to itself: before, less what was paid, plus what was received, is after.
- **Not printed:** the period. The first and the last day of booking count as incomplete.
- **Currency:** from the title of the table, 「(USD)外币交易明细」 or 「美元账户交易明细」. Each is an account of its own. 「外币」 alone is refused. bill-parser knows only yuan and US dollars, so bills in others are read by the same rule without an example.
- **Years:** a day without one is in the year of the bill, or in the year before if its month comes after the month of the bill.
- **Identity:** day, amount, currency, day of booking and the shop.
- **Repayments:** one from another bank prints only the name of the payer. It becomes 「还款」 without the name. The rule is: money in, two to four Chinese characters, and no word like 「退」 or 「返」.
- **No card:** interest on money in the account prints none. It belongs to the card of the bill. With several cards, the ledger asks.
- **Not booked:** 「减免年费」 without an amount.

**Real statement:** none read yet. The layout comes from bill-parser, the words from double-entry-generator.
