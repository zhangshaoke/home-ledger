<!-- Write here what changed in this version before publishing it, first in English, then in Chinese. 发布前在这里写这个版本改了什么，先英文，后中文。 -->

## What changed

- An AI tool that asks for the payments of the next 14 days is now told the whole 14 days. Before, the period ended with the last payment found. Amounts and payments were right.

## Which one to download

It needs macOS 13 or newer, or 64-bit Windows 10 / 11.

- Mac (M series chip): `mac-arm64.dmg`
- Mac (Intel chip): `mac-x64.dmg`
- Windows: `win-x64.exe`
- NAS or Docker: `compose.yaml`, see [how to install it](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.md)

The installers are not signed, so the system warns you at the first start. For what to do, see [Desktop app](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.md). `SHA256SUMS` has the checksum of each file.

Make a backup before you update. The data stays where it is. [What is in a backup](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.md)

## 改了什么

- AI 工具查询未来 14 天的付款时，现在会得到完整的 14 天范围。以前只到找到的最后一笔为止。金额和付款本来就是对的。

## 下载哪一个

需要 macOS 13 或更新，或 64 位的 Windows 10 / 11。

- Mac（M 系列芯片）：`mac-arm64.dmg`
- Mac（Intel 芯片）：`mac-x64.dmg`
- Windows：`win-x64.exe`
- NAS 或 Docker：`compose.yaml`，见 [安装说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/docker.zh-CN.md)

安装包没有签名，第一次打开时系统会提醒，做法见 [桌面版说明](https://github.com/zhangshaoke/home-ledger/blob/main/docs/desktop.zh-CN.md)。`SHA256SUMS` 是每个文件的校验值。

更新前先备份。数据保留在原来的位置。[备份里有什么](https://github.com/zhangshaoke/home-ledger/blob/main/docs/backup.zh-CN.md)
