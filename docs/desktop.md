# Desktop app (Mac and Windows)

[简体中文](desktop.zh-CN.md)

The desktop app installs the ledger as an ordinary application, without Docker. Only this computer can open it. Phones and other computers cannot reach it. If your family should see it on their phones, use [Docker](docker.md).

| System | Needs | Download |
|---|---|---|
| Mac with M series chip | macOS 13 or newer | `mac-arm64.dmg` |
| Mac with Intel chip | macOS 13 or newer | `mac-x64.dmg` |
| Windows, 64-bit | Windows 10 or 11 | `win-x64.exe` |

The installers are not signed, because signing needs a paid developer account. That is why the system warns you. Download only from the [download page](https://github.com/zhangshaoke/home-ledger/releases). The steps below follow the documentation of the systems. The wording can differ a little between versions.

## First start on a Mac

1. Open the dmg, drag 「家庭账本」 (Home Ledger) into Applications, and open it from Applications.
2. The system says that it cannot verify whether the app contains malware. Click Done. **Do not click Move to Trash.**
3. Open System Settings → Privacy & Security and scroll down to Security. In the line about 「家庭账本」 (Home Ledger), click Open Anyway.
4. Confirm once more. The system may ask for the password of your Mac or for Touch ID.

After that you can open it directly. After installing a new version, you may have to allow it once more. On macOS 15 and later, right-clicking and choosing Open does not skip these steps.

Apple's explanation: [Safely open apps on your Mac](https://support.apple.com/en-us/102445). A Mac managed by a company or school may not allow this.

## First start on Windows

1. The browser may warn that this file is not commonly downloaded. Choose to keep it.
2. Double-click the installer. When you see "Windows protected your PC", click More info and then Run anyway. The publisher is shown as unknown.
3. The installation asks no questions and needs no administrator rights. The ledger opens by itself afterwards.

**Smart App Control**: Windows 11 with this feature switched on blocks apps without a signature, and you cannot allow just one app, see [Microsoft's explanation](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions) (in English). We do not recommend switching it off for the ledger. Use [Docker](docker.md) instead.

## Check the downloaded file

`SHA256SUMS` on the download page lists the checksum of each file. On a Mac, run `shasum -a 256 FILENAME` in Terminal. On Windows, run `certutil -hashfile FILENAME SHA256`. The result should be the same.

## Use

When you open it for the first time, set a login password of at least 8 characters. You can leave the province empty.

After you close the window, the ledger keeps running to collect statements, update prices and make backups. Its icon is in the menu bar at the top right of the screen (Mac) or at the bottom right of the taskbar (Windows). Its menu has:

- 「**打开家庭账本**」 (Open Home Ledger), 「**在浏览器打开**」 (Open in the browser)
- 「**立即备份**」 (Back up now), 「**从备份恢复…**」 (Restore from a backup…)
- 「**打开数据文件夹**」 (Open the data folder)
- 「**开机时启动**」 (Start with the computer), off by default
- 「**忘记密码…**」 (Forgot password…): deletes the old login password, and you set a new one the next time you open it. Records, mailbox and other settings do not change
- 「**关于**」 (About): shows the version, where the data is and the download page
- 「**退出**」 (Quit): ends all background work

While the computer is off or asleep, or the ledger is not running, it collects no mail and makes no backups. When it runs again, it catches up on missed backups and price updates.

The address of the page is `http://127.0.0.1:3690`, and only this computer can open it. If another program uses 3690, the next free port is used, and the ledger keeps this new port from then on.

## Where the data is

| System | Folder |
|---|---|
| Mac | `~/Library/Application Support/Home Ledger` |
| Windows | `%APPDATA%\Home Ledger` |

- `data`: the database `ledger.db`, original statements in `originals`, passwords and keys in `secrets`, backups in `backups`. 「打开数据文件夹」 (Open the data folder) in the menu opens this one.
- `logs/ledger.log`: the log.
- `settings.json`: the port and other settings.

Do not move or change these files while the ledger is running, and do not put the folder into a synced drive.

## Backup and restore

A backup is made every day at 3 in the morning and kept for 30 days. After a new version is installed, a backup is made first if the database has to change. If that backup fails, it stops and does not change the ledger.

The backups are in `data/backups`. Copy them regularly to an external disk or another device. **A backup holds the database only**, without original statements, passwords, authorization code, keys and tokens. Before you change computers, read [What is in a backup](backup.md).

「从备份恢复…」 (Restore from a backup…) first checks the file you chose and then replaces the current ledger. The previous database is renamed and stays in the data folder. The login password does not change.

## Update

There is no automatic update. 「关于」 (About) in the menu can open the download page.

- **Windows**: just run the new installer. You do not need to quit first. It ends the running ledger and replaces it with the new version.
- **Mac**: first choose 「退出」 (Quit) in the menu of the menu bar icon. Then drag the new 「家庭账本」 (Home Ledger) into Applications and choose to replace the old one.

The data is stored apart from the program and is kept. A database changed by a new version can no longer be opened with an old version. Before such a change the app makes a backup by itself, in `data/backups`.

To go back to an old version:

1. Install the old version over the new one. It says 「账本没能启动」 (The ledger could not start), and your data is left alone.
2. Click 「从备份恢复」 (Restore from a backup) there and choose the backup from the time of the update. Every start of another version can add a backup, so look at the time of the file. If you chose a later one, the message comes again, and you can choose another.

What you entered after that backup is not in it. Backups are deleted after 30 days, so copy this one to another place if you may want it later.

## Uninstall

- **Windows**: uninstall it in Settings → Apps.
- **Mac**: first switch off 「开机时启动」 (Start with the computer) in the menu, then choose 「退出」 (Quit), and then move the app to the Trash.

**The data is kept**, and you can continue with it after installing again. To remove it completely, delete the `Home Ledger` folder above yourself. This cannot be undone.

## If something goes wrong

If the ledger cannot start, the window explains why and can open the log. The log may contain personal information. Read it before you post it in an issue, and replace real content with invented content.
