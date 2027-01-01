<!-- Write here what changed in this version before publishing it, first in English, then in Chinese. 发布前在这里写这个版本改了什么，先英文，后中文。 -->

## What changed since 1.3.0

If you update from an older version, you also get everything that [1.3.0](https://github.com/zhangshaoke/home-ledger/releases/tag/v1.3.0) and [1.2.0](https://github.com/zhangshaoke/home-ledger/releases/tag/v1.2.0) brought.

**The figures now come from double entry.** For every payment the ledger writes down where the money came from and where it went. Income, spending, balances and net worth on the pages are read from that. The old way of calculating is still there: at the start, after each import and every night both are worked out and compared. Your figures stay the same. What is new is that the change of your net worth names more of its parts, and the list of payments shows from where to where the money went.

**There is a way back to the old figures.** Under 「设置 → 记账核对」 (Settings → Check of the books), click 「改回以前的算法」 (Back to the old way). You can change it at any time. Nothing in your books is lost. While the old way is on, loans are not shown.

**Loans.** You can record a mortgage or another loan as a debt, so that your net worth also contains what you still owe. Click 「记贷款」 (Record a loan) on the page 「账户」 (Accounts) and type the remaining principal from the app of your bank. The ledger finds the instalments and estimates how much of each was principal, for equal instalments and for equal principal. Before you save, you see every figure that changes. If a file of 京东 later shows a payment of the loan as a repayment of 白条, the ledger keeps your answer and asks you. Without a loan nothing changes. [More about loans](https://github.com/zhangshaoke/home-ledger/blob/main/docs/features.md#loans)

**Export.** Under 「设置 → 导出账本」 (Settings → Export) you can save all entries as a text file that Beancount and Fava open. Names and amounts are not encrypted in it, so keep it safe. It is no backup and cannot be imported again.

If you connected an AI tool, let it install the ledger skill again. The ledger tells it when its skill is too old.

## If you want to go back

**This version changes the structure of the database: it adds tables for loans. An older version cannot open the ledger afterwards.** It does not start, and it leaves your data alone. You need a backup from before the update:

- **Desktop app:** it makes this backup by itself when you start the new version for the first time. [How to go back](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.md#update)
- **NAS or Docker:** nothing makes it for you. Run the first command under [Update](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.md#update) before you update

The ledger is then exactly as it was before the update. What you imported or changed since then is not in it, so you have to do that again. Backups are deleted after 30 days. Copy this one to another place if you may want it later.

If only the figures bother you, you do not need an older version. Use the switch above.

## Which one to download

It needs macOS 13 or newer, or 64-bit Windows 10 / 11.

- Mac (M series chip): `mac-arm64.dmg`
- Mac (Intel chip): `mac-x64.dmg`
- Windows: `win-x64.exe`
- NAS or Docker: `compose.yaml`, see [how to install it](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.md)

The installers are not signed, so the system warns you at the first start. For what to do, see [Desktop app](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.md). `SHA256SUMS` has the checksum of each file.

Make a backup before you update. The data stays where it is. [What is in a backup](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.md)

## 1.3.0 之后改了什么

从更早的版本直接更新时，[1.3.0](https://github.com/zhangshaoke/home-ledger/releases/tag/v1.3.0) 和 [1.2.0](https://github.com/zhangshaoke/home-ledger/releases/tag/v1.2.0) 的内容也都包含在内。

**页面上的数字改为来自复式记账。** 每笔钱都记下从哪里来、到哪里去，收入、支出、余额和净资产都从这里读。以前的算法还在：启动时、每次导入后和每天夜里，两种算法各算一遍再比较。你的数字不变。新的地方是：净资产的变动会写明更多原因，流水里能看到钱从哪里到哪里。

**可以改回以前的算法。** 在「设置 → 记账核对」里点「改回以前的算法」，随时可以换，账本里的内容不会丢。用以前的算法时，不显示贷款。

**贷款。** 可以把房贷或别的贷款记成欠款，净资产里就有还没还的钱。在「账户」页点「记贷款」，填银行 App 里的剩余本金。账本会找出每月的还款，估算其中多少是本金，等额本息和等额本金都可以。保存前会列出每个会变的数字。你说过是还贷款的一笔，后来京东的账单里写着是还白条时，先按你的回答记，再问你是哪一种。不记贷款，就什么都不变。[贷款说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/features.zh-CN.md#贷款)

**导出账本。** 在「设置 → 导出账本」可以把全部账目存成一个文件，用 Beancount 和 Fava 打开。里面的名字和金额没有加密，请放在安全的地方。它不能代替备份，也不能再导回来。

连接了 AI 工具的话，请让它重新装一次账本技能。技能太旧时，账本也会告诉它。

## 想退回旧版本

**这个版本改了数据库的结构，加了放贷款的表。更新之后，旧版本打不开这个账本。** 它不会启动，也不会动你的数据。要退回，需要更新之前的备份：

- **桌面版**：第一次打开新版本时会自动备份。[怎样退回](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.zh-CN.md#更新)
- **NAS 或 Docker**：不会自动备份。更新前请先运行 [更新](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.zh-CN.md#更新) 里的第一条命令

恢复后，账本和更新前完全一样。更新之后导入和修改的内容不在里面，要重新做一遍。备份只保留 30 天，以后可能要用的话，请复制一份到别处。

如果只是觉得数字不对，不用退回旧版本，用上面的开关就行。

## 下载哪一个

需要 macOS 13 或更新，或 64 位的 Windows 10 / 11。

- Mac（M 系列芯片）：`mac-arm64.dmg`
- Mac（Intel 芯片）：`mac-x64.dmg`
- Windows：`win-x64.exe`
- NAS 或 Docker：`compose.yaml`，见 [安装说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.zh-CN.md)

安装包没有签名，第一次打开时系统会提醒，做法见 [桌面版说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.zh-CN.md)。`SHA256SUMS` 是每个文件的校验值。

更新前先备份。数据保留在原来的位置。[备份里有什么](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.zh-CN.md)
