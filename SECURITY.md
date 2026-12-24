# Security

[简体中文](SECURITY.zh-CN.md)

If you find a vulnerability, please [report it privately](https://github.com/zhangshaoke/home-ledger/security/advisories/new) and do not open a public issue. You need to be signed in to GitHub. Only the maintainers can see the report.

**Do not attach a real statement, database, backup or log, and no screenshot with real data.** Please explain the problem with invented data.

Please state the version, how you installed it, the steps to reproduce the problem and what somebody else could do with it. This is a personal project. We answer as soon as we can, but promise no time. Only the latest version gets fixes.

## When you use it

- Do not put the ledger on the public internet, and do not use port forwarding.
- When you open it with `http://` in your local network, the password and the content are not encrypted, and devices in the same network may intercept them. If you need encryption, see [HTTPS](docs/docker.md#https).
- The database, the original statements and the backups are not encrypted. Anybody who can read these files can see everything. Use the disk encryption of your system.
- Download only from [the download page of this project](https://github.com/zhangshaoke/home-ledger/releases). You can check the files with `SHA256SUMS`.
