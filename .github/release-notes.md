<!-- Write here what changed in this version before publishing it, first in English, then in Chinese. 发布前在这里写这个版本改了什么，先英文，后中文。 -->

## What changed since 1.0.0

**More banks.** You can now upload statements of:

- Debit cards: ICBC (CSV), Agricultural Bank of China (PDF), Bank of China (PDF), China Construction Bank (XLS), Bank of Communications (PDF), SPDB (XLS), CIB (XLSX or XLS)
- Credit cards: ICBC (CSV), Bank of China (PDF), Bank of Communications (mail as EML), China CITIC Bank (XLS), China Guangfa Bank (a CSV that the bank does not give, only a tool makes it)
- China Merchants Bank: the CSV files of the debit card and the credit card, beside the PDF and the mail

[How to get each file](https://github.com/zhangshaoke/home-ledger/blob/main/docs/statements.md#how-to-export)

**These new statements were not yet checked with real ones.** They were written from public descriptions of the files, and the import record says so. Compare the number of transactions and the amounts after the first import. A file with something unknown in it is refused as a whole and never read in part.

**Two kinds of files for one card** do not count twice. If a day is already in the books from one of them, the other one is kept aside, and the import record says how many transactions that were. You can choose to use the later file instead. Your categories and notes stay with every payment that both files have.

**Questions about the card.** Some files do not print the card number. The ledger asks which card it is before it books anything.

**A second calculation.** At the start, after each import and every night, the ledger calculates its figures again with double entry and compares them with the pages. The result is under 「设置 → 记账核对」 (Settings → Check of the books). The pages show the same figures as before.

**Fixed:** an AI tool that asks for the payments of the next 14 days is now told the whole 14 days. Before, the period ended with the last payment found. Amounts and payments were right.

WeChat, Alipay, China Merchants Bank and China Guangfa Bank statements that you imported before are recognised as before, so you can upload them again without counting anything twice.

## If you want to go back to 1.0.0

Make a backup before you update, and go back with that backup. The ledger is then exactly as it was before the update. What you imported or changed since the update is not in it, so you have to do that again.

The structure of the database did not change, so 1.0.0 also opens the ledger without the backup, with the same amounts. But then:

- It cannot read the new kinds of files, and does not show the names of the new banks. Their transactions look as if they were entered by hand
- The question which card a file is from is missing in 「待处理」 (To do). Such a file stays unbooked
- **Days of China Merchants Bank that were booked from a CSV are counted twice** if 1.0.0 then gets the mail or PDF of the same days, also when it collects the mail automatically. They stay double after the next update

## Which one to download

It needs macOS 13 or newer, or 64-bit Windows 10 / 11.

- Mac (M series chip): `mac-arm64.dmg`
- Mac (Intel chip): `mac-x64.dmg`
- Windows: `win-x64.exe`
- NAS or Docker: `compose.yaml`, see [how to install it](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.md)

The installers are not signed, so the system warns you at the first start. For what to do, see [Desktop app](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.md). `SHA256SUMS` has the checksum of each file.

Make a backup before you update. The data stays where it is. [What is in a backup](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.md)

## 1.0.0 之后改了什么

**能读更多银行。** 现在可以上传这些账单：

- 储蓄卡：工商银行（CSV）、农业银行（PDF）、中国银行（PDF）、建设银行（XLS）、交通银行（PDF）、浦发银行（XLS）、兴业银行（XLSX 或 XLS）
- 信用卡：工商银行（CSV）、中国银行（PDF）、交通银行（邮件，存为 EML）、中信银行（XLS）、广发银行（CSV，银行自己不提供，要用工具转出来）
- 招商银行：除了原来的 PDF 和邮件，储蓄卡和信用卡也可以用 CSV

[每一种怎么拿到](https://github.com/zhangshaoke/home-ledger/blob/main/docs/statements.zh-CN.md#怎样导出)

**这些新账单还没用真账单核对过。** 它们是按公开的格式说明写的，导入记录里也会标明。第一次导入后，请核对笔数和金额。文件里有不认识的内容时，整份都不导入，不会只读一部分。

**同一张卡的两种文件不会重复记账。** 某一天已经用其中一种记过，另一种就先不记，导入记录里写明有几笔。你可以改用后来的那份。两份都有的交易，你写的分类和备注都保留。

**会问是哪张卡。** 有的文件不印卡号，账本会先问你是哪张卡，回答之前一笔都不记。

**再算一遍。** 启动时、每次导入后和每天夜里，账本会用复式记账把数字再算一遍，和页面上的比较。结果在「设置 → 记账核对」。页面上的数字和以前一样。

**修好的问题：** AI 工具查询未来 14 天的付款时，现在会得到完整的 14 天范围。以前只到找到的最后一笔为止。金额和付款本来就是对的。

以前导入过的微信、支付宝、招商银行和广发银行账单照样认得出来，再上传一次也不会重复。

## 想退回 1.0.0

更新前先备份，退回时用这份备份恢复，账本就和更新前完全一样。更新之后导入和修改的内容不在里面，要重新做一遍。

数据库的结构没有变，所以不用备份，1.0.0 也能直接打开现在的账本，金额都一样。但是：

- 它不能读新的账单，也不显示新银行的名字，那些交易看起来像手工记的
- 「待处理」里不再问账单是哪张卡的。还在等你说明的文件，仍然没有记账
- **招商银行用 CSV 记过的日子会重复。** 1.0.0 再收到同样日子的邮件或 PDF，会再记一次，自动收取的也一样，以后更新了也还是重复的

## 下载哪一个

需要 macOS 13 或更新，或 64 位的 Windows 10 / 11。

- Mac（M 系列芯片）：`mac-arm64.dmg`
- Mac（Intel 芯片）：`mac-x64.dmg`
- Windows：`win-x64.exe`
- NAS 或 Docker：`compose.yaml`，见 [安装说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.zh-CN.md)

安装包没有签名，第一次打开时系统会提醒，做法见 [桌面版说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.zh-CN.md)。`SHA256SUMS` 是每个文件的校验值。

更新前先备份。数据保留在原来的位置。[备份里有什么](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.zh-CN.md)
