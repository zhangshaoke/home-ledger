# Docker 和 NAS

[English](docker.md)

需要 Docker 和 Docker Compose v2。镜像支持 x86（amd64）和 ARM（arm64）。

## 安装

1. 在 NAS 的**本地磁盘**上新建一个文件夹，例如 `home-ledger`。
2. 把 [compose.yaml](https://github.com/zhangshaoke/home-ledger/releases/latest/download/compose.yaml) 放进去。
3. 在这个文件夹里执行：

   ```sh
   docker compose up -d --wait
   ```

4. 打开 `http://NAS 的地址:3000`，马上设置登录密码。在这之前，能打开页面的人都可以设置它。

用 NAS 的图形界面也可以：新建一个 Compose 项目，粘贴 `compose.yaml` 的内容并启动。

启动后有两个容器：`web` 是页面，`worker` 负责收邮件、更新价格和备份。两个都要运行。

数据保存在 Docker 的命名卷里，名称是「文件夹名_data」。**换一个文件夹名启动，会得到一个新的空账本**，原来的数据仍在旧的卷里。`docker compose down` 保留数据，`docker compose down -v` 会**删除全部数据**。

不要把数据卷改到 SMB、NFS、WebDAV 或同步盘上，数据库在那里可能损坏。

## 设置

不需要任何设置就能运行。要改时，在 `compose.yaml` 旁边新建 `.env` 文件，每行一项，再执行 `docker compose up -d --wait`。

| 名称 | 用途 | 默认 |
|---|---|---|
| `LEDGER_PORT` | 页面的端口 | `3000` |
| `LEDGER_ORIGIN` | 使用域名或 HTTPS 时的完整地址，见下文 | 空 |
| `LEDGER_SECURE_COOKIE` | 使用 HTTPS 时设为 `true` | `false` |
| `LEDGER_IMAGE` | 使用的镜像，可以固定版本 | `ghcr.io/zhangshaoke/home-ledger:latest` |
| `LEDGER_PETROL_PROVINCE` | 油价的省份，优先于页面上的选择；`none` 不读取 | 空 |
| `LEDGER_PASSWORD_HASH` | 登录密码的哈希，一般不需要。设置后以它为准，页面上不能修改密码 | 空 |
| `DEEPSEEK_API_KEY` | DeepSeek key，也可以在页面上填写 | 空 |
| `DEEPSEEK_MODEL`、`DEEPSEEK_CHAT_MODEL` | 分类和「问账本」使用的模型 | 见 `compose.yaml` |
| `LEDGER_IMAP_*`、`LEDGER_SMTP_*` | 收信和发信邮箱，见 [自动收账单](mailbox.zh-CN.md) | 空 |

`.env` 里可能有密码，请执行 `chmod 600 .env`，不要分享它。全部项目见 [.env.example](../.env.example)。

## 用什么地址打开

IP 地址、`localhost`、不带点的主机名（如 `http://nas:3000`）和 `.local` 名称可以直接使用。

只有两种情况需要设置 `LEDGER_ORIGIN`：**使用其他域名**，或者**通过 HTTPS 的反向代理**。内容是浏览器地址栏里的协议、名称和端口，例如 `https://ledger.example.com`。没有设置时，页面会显示「这个网址不能打开账本」，或者不能登录。设置后只能用这个地址登录和修改。

这样可以防止恶意网站借用你的浏览器访问账本。

## HTTPS

用 `http://` 打开时，密码和内容在网络里没有加密。需要加密时，在账本前面放一个提供 HTTPS 的反向代理，许多 NAS 自带这个功能，然后在 `.env` 写：

```text
LEDGER_ORIGIN=https://你的域名
LEDGER_SECURE_COOKIE=true
```

代理要保留 `Host`，或把请求转发到本机地址。

## 从外面访问

**不要做端口转发，也不要放到公网。** 可以用 Tailscale 这样的工具让自己的手机接入家里的网络。用 Tailscale 的 IP 地址可以直接打开；用它的域名或 Tailscale Serve 的 HTTPS 时，按上一节设置。

## 备份

每天 03:00（北京时间）自动备份数据库，保留最近 30 天。新备份检查通过后才删除旧的。**备份只有数据库**，不含原始账单、密码、授权码、key 和令牌，见 [备份里有什么](backup.zh-CN.md)。

立即备份，再把全部备份复制到当前文件夹：

```sh
docker compose exec -T worker ledger-maintenance backup
docker compose cp worker:/data/backups ./ledger-backups
```

请把它放到另一台设备上。里面是你的全部流水，没有加密。

想连原始账单、密码和 key 一起保存，就在停止时复制整个数据文件夹。谁拿到这份副本，谁就能使用你的邮箱授权码和 key，请特别小心保管：

```sh
docker compose stop
docker compose cp web:/data ./ledger-data
docker compose up -d --wait
```

## 更新

```sh
docker compose exec -T worker ledger-maintenance backup
docker compose pull
docker compose stop worker
docker compose up -d --wait
```

先停止 `worker`，旧版本就不会在升级时处理数据。更新后的第一次启动可能多花一些时间。用 `docker compose ps` 确认两个容器都是 healthy。

想自己决定何时换版本，在 `.env` 里写 `LEDGER_IMAGE=ghcr.io/zhangshaoke/home-ledger:1.0.0`。

新版本改过的数据库不能给旧版本使用。要退回旧版本，先恢复更新前的备份，再改回旧的镜像。

## 恢复

```sh
docker compose stop
docker compose run --rm --no-deps --entrypoint ledger-maintenance worker restore /data/backups/文件名.db
docker compose up -d --wait
```

`docker compose run --rm --no-deps --entrypoint ls worker /data/backups` 列出已有的备份。两个容器还在运行时，恢复会停下，不做任何改动。恢复前会检查备份，原来的数据库改名为 `ledger.db.replaced-…` 留在数据卷里。登录密码不变。

在新设备上恢复：先按上面安装并启动一次，设置密码，再把备份放进去。

```sh
docker compose cp ./ledger-backups/文件名.db worker:/data/backup-to-restore.db
docker compose stop
docker compose run --rm --no-deps --user root --entrypoint chown worker node:node /data/backup-to-restore.db
docker compose run --rm --no-deps --entrypoint ledger-maintenance worker restore /data/backup-to-restore.db
docker compose up -d --wait
```

然后按 [要重新填写的内容](backup.zh-CN.md#在另一台电脑上恢复后) 逐项检查。

## 忘记密码

密码不能找回，只能重设。账本的数据不受影响。

```sh
docker compose exec -T web rm /data/secrets/owner-password
docker compose restart web
```

然后马上打开页面，设置新密码。在这之前，能打开页面的人都可以设置它。

使用 `LEDGER_PASSWORD_HASH` 时，要换成新密码的哈希。下面的命令在输入时不显示密码（zsh 或 bash），结果写进 `.env`，再执行 `docker compose up -d --wait`：

```sh
read -rs ledger_password
printf '%s' "$ledger_password" | docker compose run --rm --no-deps -T --entrypoint node web scripts/password.cjs
unset ledger_password
```

## 从源码构建

```sh
git clone https://github.com/zhangshaoke/home-ledger.git
cd home-ledger
docker compose -f compose.yaml -f compose.build.yaml up -d --build --wait
```

`compose.yaml` 单独使用时下载已发布的镜像，加上 `compose.build.yaml` 才从源码构建。之后的每条 `docker compose` 命令也要带上这两个文件。

## 出问题时

```sh
docker compose ps
docker compose logs --tail 100 web worker
```

日志可能含有个人信息。发到 issue 前请先读一遍，并换成虚构的内容。
