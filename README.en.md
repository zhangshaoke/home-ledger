# Home Ledger (家庭账本)

[中文](README.md)

Puts the statements of WeChat, Alipay and your bank in one place, so you can see how much your household spends each month, how much it saves and where the money is. The ledger runs on your own computer or NAS. There is no sign-up, and we have no server.

**The app itself is in Chinese only.** These guides give each Chinese label as it is on screen, with its English meaning in brackets.

![Overview: net worth, income, spending and what is left](docs/images/overview-1440.png)

| 「流水」 (Transactions) | 「投资」 (Investments) | On a phone |
|---|---|---|
| ![Transactions](docs/images/transactions-1440.png) | ![Investments](docs/images/investments-1440.png) | <img src="docs/images/overview-390.png" alt="The overview on a phone" width="260"> |

All data in the pictures is invented.

## Read this first

- It is made for **one household** and tells apart the accounts of two people at most. It is not suitable for a company or for several households together.
- It only knows some statements from **mainland China**, see the table below. For other accounts you can enter the balance by hand.
- It is provided as it is, **without any warranty**. Statement formats can change at any time. For important figures, rely on your bank and payment platform.
- The analysis and suggestions on the pages are for reference only. They are **not investment, tax or legal advice**.
- This is a personal open source project. It has **no connection** with Alipay, WeChat, any bank, Eastmoney, Tencent or DeepSeek, and is not endorsed by them.
- **Do not put it on the public internet.** Use it only on your own computer or in your home network.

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

For everything it can do, see [Features](docs/features.en.md).

## Where the data is, and what leaves your computer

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

- A backup is made every day at 3 in the morning and kept for 30 days. The backups are on the same device as the ledger, so if the device breaks, both are lost. Copy one to another place regularly.
- **A backup holds the database only**: transactions, categories, balances, holdings and most settings. It does **not hold the original statement files, passwords, the authorization code of the mailbox, the DeepSeek key or the tokens of AI tools**. After restoring on another computer, you must enter these again, see [What is in a backup](docs/backup.en.md).
- Backups are not encrypted. Keep them in a safe place.
- Make a backup before you update. For the desktop app see [Update](docs/desktop.en.md#update), for Docker see [Update](docs/docker.en.md#update). Your data is kept.
- How to restore a backup: [desktop app](docs/desktop.en.md#backup-and-restore), [Docker](docs/docker.en.md#restore).

## Questions

**What if I forget the password?** In the desktop app, choose 「忘记密码…」 (Forgot password…) in the menu of the icon in the menu bar or taskbar. For Docker see [Forgotten password](docs/docker.en.md#forgotten-password). The data in the ledger is not lost.

**Does it work on a phone?** Yes, the pages fit a phone. You need to install it with Docker on a NAS or on a computer that is always on, and then open it in the browser of the phone. The desktop app can only be opened on its own computer.

**My bank is not in the table?** You can create an account and enter the balance by hand. What you pay with this card through WeChat or Alipay is still recorded.

**A statement cannot be read?** Please [tell us](https://github.com/zhangshaoke/home-ledger/issues/new/choose), but **never upload a real statement or a screenshot with real data**. [How to make an invented sample](CONTRIBUTING.en.md#how-to-make-an-invented-sample) explains what to do.

**Why is the same purchase not counted twice?** When you pay with WeChat and the money comes from a bank card, both statements contain the purchase. The ledger merges them by itself. If it is not sure, it asks you in 「待处理」 (To do).

**Can I see it when I am away from home?** Do not use port forwarding. Connect to your home network with a tool like Tailscale, see [Docker and NAS](docs/docker.en.md#access-from-outside).

**Do I need DeepSeek?** No. Without it, categories come from the statements themselves, your rules and keywords on your device.

## More

[Features](docs/features.en.md) · [Statements](docs/statements.en.md) · [Desktop app](docs/desktop.en.md) · [Docker and NAS](docs/docker.en.md) · [Backup](docs/backup.en.md) · [Automatic collection](docs/mailbox.en.md) · [Connect AI tools](docs/mcp.en.md) · [Development](docs/development.en.md) · [Contributing](CONTRIBUTING.en.md) · [Security](SECURITY.en.md)

## License

[MIT](LICENSE). Third-party software in the installers and the image is under its own licenses. Their full texts are shipped with the software.
