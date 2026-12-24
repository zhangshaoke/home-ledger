# Automatic collection of statements

[简体中文](mailbox.zh-CN.md)

The ledger can collect the statements of WeChat, Alipay and China Merchants Bank credit cards from your own mailbox.

In 「设置 → 自动收账单」 (Settings → Automatic collection), choose your mailbox and enter the address and the authorization code. First choose 「测试连接」 (Test connection), then 「保存」 (Save). It starts within about one minute and then looks every 15 minutes. You can also choose 「现在收取」 (Collect now).

It supports 163, 126, QQ, iCloud, Gmail and other mailboxes with encrypted IMAP connections. Outlook only allows OAuth login and is not supported. The page explains how to get the authorization code for each mailbox. **The authorization code is not the login password of the mailbox.** You can revoke it in the mailbox at any time.

We suggest a new mailbox only for statements. Let WeChat, Alipay and the bank send the statements there.

## What it reads

- It opens one folder read-only. It does not delete, move or mark mails, and does not open links in them.
- It looks at the mails of the last 90 days. For each mail it first reads the sender only. It reads the whole mail only if the address is trusted, and discards it if it is not a statement. Other mails are not saved or recorded.
- The address and the authorization code are stored only on your own device. The page shows the address partly masked. The family login cannot see it.

## Trusted senders

By default these are the three addresses below. Compare them with the statements that you receive. If they differ, you can change them on the page.

| Statement | Sender |
|---|---|
| WeChat | `wechatpay@tencent.com` |
| Alipay | `service@mail.alipay.com` |
| China Merchants Bank credit card, monthly statement and 「每日信用管家」 (daily credit card mail) | `ccsvc@message.cmbchina.com` |

A sender address can be forged. The ledger does not verify mail signatures. Blocking forged mails is mainly up to your mail provider.

To collect statements that you forward yourself, enter the address you forward from as a trusted sender. From forwarded mails, only archives with a password are taken, because only you can get the password from WeChat or Alipay.

## Common situations

- **The archives of WeChat and Alipay have a password.** They wait in 「待处理」 (To do) until you enter it.
- **163 and 126 give only the mails of the last 30 days by default.** Choose 「收取全部邮件」 (Collect all mails) on the website of the mailbox. QQ Mail has a similar option.
- **If the mail contains only a download link**, download the file yourself and upload it.
- **If a mail cannot be read**, it is shown in 「待处理」 (To do). It is tried again automatically, 6 times at most.
- **If the mailbox cannot be reached**, the reason is shown in the settings.

## Set it up with .env (Docker)

You can also set `LEDGER_IMAP_HOST`, `LEDGER_IMAP_USER` and `LEDGER_IMAP_PASSWORD` in `.env`, and the senders to collect from: `LEDGER_IMAP_WECHAT_FROM`, `LEDGER_IMAP_ALIPAY_FROM` and `LEDGER_IMAP_CMB_FROM`. With `.env` there are no default senders, and a source left empty is not collected. If `LEDGER_IMAP_CMB_DAILY_FROM` is empty, it is the same as `LEDGER_IMAP_CMB_FROM`. `LEDGER_IMAP_LOOKBACK_DAYS` is the number of days to look back. If a mailbox is set up on the page, the page takes priority.

## Reminders by mail (Docker)

Off by default. After you set `LEDGER_SMTP_HOST`, `LEDGER_SMTP_PORT`, `LEDGER_SMTP_USER`, `LEDGER_SMTP_PASSWORD`, `LEDGER_SMTP_FROM` and `LEDGER_SMTP_TO` in `.env`, it reminds you to import statements on the 1st of each month at 09:00, and to check the balances at the end of the month at 20:00 (Beijing time). If sending fails, it tries again, 6 times at most. If it cannot be sure whether a mail was delivered, it does not send it again, to avoid duplicates.
