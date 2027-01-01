# Connect AI tools (MCP)

[简体中文](mcp.zh-CN.md)

Tools like Claude Code and Codex can query, check and correct the ledger through MCP, and also read 「可以优化的地方」 (What could be better). The address is the address of the page plus `/mcp`. Without a token, nothing can be read. Open 「设置」 (Settings) and send the sentence under 「连接 AI 工具」 (Connect AI tools) to your AI tool. It reads `/skill.md` and installs the skill. Then create an access token and paste it into your own terminal with the command that the tool gives you. The token does not go through the conversation. You can also expand the commands on the page and connect directly. Once connected, amounts and merchants are sent to the model that you use.

- When you create a token, choose 「只看」 (View only) or 「可以修改」 (Can change). The default is 「只看」 (View only), and it cannot be changed afterwards. A 「只看」 (View only) token does not see any function for changes. Give each tool its own token, 10 at most. Each can be revoked separately. Anybody who gets a token can read everything in the ledger.
- It can look up: income, spending and net worth, account balances, spending by category, transactions, investments, recurring payments, estimates of utilities and how complete the data is. For reconciliation it can also look up where a balance comes from, each credit card statement and the repayments after it, which days each source covers, all sources of a transaction, open questions and category rules. The program only gives facts, the model judges.
- 「可以修改」 (Can change) can also change categories, notes and rules, add, correct, merge or split transactions, link refunds, enter balances, answer open questions, and create and change accounts, holdings, trades and recurring payments. The checks are the same as on the page.
- Transactions added this way are marked 「AI 补记」 (Added by AI). If a statement brings the same transaction later, the statement applies, it counts only once, and the note and category are kept. It is the same if you import the statement first and add the transaction afterwards.
- 「AI 改过的内容」 (Changed by AI) in 「设置」 (Settings) lists the time, token, reason and the content before and after each change. You can undo one change, or all changes of the same round. What you or a statement changed again afterwards stays as it is, and the page says so.
- Before a change, the tool can try out which spending, balances and net worth it would affect, including which past month ends would change. The same request sent twice is written only once. There are at most 60 changes per hour. The database is backed up automatically before the first change of each day.
- These cannot be handled through MCP: passwords, tokens, keys, mailbox, family login, uploading files, deleting for good, and hidden transactions. Loans can be looked up, but only you can set up, change or remove one, on the page.
- A token opens only `/mcp`. It is shown only once, and the server saves only its hash. It stops working as soon as it is revoked.
- `/skill.md` needs no login. It contains only instructions and the address of the ledger, and no ledger data.
- Names of people are masked, and at most the last four digits of a card number are given. Original statements, passwords, keys and the mailbox settings are never provided.

## Address and security

- The address of the desktop app is usually `http://127.0.0.1:3690/mcp`. If the port is in use, it changes to the next free one and then stays the same. Only tools on the same computer can connect. The commands on the settings page already contain the right address.
- `/mcp` and `/skill.md` accept the same addresses as the page, see [Which address to open](docker.md#which-address-to-open). A reverse proxy must keep `Host`, or forward to an address of the same machine.
- When you connect with `http://`, devices in the same network may intercept the token and the content of the ledger. If you need encryption, see [HTTPS](docker.md#https).
- The hashes of the tokens are in `secrets/mcp-access.json` in the data folder. A backup of the database does not contain them. Restoring the database does not make revoked tokens valid again. After copying the whole data folder, check the list of tokens and revoke those you do not need.
- Do not post tokens in issues, conversations or screenshots.
