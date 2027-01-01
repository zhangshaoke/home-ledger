# Features

[简体中文](features.zh-CN.md)

What each page is for, and how to use it. If you use it for the first time, start with the [README](../README.md#first-use). For who can see and change what, see the [table of permissions](../README.md#who-can-see-and-change-what).

**Contents:** [Import](#import) · [To do](#to-do) · [Overview](#overview) · [Transactions](#transactions) · [Categories](#categories) · [Accounts](#accounts) · [Accounts of two people](#accounts-of-two-people) · [Investments](#investments) · [Utilities](#utilities) · [What could be better](#what-could-be-better) · [Ask the ledger](#ask-the-ledger) · [Connect AI tools](#connect-ai-tools) · [Family login](#family-login) · [Settings](#settings)

## Import

「导入」 (Import) puts statements into the ledger. Choose a file and click 「开始导入」 (Start import). The result is shown under 「导入记录」 (Import records). For how to export from each app, see [Statements](statements.md). The ledger can also [collect statements from your mailbox](mailbox.md) by itself.

![Import: upload a statement, and the import records](images/import-1440.png)

If an archive or PDF has a password, enter it in the import record after the upload. If it was wrong, you can try again.

You can import the same statement again, and dates may overlap. If the statements of WeChat, Alipay and the bank contain the same transaction, it is merged into one.

Bank statements also differ in this:

| Statement | After the import |
|---|---|
| China Merchants Bank debit card | The balance is recorded in the account automatically. If you entered a balance by hand for the same day, yours applies |
| China Guangfa Bank debit card | The same |
| Every other debit card | The same, except for the first and the last day of the file, which may be incomplete |
| China Merchants Bank credit card, monthly statement | Its amounts and dates apply |
| China Merchants Bank 「每日信用管家」 (daily credit card mail) | The transactions of the day before count in statistics and balances at once, without waiting for the monthly statement |

**Daily mails and the monthly statement are merged automatically.** Categories, notes, merges and hiding that you changed are kept. Transactions that are still missing in the monthly statement after the billing period has ended go to 「待处理」 (To do), where you confirm whether they were charged. Days whose mail was missed are filled in from the monthly statement.

### Two files of one account

One card can come in two kinds of files, such as a mail and a CSV. Days that are in the books are not booked again. The later file is kept unbooked, and its import record says how many rows that were.

To use the later file, press 「改用这份账单」 (Use this statement instead). The ledger first tells you what will change, and changes it only after you confirm:

- Transactions that both files have take the words of the new one. Categories, notes, merges and hiding are kept
- Transactions that only the new file has are booked
- Where you answered 「是另一笔」 (Another payment), but the new file shows that it was the same one, for example because it prints the card, the answer no longer holds and the payment counts once. Every one of them is listed
- Transactions that the new file does not have are removed from the books. Their category, note or merge is lost, so every one of them is listed

Only the days that the file has completely are replaced. The first and the last day of a CSV may be incomplete and stay as they are. You can go back in the import record of the first file, but what was lost does not return. A file with a password for opening cannot replace another one.

## To do

In 「待处理」 (To do) the ledger asks you what it cannot decide by itself. It is at the bottom of the 「导入」 (Import) page, and the top right of 「总览」 (Overview) also shows how many items are open.

Common ones are:

- A statement waits for a password, or it is not known whose it is or which card it is of
- Two transactions may be the same one. If you answered 「是另一笔」 (Another payment) for an order of 京东 or 美团 and a later file says that it is the same payment, your answer still counts, and the ledger asks once more and names the file
- Two transactions in two currencies may be one exchange between your own accounts. If you said yes, and WeChat, Alipay, 京东 or 美团 has a payment of the same amount from that card, your answer still counts, and the ledger asks whether the two are the same money
- You chose the account of a payment or the other side of a transfer, and a later file has the same amount on another account. Your answer still counts, and the ledger asks whether the two are the same money. The same goes for 「不在账本里的账户」 (Account not in the ledger)
- It is not known which account paid
- The category of a merchant cannot be judged at all
- A balance does not fit the transactions
- A payment may belong to a loan, or the remaining principal you typed does not fit the payments. If you said that a payment repays the loan, and a later file of 京东 shows the same amount as a repayment of 白条, your answer still counts, and the ledger asks which of the two it is
- The two sides of a transaction are not equal, called 「未平」. The figures it touches are marked as preliminary
- The balance of electricity, gas or phone is about to run out

Transfers, red packets and QR code payments to people are put together as one item. Choose the category once. If single ones are different, change them in 「流水」 (Transactions).

## Overview

「总览」 (Overview) shows the money of your household at a glance, by month, quarter or year, compared with the period before.

![Overview: net worth, income, spending and what is left](images/overview-1440.png)

- 「**净资产**」 (Net worth): everything you have minus what you owe, with a chart. 「净资产变动明细」 (Changes in net worth) explains why it changed, for example by income, spending, investment gain, payments booked in another period, or spending from an unknown account.
- 「**收入**」, 「**支出**」, 「**结余**」, 「**投资收益**」 (Income, spending, what is left, investment gain): how much in this period, and whether more or less than in the one before.
- 「**储蓄率**」 (Savings rate): how much of your income you kept. You can set a goal in 「设置」 (Settings).
- 「**支出节奏**」 (Pace of spending): whether the money of this period goes fast or slowly.
- 「**即将到期**」 (Due soon): payments and reminders of the next 14 days. Record fixed payments such as subscriptions and memberships in 「周期扣款」 (Recurring payments).

Transfers and credit card repayments are neither income nor spending. Refunds are taken off spending.

An instalment of a [loan](#loans) is spending as a whole. The page shows next to it how much of it was principal.

## Transactions

「流水」 (Transactions) has the record of every payment. Filter by month, account, category and person, or search for the other party or the description.

![Transactions: date, account, category and amount of each one](images/transactions-1440.png)

- 「**编辑**」 (Edit): see from where to where the money went, change the category or write a note. On a phone, opening a transaction shows it too.
- 「**合并**」 (Merge): merge two transactions by hand if they are really the same one. You can undo this later.
- 「**隐藏**」 (Hide): no longer show this transaction.

**What hiding does:** the transaction no longer appears on any page, in search, in 「待处理」 (To do), in 「问账本」 (Ask the ledger) or in AI tools, but balances and statistics stay the same. The number of transactions on the page counts only those you can see. If you tick 「以后同一商户也自动隐藏」 (Also hide this merchant automatically from now on), transactions of the same merchant that are imported later are not shown either.

To get it back, switch on 「显示已隐藏」 (Show hidden) in the filters and click 「恢复显示」 (Show again). This switch goes off when you reload the page. The family login does not see hidden transactions and does not have this switch.

## Categories

Click 「分类」 (Categories) on the 「流水」 (Transactions) page to see how much each category cost, and to manage 「自动分类规则」 (Rules for categories).

The ledger decides on a category in this order, and the first that fits applies:

1. The category you chose yourself
2. Your rules
3. The category in the statement
4. Other names of the same merchant
5. Keywords in the name
6. AI (must be switched on in 「设置」 (Settings))

**It remembers a correction.** If the ledger had guessed the category, your correction also changes the other transactions of the same merchant. When you edit, you can also tick 「将选定分类保存为此商户的规则」 (Save this category as the rule for this merchant).

**Guesses are marked.** If the AI is not sure, it is asked once more and chooses the most likely category, marked 「AI 猜的」 (Guessed by AI). Guesses made on your device are marked 「猜的」 (Guessed). Choose 「猜的」 (Guessed) in the category filter to check them together.

**Names recognised as people are not sent to AI.** Payments to people, group collections, QR code payments and names that look like those of people are handled only on your device. If there is nothing else to go by, a category for group collections, payment codes and merchants that look like people is guessed on your device. Names are recognised by rules, which can miss some.

## Accounts

「账户」 (Accounts) has all accounts and balances: bank cards, payment platforms, credit cards and investments. Click an account to see how it developed and its transactions of this month.

![Accounts: balances, accounts to check, and the chart of one account](images/accounts-1440.png)

- **Enter balances**: accounts without a balance are at the top of the page. Enter the number that the app shows now, and for a credit card the amount owed.
- 「**更新余额**」 (Update balance): click this later in the details of an account.
- 「**新增账户**」 (Add account): you can also add accounts whose statements cannot be read, and enter the balance by hand.

Some accounts are recorded differently than in the app:

| Account | How it is recorded |
|---|---|
| Money in Alipay | All under 「余额宝」 (Yu'e Bao), also when the statement says 「账户余额」 (Account balance) |
| Alipay funds | Separately, under 「支付宝基金」 (Alipay funds) |
| 花呗 (Huabei) and the 信用购 (Credit Purchase) of the banks | They are on the same statement and are recorded in the same account |
| China Merchants Bank credit cards | There is only one statement per person, so all cards of a person are in one account. Enter the total owed on all cards. Each transaction shows the last digits of its card |

Money that has left one account and not arrived yet is 「在途」 (in transit) and also counts in net worth.

## Loans

A mortgage or another loan can be recorded as a debt, so that net worth also contains what you still owe. Without it nothing changes.

Click 「记贷款」 (Record a loan) on the 「账户」 (Accounts) page. You need only the 「剩余本金」 (remaining principal) from the app of your bank and its date. The yearly rate may stay empty. The ledger proposes which payments in your books belong to the loan. Before you switch it on, it shows every figure that changes, before and after.

For each of these payments you choose 「每月一样」 (The same every month) or 「每月递减」 (Less every month, when you repay the same principal each month). The ledger proposes it from your books. It then recognises the ordinary months by itself. After a new rate, 「待处理」 (To do) asks about the first payment. An early repayment, or another payment to the same bank, is asked about too.

- **The number you type is right.** It means the end of that day. Until you type the next one, the ledger estimates with the rate how the debt falls, and says 「估算」 (estimated). Without a rate it stays as you typed it, and only payments of principal alone lower it. Type it again now and then.
- **A wrong number or date**: click 「修改」 (Change) next to it on the page of the loan. You see every changed figure first. You can also delete it there, but not the only one.
- 「**已还本金**」 and 「**利息**」 (Principal repaid, interest) count from the first day you typed.
- 「**等账单**」 (Waiting for statements): the typed number and the payments do not fit yet, because statements are missing. If they still do not fit when all statements are there, 「待处理」 (To do) asks.
- **Early repayment**: give it the category 「还贷款本金」 (Loan principal). It lowers the debt and is not spending.
- 「**补记账本以外的还款**」 (Add a payment from outside the ledger): for example what a housing fund pays directly. It lowers the debt and is not spending.
- **The value of the home** is not in net worth. To include it, add an account by hand, call it 「房子」 (Home) and enter its value.

Months before the first day you typed do not contain the loan, and the page says so. Net worth is not compared across that day.

「不再记这笔贷款」 (Stop recording this loan) shows the changed figures first as well. Your transactions stay as they are.

## Accounts of two people

Two people can share one ledger. Every account belongs to one of them. By default they are called 「我」 (Me) and 「家人」 (Family). You can change this in 「设置 → 两个人的名字」 (Settings → Names of the two people).

Once both people have accounts, the name is shown next to each account. The 「账户」 (Accounts) page can switch between everybody and one person, and 「流水」 (Transactions) can be filtered by person. 「总览」 (Overview) is always the total of the household, and money in transit counts only for everybody together.

**How the ledger knows whose it is:**

- Alipay is recognised by the account in the statement.
- A WeChat statement has only a nickname. A new nickname is asked about once and then remembered.
- If a statement does not say whose it is and there are already two people, 「待处理」 (To do) asks. Until you answer, that statement does not count in the ledger.

The person whose statement is imported first keeps the existing accounts. New accounts are opened for the Yu'e Bao, Huabei, 零钱通 (Lingqiantong) and funds of the second person. Bank cards that only the second person has paid with also go to the second person. If one is assigned wrongly, change it in 「编辑账户」 (Edit account). Later imports and updates do not change it back.

**Money between the two is not counted wrongly:**

- Transfers to each other: when the statements of both sides are there, they are merged into one transfer, which is neither income nor spending.
- 亲情卡 (family card) and payments by somebody else for you: they count once, for the person who paid. While the statement of that person is not imported yet, the transaction stays in 「待处理」 (To do) and does not count in the totals.

These two names have nothing to do with the [family login](#family-login), and are not sent to DeepSeek.

## Investments

「投资」 (Investments) has the holdings, market value and gains of funds and stocks. Prices update by themselves.

![Investments: market value, gains and how the money is spread](images/investments-1440.png)

- **Alipay funds**: holdings are created automatically after you import an Alipay statement. Shares worked out from the statements are marked 「份额为估算」 (Shares are estimated). Click 「更新份额」 (Update shares) and enter the number that Alipay shows to correct them.
- **Other funds and stocks**: first create an investment account in 「账户」 (Accounts), then click 「新增持仓」 (Add holding). Record later purchases, sales and dividends with 「录入交易」 (Enter trade).
- **Gains**: they are split into the gain of this month, the gain of what you hold and the realised gain. If a price or cost is missing, it says 「未知」 (Unknown) and does not count it as zero.

## Utilities

「生活缴费」 (Utilities) estimates how much electricity, water, gas, phone and petrol cost per month, and how much in total. **Estimates do not change spending, categories, balances or net worth.** If one item has no figure yet, no total is shown.

![Utilities: about how much per month, and the price tier of electricity](images/utilities-1440.png)

### How it is worked out

Payments are recognised by payee and description and put into the matching category. Categories that you chose yourself stay as they are, and payments that you put into another category are not used for the estimates.

A top-up counts until the next one, and several within three days count as one. For the time after the last top-up, the usage of the same period last year is used, or the most recent usage if there is none. The range shown is then wider.

### Make electricity and gas more accurate

- 「**录入账单**」 (Enter bills): copy the usage and amount of each month from the app of your supplier, for several months at once if you like. Months with a bill show 「账单」 (Bill), only the others are 「推算」 (Estimate). These bills do not become transactions.
- 「**录入余额或读数**」 (Enter a balance or meter reading): the estimate then passes through this number and shows how far off it was before.
- **Unit prices**: they are at the end of the page. Open them to view or change them.

Estimating the usage, the price tier you are in and how many kWh are left until the next one needs the price of electricity. Without a price, only the amount is estimated.

At present, only choosing Zhejiang fills in the official tiered peak and off-peak price for households with their own meter. For other provinces, enter the prices from your electricity bill or those published by your local supplier. You can also switch to one price without peak and off-peak. The share of off-peak electricity is worked out from the bills, and guessed as half without bills. If the bill of a month differs from the unit prices by 3% or more, it says 「电价可能变了」 (The electricity price may have changed). No official source was found for the unit price of gas, so it is empty.

### Petrol and petrol prices

Payments at petrol stations and for petrol cards all count as petrol, including other things bought at the station. Parking, car washes, tolls and charging do not count. The page shows how often you filled up in the last 12 months and the usual amount.

If you chose a province, today's local petrol price is shown beside it. It is read every morning at 9 from a public list of Eastmoney. The request contains neither the province nor anything from the ledger. If reading fails, the last price is kept, and after more than 3 days without an update this is noted. Petrol prices are not used in the estimates.

### Reminder to top up

If you top up electricity, gas or phone in advance and the balance may run out within 10 days, 「待处理」 (To do) and 「即将到期」 (Due soon) remind you, with the estimated date and the usual amount. This is not a debt.

The reminder disappears when the top-up transaction is imported. After 「知道了」 (Got it), it reminds you again only when the balance is about to run out after the next top-up. Payments that you already recorded as recurring give no reminder.

With Docker, the environment variable `LEDGER_PETROL_PROVINCE` can set the province for petrol prices, and `none` reads no prices.

## What could be better

「可以优化的地方」 (What could be better) lists what the ledger found by itself, for example a lot of idle money on bank cards, a kind of spending that is higher than usual or a recurring payment that became more expensive. Each item shows the figures behind it and a next step.

![What could be better: two points with the figures behind them](images/findings.webp)

「总览」 (Overview) shows the first three. Open it to see all, together with where the money is and which data is still missing. All figures are calculated by the ledger. If data is missing, it says what is missing and does not guess.

「不适合我」 (Not for me) hides an item until its figures change clearly.

**AI suggestions are off by default.** Before you switch them on, the page shows the complete content that will be sent to DeepSeek: only numbers that identify each item, fixed descriptions, types and ratios, without amounts, accounts, funds, merchants and dates. When they are on, an analysis runs automatically after an import, after entering a balance or in a new month if the results changed clearly, once a day at most. You can also click 「重新分析」 (Analyse again).

Everything is for reference only and is not investment advice.

## Ask the ledger

Click 「问账本」 (Ask the ledger) at the top right and ask directly in Chinese, for example 「我的钱现在都放在哪」 (Where is all my money now). It needs a DeepSeek key, which you enter in 「设置」 (Settings). Before the first use it explains what is sent, and starts only after you agree. You can switch it off in the settings at any time.

![Ask the ledger: a question and its answer](images/ask.webp)

- **It can look, but not change.** It cannot change the ledger and does not visit other addresses.
- **You can see what the answer is based on.** Below the answer it lists what was looked up, and you can open the page for it.
- **It checks figures.** If a figure without a source is found, the AI is first asked to check again and rewrite the answer once. Figures that still have no source are listed separately for you to check.

**What is sent to DeepSeek:** your question, this conversation and the results that were looked up, including amounts, merchants, and names of accounts and funds. Names of people are masked, and card numbers have at most four digits. What you write in the question yourself is sent as it is.

The conversation is kept only in the current browser tab. Only one question is answered at a time.

The default model is `deepseek-v4-pro`, and the environment variable `DEEPSEEK_CHAT_MODEL` can change it. Categories and 「可以优化的地方」 (What could be better) use `DEEPSEEK_MODEL`.

## Connect AI tools

Let tools like Claude Code and Codex read the ledger, look things up for you and help you reconcile. You give each tool a token and decide whether it is 「只看」 (View only) or 「可以修改」 (Can change).

Everything it changed is listed under 「AI 改过的内容」 (Changed by AI) in 「设置」 (Settings). You can undo one change, or all changes of the same round. What you or a statement changed again afterwards stays as it is, and the page says why.

For how to connect, and what it can and cannot do, see [Connect AI tools](mcp.md).

## Family login

Give your family a password of their own, with which they can look but not change anything. Set it in 「设置 → 家人登录」 (Settings → Family login), with at least 8 characters and different from your own. Your family enters it on the same login page.

Your family sees the overview, transactions and notes, categories, accounts, investments and utilities. They do not see 「导入」 (Import), 「待处理」 (To do), 「设置」 (Settings), 「可以优化的地方」 (What could be better) or hidden transactions, and not the cost and total gain of holdings. But the trades show the amount of each purchase. For the full comparison, see the [table of permissions](../README.md#who-can-see-and-change-what).

When you change or remove this password, family members logged in with the old one are logged out at once.

The desktop app can only be opened on its own computer. If your family should look at it on their own phone or computer, install it with [Docker](docker.md).

## Settings

| Item | What it is for |
|---|---|
| 「自动收账单」 (Automatic collection) | Import statements from your mailbox automatically, see [Automatic collection](mailbox.md) |
| 「DeepSeek AI」 | Enter the key, and switch automatic categories and 「问账本」 (Ask the ledger) on or off |
| 「储蓄率目标」 (Savings rate goal) | The goal that 「总览」 (Overview) compares with |
| 「两个人的名字」 (Names of the two people) | The names shown next to the accounts |
| 「所在省份」 (Province) | Show the local petrol price. Choosing Zhejiang also fills in the electricity price |
| 「修改登录密码」 (Change the login password) | Asks for the old password first. Afterwards you must log in again on your other devices, and your family is not affected |
| 「家人登录」 (Family login) | Set, change or remove the password of your family |
| 「连接 AI 工具（MCP）」 (Connect AI tools) | Create and revoke tokens, view and undo changes by AI |
| 「记账核对」 (Check of the books) | The figures on the pages come from double entry. Every day the ledger calculates them again in the old way. Here you see whether both agree, and you can go back to the old way |
| 「导出账本」 (Export) | Saves all entries as one text file that accounting programs such as Beancount and Fava can open. Names, amounts and descriptions are in it as plain text, so keep it safe. Hidden transactions keep their amount and lose their name. It is no backup and cannot be read back |

「退出」 (Log out) at the top right of the page ends the current login.

Backups are not on the pages. One is made automatically every day. For how to make one now and how to restore, see [Desktop app](desktop.md#backup-and-restore) and [Docker](docker.md#backup).

If the password is set with the environment variable `LEDGER_PASSWORD_HASH`, 「修改登录密码」 (Change the login password) is not on the page.
