# What is in a backup

[简体中文](backup.zh-CN.md)

The automatic backup and 「立即备份」 (Back up now) both save the **database** only, as one `.db` file.

| Content | In the backup |
|---|---|
| Transactions, accounts, balances, categories, rules, notes, open questions | Yes |
| Holdings, trades, recurring payments, bills and unit prices of utilities | Yes |
| The names of the two people, province, savings rate goal, the DeepSeek switches | Yes |
| The record of changes by AI | Yes |
| **Original statement files** (`originals`) | **No** |
| **The login password and the password of the family login** | **No** |
| **Mail address and authorization code** | **No** |
| **The DeepSeek API key saved on the page** | **No** |
| **Access tokens of AI tools** | **No** |
| The key used to tell apart the statements of two people (`logins.key`) | No |
| The `.env` of Docker | No |

A backup is not encrypted. Anybody who gets it can see all your transactions.

## Restore on the same device

You no longer see what was recorded after the backup. The current database is renamed and kept. Passwords, authorization code, keys, tokens and original statements are not in the database and all stay as they are now.

## After a restore on another computer

All your records are there. You must do these things again:

1. Set a login password.
2. If you need it, set up 「家人登录」 (Family login) again.
3. Enter the mailbox and the authorization code of 「自动收账单」 (Automatic collection) again.
4. Enter the DeepSeek API key again.
5. Create new tokens for AI tools and replace them in those tools.
6. With Docker, write `.env` again.

Without the original statement files, **no transaction that was already imported is lost**, but:

- Statements that still wait for a password must be uploaded again.
- The original files cannot be recovered from the ledger. If you need them for your records, keep the statement files somewhere else.
- If both people have WeChat or Alipay, a later import may ask once more 「这份账单是谁的」 (Whose statement is this).

## If you want to move everything

Copy the whole data folder instead of a backup. It contains everything above, including the authorization code and the keys, so keep it especially safe.

- **Desktop app**: first choose 「退出」 (Quit) in the menu, then copy `data` from the [data folder](desktop.md#where-the-data-is). On the new computer, open the ledger once and quit it, replace the new `data` with your copy, and open it again.
- **Docker**: see the commands for copying the whole data folder under [Backup](docker.md#backup).

After copying, do not let two devices collect from the same mailbox at the same time, and delete the data on the old device.
