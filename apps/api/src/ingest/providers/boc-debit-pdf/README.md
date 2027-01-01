# BOC debit card, PDF

- **From:** the app of BOC, 「交易流水明细清单」, sent as a PDF, perhaps with a password.
- **Layout:** landscape. Every page repeats the title, 「交易区间」「客户姓名」「打印时间」「页数」「借记卡号」「借方发生数」「贷方发生数」「行数」 and the names of the columns. Cells stand around the middle of their name, and a long one goes on below. An empty cell has dashes, which can also stand before a text. The newest row comes first.
- **Proves:** the balance of every row, the sums in and out, and the number of rows. Sums and number are those of the page, and every page is checked against its own. That is how the test pages of bill-parser look. If a real statement prints those of the whole file, it is refused.
- **Period:** printed, and the day of the print too, so the last day is complete if it was printed later.
- **Identity:** day, amount, currency, time and balance. The texts are left out, because bill-parser cuts the third line of a cell.
- **Currency:** the one in 「币别」. Each is an account of its own. A file with rows in several is refused, because the sums of a page are in no currency then: export one for each (「按币种筛选」). No real file with several has been seen.
- **Exchange:** 「购汇」「结汇」「售汇」 are transfers between own accounts. No example shows the words of BOC, so these are a guess.
- **Refused:** a list with only income or only payments, a missing page, pages of different cards, any text without a place in the table.

**Real statement:** none read yet. The layout comes from bill-parser, the words from double-entry-generator.
