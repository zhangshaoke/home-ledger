# 安全问题

[English](SECURITY.md)

发现漏洞时，请 [私下报告](https://github.com/zhangshaoke/home-ledger/security/advisories/new)，不要公开发 issue。需要登录 GitHub，只有维护者能看到。

**不要附上真实的账单、数据库、备份或日志，也不要附上带真实数据的截图。** 请用虚构的数据说明问题。

请写明版本、安装方式、重现步骤，以及别人能借此做到什么。这是个人项目，会尽快回复，但不承诺时间。只修复最新版本。

## 使用时请注意

- 不要把账本放到公网上，也不要做端口转发。
- 局域网里用 `http://` 打开时，密码和内容没有加密，同一网络里的设备可能截获。需要加密时见 [HTTPS](docs/docker.zh-CN.md#https)。
- 数据库、原始账单和备份没有加密。能读取这些文件的人就能看到全部内容，请使用系统的磁盘加密。
- 只从 [这个项目的下载页](https://github.com/zhangshaoke/home-ledger/releases) 下载，用 `SHA256SUMS` 可以核对文件。
