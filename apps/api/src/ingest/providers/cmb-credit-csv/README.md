# CMB credit card, CSV

- **From:** the bill of one month of the personal credit cards, as CSV.
- **Layout:** the title 「招商银行信用卡对账单（个人消费卡账户 2026年01月）」, the column names, the rows.
- **Proves:** nothing. It prints no balance, no totals and no number of rows, so the page shows a mark.
- **Days:** month and day only. The year comes from the month in the title. A later month is in the year before. A day of booking has to be in the month of the bill or the one before.
- **Not printed:** the closing day. The first and the last day of booking count as incomplete.
- **Signs:** the file prints what is owed. Money back is below zero.
- **Abroad:** 「交易地金额」 names the country, such as 10.00(US), and no currency. Nothing is guessed: if it is another amount than the one in yuan, it goes into the note.
- **Accounts:** the bank has one bill for all cards of a person, so the rows of every card are in the one account, as with the mail.
- **The mail of this account** (`cmb-credit-mail`) is older than this folder. Its rows have other ids, so days in both files follow the coverage rule. A row that prints no card in one of them, such as a repayment, is compared with the rows of every card. The daily mail is confirmed by either of them.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
