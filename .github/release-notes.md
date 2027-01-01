<!-- Write here what changed in this version before publishing it, first in English, then in Chinese. 发布前在这里写这个版本改了什么，先英文，后中文。 -->

## What changed since 1.2.0

If you update from 1.0.0, you also get everything that [1.2.0](https://github.com/zhangshaoke/home-ledger/releases/tag/v1.2.0) brought.

**JD and Meituan.** You can upload the bills of 京东 and 美团 as CSV. They say what you bought. If the payment is in the books already, from WeChat, Alipay or a card, it gets the goods and the order, and nothing is counted twice. It does not matter which file comes first. What nobody else has is booked by itself, and 京东白条 and 美团月付 are shown as debts. If it cannot be told whether two rows are the same payment, 「待处理」 (To do) asks, and until then the row does not count. Your answer holds: if a later file says otherwise, you are asked once more, and nothing changes before you answer.

**Accounts in other currencies.** Each currency of a card is now an account of its own, shown in its own currency. Nothing is converted, so these accounts are left out of the sums in yuan, and the page says that. If you want one in your net worth, enter its value in yuan. This works for CIB (yuan, Hong Kong dollars, US dollars), the PDF and the credit card bill of Bank of China, and these new ones:

- HSBC Hong Kong, debit and credit card (CSV)
- BMO, debit and credit card, and TD, debit card (CSV). These files print no currency and are read as Canadian dollars, so do not upload the file of an account in US dollars

**Exchange between your own accounts.** If money leaves one account and comes into another in a different currency within three days, and it may be an exchange, 「待处理」 asks. After a yes it is neither income nor spending. If WeChat, Alipay, 京东 or 美团 then has a payment of the same amount from that card, you are asked whether it is the same money.

**The account you chose.** If you chose the account of a payment or of the other side of a transfer, or said that it is not in the ledger, and a later file has the same amount on another account, your answer still counts, and 「待处理」 asks whether it is the same money. An order of 京东 or 美团 no longer counts by itself when you left out the family card payment (亲情卡) that paid for it.

[How to get each file](https://github.com/zhangshaoke/home-ledger/blob/main/docs/statements.md#how-to-export)

**These new statements were not yet checked with real ones.** They were written from public descriptions of the files, and the import record says so. Compare the number of transactions and the amounts after the first import. A file with something unknown in it is refused as a whole and never read in part.

**Safer parts.** The software that this app is built from was updated, among it the parts with known security flaws.

What you imported before stays as it is, and you can upload the same files again without counting anything twice.

## If you want to go back

Make a backup before you update, and go back with that backup. The ledger is then exactly as it was before the update. What you imported or changed since the update is not in it, so you have to do that again.

The structure of the database did not change, so 1.2.0 and 1.0.0 also open the ledger without the backup, with the same amounts. But then:

- They cannot read the new kinds of files, and do not show the names of the new banks and shops. Their transactions look as if they were entered by hand. What you bought is not shown
- The question about an exchange is missing in 「待处理」
- **A purchase that only JD or Meituan had is counted twice** if the older version then gets the file of the wallet or the bank. After you update again, the next import puts that right
- 1.0.0 also does not know anything that 1.2.0 brought. **Days of China Merchants Bank that were booked from a CSV are counted twice** if 1.0.0 then gets the mail or PDF of the same days, also when it collects the mail automatically. They stay double after the next update

## Which one to download

It needs macOS 13 or newer, or 64-bit Windows 10 / 11.

- Mac (M series chip): `mac-arm64.dmg`
- Mac (Intel chip): `mac-x64.dmg`
- Windows: `win-x64.exe`
- NAS or Docker: `compose.yaml`, see [how to install it](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.md)

The installers are not signed, so the system warns you at the first start. For what to do, see [Desktop app](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.md). `SHA256SUMS` has the checksum of each file.

Make a backup before you update. The data stays where it is. [What is in a backup](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.md)

## 1.2.0 之后改了什么

从 1.0.0 直接更新时，[1.2.0](https://github.com/zhangshaoke/home-ledger/releases/tag/v1.2.0) 的内容也都包含在内。

**京东和美团。** 现在可以上传京东和美团的账单 CSV，里面写着买了什么。这笔钱如果已经从微信、支付宝或银行卡记过，就只补上商品和订单，不会多记一笔，先导入哪个都一样。别处都没有的才单独记账，京东白条和美团月付显示为欠款。看不准是不是同一笔时，「待处理」里会问你，回答之前不计入。你的回答一直算数：后来的账单看来不一样时会再问你一次，回答之前什么都不变。

**外币账户。** 一张卡的每种币种现在单独一个账户，按自己的币种显示。不做折算，所以不计入人民币合计，页面上会注明。想算进净资产，可以填一个人民币金额。兴业银行（人民币、港币、美元）、中国银行的 PDF 和信用卡账单都可以，还有这些新的：

- 香港汇丰银行储蓄卡、信用卡（CSV）
- 蒙特利尔银行（BMO）储蓄卡、信用卡，道明银行（TD）储蓄卡（CSV）。文件里不印币种，都按加元读，所以不要上传美元账户的文件

**自己换汇。** 三天内一个账户转出、另一个不同币种的账户转入，又可能是换汇时，「待处理」里会问你。回答「是」之后，两笔都不算收入和支出。微信、支付宝、京东或美团里又有一笔同一张卡、同样金额的付款时，会再问你是不是同一笔钱。

**你选过的账户。** 你选过一笔钱是从哪个账户付的，或者转账的另一边是哪个账户、不在账本里，后来的账单里另一个账户却有同样金额的一笔时，仍按你的回答记，并在「待处理」里问你是不是同一笔钱。亲情卡付的那笔你选了「不计入账本」，京东或美团的同一个订单也不再单独记一笔。

[每一种怎么拿到](https://github.com/zhangshaoke/home-ledger/blob/main/docs/statements.zh-CN.md#怎样导出)

**这些新账单还没用真账单核对过。** 它们是按公开的格式说明写的，导入记录里也会标明。第一次导入后，请核对笔数和金额。文件里有不认识的内容时，整份都不导入，不会只读一部分。

**更安全的组件。** 更新了这个软件用到的组件，包括有已知安全问题的那些。

以前导入的内容不变，同样的文件再上传一次也不会重复。

## 想退回旧版本

更新前先备份，退回时用这份备份恢复，账本就和更新前完全一样。更新之后导入和修改的内容不在里面，要重新做一遍。

数据库的结构没有变，所以不用备份，1.2.0 和 1.0.0 也能直接打开现在的账本，金额都一样。但是：

- 它们不能读新的账单，也不显示新的银行和商家的名字，那些交易看起来像手工记的，也看不到买了什么
- 「待处理」里不再问是不是自己换汇
- **只有京东或美团账单里有的交易会重复。** 旧版本再收到微信、支付宝或银行的账单，会再记一次。重新更新后，下一次导入会自动改正
- 1.0.0 还不认识 1.2.0 带来的内容。**招商银行用 CSV 记过的日子会重复。** 1.0.0 再收到同样日子的邮件或 PDF，会再记一次，自动收取的也一样，以后更新了也还是重复的

## 下载哪一个

需要 macOS 13 或更新，或 64 位的 Windows 10 / 11。

- Mac（M 系列芯片）：`mac-arm64.dmg`
- Mac（Intel 芯片）：`mac-x64.dmg`
- Windows：`win-x64.exe`
- NAS 或 Docker：`compose.yaml`，见 [安装说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.zh-CN.md)

安装包没有签名，第一次打开时系统会提醒，做法见 [桌面版说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.zh-CN.md)。`SHA256SUMS` 是每个文件的校验值。

更新前先备份。数据保留在原来的位置。[备份里有什么](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.zh-CN.md)
