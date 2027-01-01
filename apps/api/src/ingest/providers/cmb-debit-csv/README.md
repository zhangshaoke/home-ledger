# CMB debit card, CSV

- **From:** the online bank, 「交易查询」, download as CSV. The owner chooses the columns there.
- **Layout:** the column names, then the rows. No title and no footer.
- **Proves:** the balance of every row. The amount of the oldest row, and a missing row at either end, leave no gap.
- **Not printed:** the card number, so the page asks 「这是哪张卡的账单？」. The period, so the first and the last day count as incomplete. The name of the owner: a transfer to an own account looks like one to a person.
- **Columns:** 「记账日期」, 「货币」, 「交易金额」, 「联机余额」 and 「交易摘要」 are needed, and 「对手信息」 and 「客户摘要」 may be missing. Without 「对手信息」 more rows have no meaning that the ledger knows.
- **Identity:** day, amount, currency, balance and 「交易摘要」. The two columns that can be missing are left out.
- **The PDF of this account** (`cmb-debit-pdf`) is older than this folder. Its rows have other ids, so days in both files follow the coverage rule. Its balances prove which rows are the same.
- **Refused:** accounts in another currency, and rows that are not sorted by day.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
