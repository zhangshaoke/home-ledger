<div align="center">

<img src="docs/images/icon.png" width="88" alt="">

<h1>Home Ledger</h1>

<p>A private ledger for your household, built from WeChat Pay, Alipay and bank statements.</p>

<p>
  <a href="https://github.com/zhangshaoke/home-ledger/releases/latest"><img src="https://img.shields.io/github/v/release/zhangshaoke/home-ledger?label=release&color=2b5fae&labelColor=3b4252" alt="Latest release"></a>
  <a href="#install"><img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Docker-2b5fae?labelColor=3b4252" alt="Runs on macOS, Windows and Docker"></a>
  <a href="https://github.com/zhangshaoke/home-ledger/pkgs/container/home-ledger"><img src="https://img.shields.io/badge/image-amd64%20%7C%20arm64-2b5fae?labelColor=3b4252" alt="Docker image for amd64 and arm64"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b5fae?labelColor=3b4252" alt="MIT license"></a>
</p>

<p><a href="https://github.com/zhangshaoke/home-ledger/releases/latest">Download</a> · <a href="#documentation">Documentation</a> · <a href="README.zh-CN.md">简体中文</a></p>

<br>

<img src="docs/images/hero.webp" alt="The overview in a desktop window and on a phone: net worth, income, spending and what is left"><br><sub>For statements from mainland China. The interface is in Chinese. All figures in the pictures are invented.</sub>

</div>

<br>

## Why Home Ledger

<table>
  <tr>
    <td width="50%" valign="top"><b>No manual entry</b><br>Your records come from your statements, and you only answer what the ledger cannot decide.</td>
    <td width="50%" valign="top"><b>Every purchase counts once</b><br>A WeChat payment that also appears on your bank statement becomes one record, and transfers and repayments are not spending.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><b>On your own device</b><br>Statements and records stay with you, without a sign-up and without a server of ours.</td>
    <td width="50%" valign="top"><b>Useful without AI</b><br>AI is off until you turn it on, and only the chat with your ledger needs it.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><b>Made for two</b><br>Two people share one ledger, and every account shows whose it is.</td>
    <td width="50%" valign="top"><b>Clear about what it does not know</b><br>Estimates are marked as estimates, and missing data is named instead of guessed.</td>
  </tr>
</table>

<br>

## A look inside

### All your payments in one list

Upload statements, or let the ledger collect them from your mailbox. It merges duplicates and sorts each payment into a category. Correct a wrong guess once, and the same merchant follows from then on.

<img src="docs/images/transactions.webp" alt="A list of transactions with date, merchant, account, type, category and amount"><br><sub>Six transactions from two people. The purchase on the family card was paid by somebody else, so it is not counted until that person's statement is there. The transfer between the two is not spending.</sub>

### See what could be better

The ledger points out idle cash, categories that grew and recurring payments that became more expensive. Each point shows its figures and a next step.

<img src="docs/images/findings.webp" alt="Two suggestions with the figures behind them"><br><sub>More cash in the bank than six months of spending need, and shopping 41% above the usual month.</sub>

### Follow your investments without a spreadsheet

Prices of funds and stocks update by themselves. Holdings of Alipay funds are created from your statements, and you add the others yourself.

<img src="docs/images/investments.webp" alt="Four funds with shares, market value and gains"><br><sub>Four funds with their type, account, shares, market value, total gain and gain this month.</sub>

### Know what the household costs

Electricity, water, gas, phone and petrol as a monthly estimate. If you pay in advance for electricity, gas or phone, the ledger reminds you before the balance runs out.

<img src="docs/images/utilities.webp" alt="Monthly estimates for electricity and petrol"><br><sub>Electricity at about ¥210 a month, with the current price tier. Petrol at about ¥130, with today's local price.</sub>

### Ask your ledger

Ask a question in Chinese. The answer comes from your records and lists what was looked up. This needs your own DeepSeek key.

<img src="docs/images/ask.webp" alt="A question and an answer with a small table"><br><sub>“What did I spend the most on last month?” Housing, ¥4,200, or 29.4% of all spending.</sub>

**Also included:** a daily backup, pages that fit a phone (with Docker), and access for tools like Claude Code and Codex. You can put away transactions that you no longer want to look at; balances and statistics stay the same. [All features](docs/features.md)

<br>

## Who can see and change what

You can give your family a password of their own. They can look, but not change anything. AI can look things up only after you turn on the chat, 「问账本」 (Ask the ledger), or create a token for a tool.

|  | You | Family | AI<br>view | AI<br>edit |
|---|:---:|:---:|:---:|:---:|
| Overview, net worth | ✓ | ✓ | ✓ | ✓ |
| Records and notes | ✎ | ✓ | ✓ | ✎ |
| Hidden records | ✎ | – | – | – |
| Accounts and balances | ✎ | ✓ | ✓ | ✎ |
| Investment value, gain this month | ✓ | ✓ | ✓ | ✓ |
| Investment cost, total gain | ✓ | – | ✓ | ✓ |
| Holdings and trades | ✎ | ✓ | ✓ | ✎ |
| Household bills | ✎ | ✓ | ✓ | ✓ |
| Spending by category | ✓ | ✓ | ✓ | ✓ |
| Category rules, recurring payments | ✎ | – | ✓ | ✎ |
| Suggestions | ✎ | – | ✓ | ✓ |
| Open questions | ✎ | – | ✓ | ✎ |
| Import | ✎ | – | – | – |
| Settings, passwords, mailbox, tokens | ✎ | – | – | – |

✓ view · ✎ view and edit · – no access. “AI view” is the chat and any tool with a token for 「只看」 (View only). “AI edit” is a tool with a token for 「可以修改」 (Can change).

- Set the family password in 「设置 → 家人登录」 (Settings → Family login). Changing or removing it logs your family out at once.
- To let your family look on their own devices, install with Docker.
- Hidden transactions are no longer shown on the pages, but still count in spending and balances.
- AI sees masked names and at most four digits of a card number. Names are recognised by rules, which can miss some.
- AI tools cannot enter statement passwords or say whose a statement is. You can revoke a token at any time.

<br>

## Install

### Mac

Download [`mac-arm64.dmg`](https://github.com/zhangshaoke/home-ledger/releases/latest) for Apple silicon or [`mac-x64.dmg`](https://github.com/zhangshaoke/home-ledger/releases/latest) for Intel. Needs macOS 13 or newer.

The app is not signed, so macOS blocks the first start. [Allow it once](docs/desktop.md#first-start-on-a-mac).

### Windows

Download [`win-x64.exe`](https://github.com/zhangshaoke/home-ledger/releases/latest). Needs 64-bit Windows 10 or 11.

The app is not signed, so Windows shows a warning. [Continue past it](docs/desktop.md#first-start-on-windows). With Smart App Control turned on it cannot be installed; use Docker instead.

### Docker

For a NAS or a home server, so that the whole family can open it on their phones. Download [`compose.yaml`](https://github.com/zhangshaoke/home-ledger/releases/latest/download/compose.yaml) into a new folder and start it there:

```sh
curl -LO https://github.com/zhangshaoke/home-ledger/releases/latest/download/compose.yaml
docker compose up -d --wait
```

Open `http://localhost:3000`, or port 3000 at the address of your NAS, and set the password at once. Until then, anybody who can open the page can set it. [Docker and NAS](docs/docker.md)

### First use

1. Set a password of at least 8 characters.
2. Upload a statement under 「**导入**」 (Import).
3. Answer the questions under 「**待处理**」 (To do).
4. Enter today's balances under 「**账户**」 (Accounts). For a credit card, enter the amount owed.

After that, import once a month, or turn on [automatic collection](docs/mailbox.md). Overlapping dates are no problem.

<br>

## Privacy

Everything is stored on your own device, without statistics, advertising or automatic reports. Prices of funds and stocks are looked up by their code, never with your amounts. Nothing goes to an AI service unless you turn it on or connect a tool yourself.

**Use it only on your own computer or home network. Do not put it on the public internet.**

<details>
<summary><b>Every connection to the outside</b></summary>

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

Names are recognised by rules, which can miss some. If nothing may leave your device, do not turn on DeepSeek and do not create a token.

</details>

<br>

## Supported statements

| From | File |
|---|---|
| WeChat Pay | CSV, XLSX or ZIP with a password |
| Alipay | CSV or ZIP with a password |
| China Merchants Bank (招商银行) credit card | Monthly statement or 「每日信用管家」 (daily mail), as EML or from your mailbox. Or CSV \* |
| China Merchants Bank debit card | PDF or ZIP with a password. Or CSV \* |
| China Guangfa Bank (广发银行) debit card | PDF, with or without a password |
| China Guangfa Bank credit card \* | Not given by the bank: a CSV that a branch of the tool bill-file-converter makes from its PDF, see the guide |
| ICBC (工商银行) debit and credit card \* | CSV |
| Agricultural Bank of China (农业银行) debit card \* | PDF |
| Bank of China (中国银行) debit and credit card \* | PDF, with or without a password, other currencies too |
| China Construction Bank (建设银行) debit card \* | XLS |
| Bank of Communications (交通银行) debit card \* | PDF, with or without a password |
| Bank of Communications credit card \* | Monthly statement by mail, saved as EML |
| China CITIC Bank (中信银行) credit card \* | XLS |
| SPDB (浦发银行) debit card \* | XLS |
| CIB (兴业银行) debit card \* | XLSX or XLS, in yuan, Hong Kong dollars and US dollars |
| HSBC Hong Kong (香港汇丰银行) debit and credit card \* | CSV |
| BMO (蒙特利尔银行) debit and credit card \* | CSV, Canadian dollars only |
| TD (道明银行) debit card \* | CSV, Canadian dollars only |
| JD (京东) and Meituan (美团) \* | CSV of the bills, adds what was bought to payments you have |

\* **Not yet checked with a real statement.** These were written from public descriptions of the files. Compare the number of transactions and the amounts after the first import.

[How to export each of them](docs/statements.md#how-to-export). For any other account, enter the balance by hand.

<br>

## Questions

<details>
<summary><b>I forgot my password</b></summary>

Your records are not lost. In the desktop app, choose 「忘记密码…」 (Forgot password…) in the menu of its icon. For Docker, see [Forgotten password](docs/docker.md#forgotten-password).

</details>

<details>
<summary><b>My bank is not in the table</b></summary>

Add an account and enter its balance by hand. What you pay with that card through WeChat or Alipay is still recorded.

</details>

<details>
<summary><b>A statement cannot be read</b></summary>

Please [tell us](https://github.com/zhangshaoke/home-ledger/issues/new/choose). **Never upload a real statement or a screenshot with real data.** Send an [invented sample](CONTRIBUTING.md#how-to-make-an-invented-sample) instead.

</details>

<details>
<summary><b>What is in a backup, and how do I update</b></summary>

A backup is made every day at 3 in the morning and kept for 30 days on the same device. It holds the database, but **not the original statements, passwords, the mailbox code, the DeepSeek key or tokens**. It is not encrypted, so keep copies in a safe place. [What is in a backup](docs/backup.md)

Make a backup before you update. Your data stays. Update: [desktop app](docs/desktop.md#update), [Docker](docs/docker.md#update). Restore: [desktop app](docs/desktop.md#backup-and-restore), [Docker](docs/docker.md#restore).

</details>

<details>
<summary><b>Can I open it away from home</b></summary>

Yes, through a tool like Tailscale that connects you to your home network. Do not use port forwarding. [Access from outside](docs/docker.md#access-from-outside)

</details>

<details>
<summary><b>How does it sort payments without AI</b></summary>

With the categories in the statements, your own rules and keywords, all on your device.

</details>

<br>

## Good to know

Home Ledger is made for one household and tells apart the accounts of two people at most. It comes **without any warranty**, and statement formats can change at any time, so rely on your bank for important figures. Its analysis is **not investment, tax or legal advice**. This is a personal open source project without any connection to Alipay, WeChat, a bank, Eastmoney, Tencent or DeepSeek.

## Documentation

- **Use it:** [Features](docs/features.md) · [Statements](docs/statements.md) · [Automatic collection](docs/mailbox.md) · [Connect AI tools](docs/mcp.md)
- **Run it:** [Desktop app](docs/desktop.md) · [Docker and NAS](docs/docker.md) · [Backup](docs/backup.md)
- **Take part:** [Contributing](CONTRIBUTING.md) · [Development](docs/development.md) · [Security](SECURITY.md)

## License

[MIT](LICENSE). Third-party software in the installers and the image keeps its own licenses, which are included.
