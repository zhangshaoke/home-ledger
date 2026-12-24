<!-- Write here what changed in this version before publishing it, first in English, then in Chinese. 发布前在这里写这个版本改了什么，先英文，后中文。 -->

## What it can do

This is the first version.

- Reads statements of WeChat, Alipay, China Merchants Bank and China Guangfa Bank, uploaded or collected from your mailbox
- Counts the same purchase once, leaves transfers and repayments out of spending, and sorts by itself
- Shows income, spending, what is left and net worth by month, quarter and year, and two people can share one ledger
- Updates the prices of funds and stocks by itself, and estimates electricity, water, gas, phone and petrol
- Your family can look at it with a password of their own, without changing anything
- Your data is on your own device and backed up every day. AI is off by default, and it works without AI
- Can be installed on Mac, Windows and with Docker

## Which one to download

It needs macOS 13 or newer, or 64-bit Windows 10 / 11.

- Mac (M series chip): `mac-arm64.dmg`
- Mac (Intel chip): `mac-x64.dmg`
- Windows: `win-x64.exe`
- NAS or Docker: `compose.yaml`, see [how to install it](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.md)

The installers are not signed, so the system warns you at the first start. For what to do, see [Desktop app](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.md). `SHA256SUMS` has the checksum of each file.

Make a backup before you update. The data stays where it is. [What is in a backup](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.md)

## 它能做什么

这是第一个版本。

- 读取微信、支付宝、招商银行和广发银行的账单，可以上传，也可以从邮箱自动收取
- 同一笔消费只算一次，转账和还款不算支出，自动分类
- 按月、季、年看收入、支出、结余和净资产，两个人可以合用一本账
- 基金和股票的价格自动更新，推算电费、水费、燃气费、话费和加油费
- 家人可以用单独的密码查看，只能看，不能改
- 数据在自己的设备上，每天自动备份。AI 默认关闭，没有 AI 也能用
- Mac、Windows 和 Docker 都可以安装

## 下载哪一个

需要 macOS 13 或更新，或 64 位的 Windows 10 / 11。

- Mac（M 系列芯片）：`mac-arm64.dmg`
- Mac（Intel 芯片）：`mac-x64.dmg`
- Windows：`win-x64.exe`
- NAS 或 Docker：`compose.yaml`，见 [安装说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.zh-CN.md)

安装包没有签名，第一次打开时系统会提醒，做法见 [桌面版说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.zh-CN.md)。`SHA256SUMS` 是每个文件的校验值。

更新前先备份。数据保留在原来的位置。[备份里有什么](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.zh-CN.md)
