# Statements

[简体中文](statements.zh-CN.md)

Which statements can be read, how to export them, and what the ledger does with them. **Do not upload a real statement when you report a problem.** See [How to make an invented sample](../CONTRIBUTING.md#how-to-make-an-invented-sample).

## How to export

The menu names in these apps change. If you cannot find one, search the app for 「账单」 (bills) or 「流水」 (transactions).

**WeChat**: 「我 → 服务 → 钱包 → 账单」 (Me → Services → Wallet → Bills), then under 「常见问题」 (FAQ) choose 「下载账单」 (Download bills), with the purpose 「用于个人对账」 (For personal reconciliation). The file is sent to your mailbox or to WeChat. The password for the archive is in the messages of WeChat Pay. The PDF that serves as proof for other parties cannot be read. One export covers a limited time. For a longer time, export several times.

**Alipay**: 「我的 → 账单」 (Me → Bills), 「…」 at the top right, then 「开具交易流水证明」 (Issue a transaction statement), with the purpose 「用于个人对账」 (For personal reconciliation), and send it to your mailbox. The password for the archive is in the messages of Alipay. The stamped PDF cannot be read.

**China Merchants Bank (招商银行) credit card**: in the 掌上生活 (CMB Life) or China Merchants Bank app, set the statement to be sent by mail. You can have it [collected automatically](mailbox.md), or save the mail as EML in your mailbox and upload it. 「每日信用管家」 (daily credit card mail) is a mail that the bank sends every day with the transactions of the day before. It works the same way. The bill of one month as CSV, with the title 「招商银行信用卡对账单」, can be read too.

**China Merchants Bank (招商银行) debit card**: search for 「流水打印」 (Print transactions) in the China Merchants Bank app, choose the debit card and the period, and send it to your mailbox. Upload the archive from the mail, or the PDF inside it. The CSV from 「交易查询」 (Transaction query) in the online bank can be read too. Choose at least the columns 「记账日期」, 「货币」, 「交易金额」, 「联机余额」 and 「交易摘要」, and better also 「对手信息」. It does not print the card number, so the ledger asks for it.

**China Guangfa Bank (广发银行) debit card**: export the 「个人账户交易流水证明」 (Personal account transaction statement) as PDF and upload it, then enter the password for opening it.

**China Guangfa Bank (广发银行) credit card** \*: the bank gives only a PDF, which cannot be read here. The tool **bill-file-converter** makes a CSV from it, and that CSV is read. Only its branch `legacy-pdfjs` can do this, not its main version. The bank itself does not give this CSV. Its rows are not checked against a balance or a total, so compare them with the PDF.

**ICBC (工商银行) debit card** \*: in the online bank, open the list of transactions 「明细查询」 of the account, choose the period, and download it as CSV. Both the older format and the newer one with the columns 「交易详情」 and 「对方账户」 are read.

**ICBC (工商银行) credit card** \*: in the online bank, open 「明细查询」 of the credit card and download the list as CSV.

**Agricultural Bank of China (农业银行) debit card** \*: in the app of the bank, have the 「账户活期交易明细清单」 (List of transactions) sent to you as PDF. Only accounts in yuan are read.

**Bank of China (中国银行) debit card** \*: in the app of the bank, have the 「交易流水明细清单」 (List of transactions) sent to you as PDF, with income and payments both. If it has a password for opening, enter it after the upload. Only accounts in yuan are read.

**Bank of China (中国银行) credit card** \*: the PDF in the monthly mail, or a bill that you order again in the app. Enter its password after the upload.

**China Construction Bank (建设银行) debit card** \*: in the online bank, open the transactions of the account and download them as XLS.

**Bank of Communications (交通银行) debit card** \*: in the app of the bank, have the 「个人客户交易清单」 (List of transactions) sent to you as PDF. If it has a password for opening, enter it after the upload. Only accounts in yuan are read.

**Bank of Communications (交通银行) credit card** \*: save the monthly mail 「交通银行信用卡电子账单」 as EML in your mailbox and upload it. It is not collected automatically.

**China CITIC Bank (中信银行) credit card** \*: in the online bank for credit cards, open a statement, then download 「账单明细」 (Statement details). The file is an XLS.

**SPDB (浦发银行) debit card** \*: in the online bank, open 「交易明细」 and download it. The file is an XLS. It does not print the currency, and every row is read as yuan, so do not import the file of an account in another currency.

**CIB (兴业银行) debit card** \*: in the online bank, open 「交易明细」, choose the period, and download it as XLSX or XLS. Only accounts in yuan are read.

\* and both CSV files of China Merchants Bank: written from public descriptions of the format and **not yet checked with a real statement**. The import record says so. Compare the number of rows and the amounts after the first import.

The tool **bill-parser** turns the PDF or mail of Agricultural Bank of China, Bank of China and Bank of Communications into a CSV. These CSV files are read too, but the file of the bank is better: it can be checked against more printed figures. A CSV of a Bank of China credit card with a payment in a foreign currency is refused, because the tool writes US dollars for every foreign currency. If a Bank of Communications credit card has a supplementary card, use the mail.

You can upload one statement at a time, 8 MB per file at most. Overlapping dates are no problem.

## Details

- Supported are WeChat CSV / XLSX and Alipay CSV in UTF-8 or GB18030. ZIP supports AES and ZipCrypto and may contain CSV, XLSX or PDF. PDF supports the debit cards of China Merchants Bank, China Guangfa Bank, Agricultural Bank of China, Bank of China and Bank of Communications and the credit card of Bank of China. The balances, or for the credit card the totals, are checked, and if they do not add up, the whole file is not imported. Only the last four digits of the card number are saved, and the account holder is shown as 「本人」 (Myself). The original upload is saved in the private data volume under the digest of the file. Extracted content is processed in memory. Passwords are used only in the request and in the thread that reads the file, and are not saved. Names, Alipay accounts and WeChat nicknames in the statements are not saved, only a mark calculated from them with `secrets/logins.key`. This key is not in the database and not in the backups. If the key is lost, the next start recognises the statements again from the original files. If the original files are gone too, a later import may ask once more whose statement it is. PDFs with a password for opening support RC4, AES-128 and AES-256. PDFs that only restrict printing or copying are imported directly. A PDF inside a ZIP is first tried with the password of the ZIP. If that does not open it, the PDF becomes a separate record that waits for a password. The PDF is saved as the original file, still encrypted, and the password of the ZIP is not needed again.
- Statements marked with \* above and the CSV files of China Merchants Bank are read whole or not at all: a column, a currency or an amount that is not known rejects the file, and the message names the line but not its content. What a file prints is checked: the balance of every row (all debit cards, and the ICBC credit card) and the totals (ICBC, Bank of China PDF, Bank of Communications PDF and mail). The credit cards of CITIC and China Guangfa Bank, the CSV of the China Merchants Bank credit card, and the CSV files that bill-parser makes of credit cards print neither. A missing row cannot be noticed there, and the import record says that too. XLS can be an old workbook or a text with tabs. Workbooks with a password cannot be read.
- Two formats of one account, such as a mail and a file, print the same payment in different words. Days that the first file covers completely are not booked again, and the import record shows how many rows that were. On the first and last day of a file, every row is compared with the books. If it cannot be told whether two rows are the same payment, 「待处理」 (To do) asks. You can also [use the second file instead](features.md#two-files-of-one-account).
- Some files of a bank print no card number. Such an upload waits, and 「待处理」 (To do) asks 「这是哪张卡的账单？」 (Which card is this statement of?). Choose the card or type its last four digits. Digits that the ledger does not know are shown once more, so that you can correct them. Nothing is booked before you answer, and nothing is assumed when there is only one card. An archive with a password needs the password once more after the answer.
- Each upload is limited to 8 MiB. ZIP and XLSX are limited to 32 MiB extracted in total and 128 entries, reading to 15 seconds, and each batch to 20,000 rows. Links, nested ZIPs that are not statements, and files whose content does not match their extension are rejected.
- The record of a batch reports how many rows of each statement were read, skipped and rejected. If the number in the header is different, the difference is shown. Identical statements and overlapping source rows are counted once. Identical rows without a transaction number keep the number of times they occur. For possible duplicates between statements, the reason to check them is shown.
- The API for amounts uses whole cents (分), and dates use the local time of the statement in Shanghai. Transactions that were charged but whose source of money cannot be confirmed keep their amount and the reason to check them. Balances use only entries whose account is proven. If the account on the other side of a transfer is missing, the money is recorded as in transit.
- Purchases, sales and cash dividends of Alipay funds are turned into holdings automatically in the background, in the account 「支付宝基金」 (Alipay funds). Before 15:00 the net value of the same day is used, after that the one of the next trading day, and the shares are estimated after deducting the purchase fee. Sales use the net value of the second trading day before the money arrives. If a dividend proves that there were shares before the statement begins, they are added as an opening holding. Fund names are compared with the public list only on your device. Only fund codes are sent to the price website. Numbers entered with 「更新份额」 (Update shares) take priority, and later imports add to them or subtract from them.
- 「每日信用管家」 (daily credit card mail) is recognised by its subject. When it is collected from the mailbox, the sender address is checked too. If even one row cannot be recognised, the whole mail is not imported, and 「待处理」 (To do) says so. Daily transactions are matched with the monthly statement by card number, amount, date and merchant. The posting date may be later. Transactions in a foreign currency are matched by the amount at the place of the transaction in the monthly statement, even if the last digits of the card printed there are different. If that amount is not printed, they are matched by merchant. Until they are matched, they are shown only in the original currency, and that month says that the yuan amount follows the monthly statement. Ways of payment before or after the merchant, such as 「京东支付」 (JD Pay) and 「Apple Pay」, are shown separately. The last digits of the device are not shown. Categories, rules, hiding and matching look only at the merchant.
- The data of a batch and the resulting entries are committed atomically. If processing is interrupted, you can upload the same file again. A batch that waits for a password can still be extracted after a restart.
