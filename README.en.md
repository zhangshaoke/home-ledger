# Home Ledger (家庭账本)

[中文](README.md)

Put in the statements of WeChat, Alipay and your bank, and it turns them into one ledger by itself: how much you spend each month, how much you save, and where your household's money is. One person can use it, or two people can share one ledger.

**Three ways to run it:** a Mac app, a Windows app, or Docker on a NAS, so that the whole family can look at it on their phones.

> It only reads some statements from **mainland China**. Use it only on your own computer or in your home network, and **do not put it on the public internet**. **The app itself is in Chinese only.** These guides give each Chinese label as it is on screen, with its English meaning in brackets.

![Overview: net worth, income, spending and what is left](docs/images/overview-1440.png)

All data in the pictures is invented.

**Contents:** [Main features](#main-features) · [What sets it apart](#what-sets-it-apart) · [Who can see and change what](#who-can-see-and-change-what) · [Install](#install) · [First use](#first-use) · [Which statements it reads](#which-statements-it-reads) · [Data and privacy](#data-and-privacy) · [Backup and updates](#backup-and-updates) · [Questions](#questions) · [Who it is for, and who not](#who-it-is-for-and-who-not)

## Main features

### Statements come in, and the books are done

- **Reads statements**: upload the statement files of WeChat, Alipay, China Merchants Bank and China Guangfa Bank, and the transactions in them go into the ledger by themselves. It can also collect them from your mailbox by itself.
- **The same purchase counts once**: when you pay with WeChat and the money comes from a bank card, both statements contain the purchase. The ledger merges them into one.
- **Spending is not inflated**: transfers between your own accounts and credit card repayments are not spending, refunds are taken off, and what you pay with a relative's 亲情卡 (family card) also counts only once.
- **Sorts by itself**: food, shopping, transport and so on are sorted for you. Correct a wrong guess once, and the same merchant follows your choice from then on.
- **Asks when it is not sure**: what the ledger cannot decide waits for your answer in 「待处理」 (To do).

![Transactions: date, account, category and amount of each one](docs/images/transactions-1440.png)

### See where the money goes and what is left

- 「**总览**」 (Overview): income, spending, what is left and net worth on one page, by month, quarter or year, compared with the period before.
- 「**账户**」 (Accounts): bank cards, Yu'e Bao, WeChat balance, credit cards and investments together, with the balance of each account and how it changed.
- **Two people, one ledger**: every account shows whose it is. Look at the whole household or at one person only.
- 「**可以优化的地方**」 (What could be better): points out things like too much idle money, a kind of spending that grew or a recurring payment that became more expensive, and says what you could do next.

### Investments and household bills in the same place

- **Funds and stocks**: prices update by themselves, and you see the market value, the gain of this month and the total gain. Holdings of Alipay funds are created from the statements, and you enter the others yourself.

![Investments: market value, gains and how the money is spread](docs/images/investments-1440.png)

- 「**生活缴费**」 (Utilities): estimates how much electricity, water, gas, phone and petrol cost per month. If you top up electricity, gas or phone in advance, it reminds you when the balance is about to run out.

![Utilities: about how much per month, and the price tier of electricity](docs/images/utilities-1440.png)

### Ask when you want, look where you want

- 「**问账本**」 (Ask the ledger): ask directly in Chinese, for example 「上个月花最多的是什么」 (What did I spend the most on last month). It looks in the ledger before it answers, and lists what it looked up. It needs your own DeepSeek key.
- 「**连接 AI 工具**」 (Connect AI tools): let tools like Claude Code and Codex look things up and help you reconcile. You decide whether they can only look or also make changes.
- **Hide transactions**: put away transactions that you no longer want to look at. Balances and statistics stay the same.
- **Automatic backup**: your records are backed up once a day and kept for 30 days.
- **On your phone**: the pages fit a phone. This needs the Docker installation. The desktop app can only be opened on its own computer.

<p align="center"><img src="docs/images/overview-390.png" alt="The overview on a phone" width="300"></p>

For how to use each page, see [Features](docs/features.en.md).

## What sets it apart

- **No typing in of every purchase.** The records come from the statements. You only answer the few questions that the ledger is not sure about.
- **The data is on your own device.** There is no sign-up, and we have no server. [Below](#data-and-privacy) is a full list of when it connects to an outside network.
- **It works without AI.** Except for 「问账本」 (Ask the ledger), nothing needs AI. AI is off by default, and before you switch it on, you are told what will be sent.
- **An estimate is called an estimate, and what is missing is named.** Estimated figures are marked. If there is not enough data, the ledger says what is missing and does not guess a figure for you.
- **You can see what an AI tool changed.** Every change is listed with its time, reason and the content before and after, and can be undone.
- **Mac, Windows and Docker run the same program.** The pages and features are the same, and you can move your data later.

## Who can see and change what

The ledger has two login passwords: your own, and a family password that you can add. AI can look things up in the ledger only after you switch on 「问账本」 (Ask the ledger) or create a token.

| | Your login | Family login | Ask the ledger | AI tool, view only | AI tool, can change |
|---|---|---|---|---|---|
| Overview, net worth | See | See | See | See | See |
| Transactions and notes | See,&nbsp;change | See | See | See | See,&nbsp;change |
| Hidden transactions | See,&nbsp;restore | — | — | — | — |
| Accounts and balances | See,&nbsp;change | See | See | See | See,&nbsp;change |
| Market value of investments and gain of this month | See | See | See | See | See |
| Cost of investments and total gain | See | — | See | See | See |
| Holdings and trades | See,&nbsp;change | See | See | See | See,&nbsp;change |
| Utilities | See,&nbsp;change | See | See | See | See |
| Statistics by category | See | See | See | See | See |
| Category rules, recurring payments | See,&nbsp;change | — | See | See | See,&nbsp;change |
| 「可以优化的地方」 (What could be better) | See,&nbsp;change | — | See | See | See |
| 「待处理」 (To do) | See,&nbsp;answer | — | See | See | See,&nbsp;answer |
| Import statements | Yes | — | — | — | — |
| Settings, passwords, mailbox, tokens | Yes | — | — | — | — |

"—" means it can neither be seen nor used.

- **Set the family password**: enter it in 「设置 → 家人登录」 (Settings → Family login). Your family enters it on the same login page. If they should look at it on their own phone or computer, you need the Docker installation.
- **Take the family login back**: when you change or remove this password, family members who are logged in are logged out at once.
- **Hidden transactions still count in the totals**: the pages no longer show the transaction, but spending and balances include it.
- **Names of people are masked for AI**: 「问账本」 (Ask the ledger) and AI tools see masked names of people and at most four digits of a card number. Names are recognised by rules, which can miss some.
- **What AI tools cannot answer**: only you can enter statement passwords and say whose a statement is, on the page.
- **What an AI tool may do**: choose 「只看」 (View only) or 「可以修改」 (Can change) when you create the token. It cannot be changed afterwards, and you can revoke the token at any time. See [Connect AI tools](docs/mcp.en.md).

## Install

Choose one of three ways.

### Mac

1. On the [download page](https://github.com/zhangshaoke/home-ledger/releases/latest), download `mac-arm64.dmg` (M series chip) or `mac-x64.dmg` (Intel chip). If you are not sure, look at About This Mac in the Apple menu.
2. Open the downloaded file and drag 「家庭账本」 (Home Ledger) into Applications.
3. Open it from Applications. The installer is not signed, so the system blocks it the first time. Follow [these steps](docs/desktop.en.md#first-start-on-a-mac) to allow it once.

It needs macOS 13 or newer.

### Windows

1. On the [download page](https://github.com/zhangshaoke/home-ledger/releases/latest), download `win-x64.exe`.
2. Double-click it to install. It needs no administrator rights and opens by itself afterwards. The installer is not signed, so the system warns you. Follow [these steps](docs/desktop.en.md#first-start-on-windows) to continue.

It needs 64-bit Windows 10 or 11. It cannot be installed on a computer with Smart App Control switched on. Use Docker there.

### Docker or NAS

For people who want the whole family to see the ledger on their phones. Create a new folder and run this in it:

```sh
curl -LO https://github.com/zhangshaoke/home-ledger/releases/latest/download/compose.yaml
docker compose up -d --wait
```

You do not need to fill in any setting first. Then open `http://localhost:3000`, or on a NAS `http://IP address of the NAS:3000`. For more, see [Docker and NAS](docs/docker.en.md).

## First use

1. **Set a login password** of at least 8 characters. You can leave the province empty. It is used to show local petrol prices, and you can change it later in 「设置」 (Settings). With Docker, set the password at once: until then, anybody who can open the page can set it.
2. Open 「**导入**」 (Import) and upload a statement. If the archive or PDF has a password, enter it in the import record after the upload.
3. Look at 「**待处理**」 (To do) and answer the questions that the ledger cannot decide by itself.
4. Open 「**账户**」 (Accounts) and enter the current balance of each account. For a credit card, enter the amount owed.
5. Go back to 「**总览**」 (Overview). From now on, import once a month, or switch on [automatic collection](docs/mailbox.en.md) in 「设置」 (Settings).

You can import the same statement again, or statements whose dates overlap. The same transaction counts only once.

For how to use each page, see [Features](docs/features.en.md).

## Which statements it reads

| Source | File | How to export it |
|---|---|---|
| WeChat | CSV, XLSX or a ZIP with a password | 「我 → 服务 → 钱包 → 账单」 (Me → Services → Wallet → Bills), then under 「常见问题」 (FAQ) choose 「下载账单」 (Download bills), with the purpose 「用于个人对账」 (For personal reconciliation) |
| Alipay | CSV or a ZIP with a password | 「我的 → 账单」 (Me → Bills), 「…」 at the top right, then 「开具交易流水证明」 (Issue a transaction statement), with the purpose 「用于个人对账」 (For personal reconciliation) |
| China Merchants Bank credit card | Monthly statement mail (EML) | Open the statement mail in your mailbox and save it as EML |
| China Merchants Bank credit card | 「每日信用管家」 (daily credit card mail) (EML) | The same, or let the ledger collect it |
| China Merchants Bank debit card | PDF or a ZIP with a password | Search for 「流水打印」 (Print transactions) in the China Merchants Bank app and send it to your mailbox |
| China Guangfa Bank debit card | PDF, with or without a password | Export the 「个人账户交易流水证明」 (Personal account transaction statement) from China Guangfa Bank |

The menu names in these apps change. If you cannot find one, search the app for 「账单」 (bills) or 「流水」 (transactions). For the details of each kind, see [Statements](docs/statements.en.md).

## Data and privacy

Statements, database and passwords are stored on your own device. There are no statistics, no advertising and no automatic reports.

It connects to an outside network only in these cases:

| When | To whom | What is sent |
|---|---|---|
| You hold funds or stocks: automatically | Eastmoney; Tencent if a stock is not available there | The **code** of the fund or stock, no shares and no amounts |
| After an import of Alipay funds: automatically | Eastmoney | Only downloads the public list of funds. Names are compared on your device |
| You chose a province: once a day | Eastmoney | Only downloads the petrol prices of the whole country. The request does not contain the province |
| You set up automatic collection | Your own mailbox | Only reads. It does not delete or mark mails |
| You set up reminders by mail | Your own outgoing mailbox | The reminder mails |
| You switched on 「DeepSeek 分类」 (DeepSeek classification), off by default | DeepSeek | The **merchant names** to be classified. No amounts, times, notes or card numbers, and no personal transfers or red packets |
| You switched on the AI suggestions of 「可以优化的地方」 (What could be better), off by default | DeepSeek | Numbers that identify each item, fixed descriptions, types and **ratios**, without amounts and names. The complete content is shown before you switch it on |
| You use 「问账本」 (Ask the ledger), off by default | DeepSeek | Your question, this conversation and the results that were looked up, **including amounts, merchants, and names of accounts and funds**. Names of people are masked |
| You connected an AI tool with a token | The AI tool that you chose | What it looks up, including amounts and merchants |

Names of people are recognised by rules, which can miss some. If you do not want anything to leave your device, do not switch on DeepSeek and do not create a token.

## Backup and updates

- A backup is made every day at 3 in the morning and kept for 30 days. The backups are on the same device as the ledger. Copy one to another place regularly, and keep it somewhere safe, because backups are not encrypted.
- **A backup holds the database only**: transactions, categories, balances, holdings and most settings. It does **not hold the original statement files, passwords, the authorization code of the mailbox, the DeepSeek key or the tokens of AI tools**. Before you change computers, read [What is in a backup](docs/backup.en.md).
- Make a backup before you update. Your data is kept. Update: [desktop app](docs/desktop.en.md#update), [Docker](docs/docker.en.md#update). Restore: [desktop app](docs/desktop.en.md#backup-and-restore), [Docker](docs/docker.en.md#restore).

## Questions

**What if I forget the password?** The data in the ledger is not lost. In the desktop app, choose 「忘记密码…」 (Forgot password…) in the menu of the icon. For Docker see [Forgotten password](docs/docker.en.md#forgotten-password).

**My bank is not in the table?** You can create an account and enter the balance by hand. What you pay with this card through WeChat or Alipay is still recorded.

**A statement cannot be read?** Please [tell us](https://github.com/zhangshaoke/home-ledger/issues/new/choose), but **never upload a real statement or a screenshot with real data**. First read [How to make an invented sample](CONTRIBUTING.en.md#how-to-make-an-invented-sample).

**Want to see it away from home too?** Do not use port forwarding. Connect to your home network with a tool like Tailscale, see [Access from outside](docs/docker.en.md#access-from-outside).

**How does it sort without DeepSeek?** With the categories in the statements themselves, your rules and keywords on your device.

## Who it is for, and who not

It suits people who want to see their household's income and spending clearly and who use WeChat, Alipay and the banks above. Please also know this first:

- It is made for **one household** and tells apart the accounts of two people at most. It is not suitable for a company or for several households together.
- It only knows some statements from **mainland China**. For other accounts you can enter the balance by hand.
- The pages are in Chinese only.
- **Do not put it on the public internet.** Use it only on your own computer or in your home network.
- It is provided as it is, **without any warranty**. Statement formats can change at any time. For important figures, rely on your bank and payment platform.
- The analysis and suggestions on the pages are for reference only. They are **not investment, tax or legal advice**.
- This is a personal open source project. It has **no connection** with Alipay, WeChat, any bank, Eastmoney, Tencent or DeepSeek, and is not endorsed by them.

## More guides

| What you want to do | Where to look |
|---|---|
| Learn how to use each page | [Features](docs/features.en.md) |
| Export a statement, or one is read wrongly | [Statements](docs/statements.en.md) |
| Use it on a Mac or on Windows | [Desktop app](docs/desktop.en.md) |
| Install it on a NAS for the whole family | [Docker and NAS](docs/docker.en.md) |
| Back up, restore, change computers | [What is in a backup](docs/backup.en.md) |
| Let statements come in by themselves | [Automatic collection](docs/mailbox.en.md) |
| Let an AI tool look things up | [Connect AI tools](docs/mcp.en.md) |
| Change the code or report a problem | [Development](docs/development.en.md), [Contributing](CONTRIBUTING.en.md), [Security](SECURITY.en.md) |

## License

[MIT](LICENSE). Third-party software in the installers and the image is under its own licenses. Their full texts are shipped with the software.
