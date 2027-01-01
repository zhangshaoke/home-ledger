# BOCOM credit card, mail

- **From:** the mail with the bill of every month, 「交通银行信用卡电子账单」, saved as EML.
- **Layout:** HTML. The card, 「账单周期」, a line with the sums of 「人民币账户」 and one of 「美元账户」, and two tables with the same columns: what was repaid and returned, and what was paid. In each, lines name the account and the card of the rows below.
- **Proves:** the sums of both accounts. Each line also has to fit to itself: owed before, less what came back, plus principal, fees and interest, is owed now.
- **Period:** printed. The day of the mail is not in the text, so the last day counts as incomplete.
- **Signs:** the amounts have none. The line above each table says which one it is. A word like 「消费」 in the wrong table refuses the file.
- **Identity:** day, amount, currency, day of booking, the kind of payment and the shop.
- **Repayments:** the text behind them names the payer and another card, and is left out.
- **Cards:** rows below 「附属卡 卡号末四位」 belong to that card, as the wallets name it.
- **Abroad:** 「交易币种/金额」 is the price in the currency of the shop, 「入账币种/金额」 is what the bank charges.
- **Unknown kinds:** 「分期扣款」 and 「自动购汇扣款」 are booked and wait for a category. The second one is the yuan side of a dollar repayment.

**Real statement:** none read yet. The layout comes from bill-parser, the words from double-entry-generator.
