# 开发

[English](development.md)

需要 Node 22.23.2 和 pnpm 10.33.2。测试还需要 `openssl`。

```sh
git clone https://github.com/zhangshaoke/home-ledger.git
cd home-ledger
pnpm install --frozen-lockfile
export DATABASE_URL="file:$PWD/data/ledger.db" LEDGER_DATA_DIR="$PWD/data" LEDGER_WEB_DIST="$PWD/apps/web/dist"
mkdir -p data
pnpm --filter @ledger/api migrate
pnpm build
pnpm --filter @ledger/api start
```

打开 `http://localhost:3000` 设置密码。`data/` 不会提交到仓库。后台任务是另一个进程，在 `apps/api` 里用同样的环境变量执行 `node dist/worker.js`。

## 只看页面

不需要服务和数据库，使用虚构数据：

```sh
LEDGER_WEB_FIXTURES=1 pnpm --filter @ledger/web dev
```

连接本机的服务时执行 `pnpm --filter @ledger/web dev`，并给服务设置 `LEDGER_ORIGIN=http://localhost:5173`。

## 检查

```sh
pnpm typecheck
pnpm lint
pnpm build
pnpm test
pnpm test:scripts
```

`pnpm test` 会启动编译后的服务，所以要先 `pnpm build`。它使用临时数据库，不碰你的数据。

想用自己的账本核对复式记账和页面上的数字：`pnpm --filter @ledger/api check-books 文件`，文件用每天的备份。它只读取文件，只显示数量和种类，不显示金额和名字。

把 `BEAN_CHECK` 设成 [Beancount](https://github.com/beancount/beancount) 的 `bean-check` 程序路径，导出的测试也会用它检查，CI 就是这样做的。按 `scripts/beancount.txt` 装进一个 Python 虚拟环境即可。它不随软件发布。

用虚构账本和自己的 DeepSeek key 试「问账本」：`DEEPSEEK_API_KEY=… node apps/api/scripts/try-chat.mjs`。会产生少量费用。

## 桌面版

`apps/desktop` 有自己的依赖和锁文件，不在主工作区里。应用自带一个 Node 来运行服务，版本与 `.node-version` 相同。

```sh
pnpm build
cd apps/desktop
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm service
pnpm dist --mac --arm64
```

`pnpm service` 准备服务、页面和 Node，结果在 `resources`，安装包在 `release`。Windows 的安装包在 Windows 上用 `pnpm dist --win --x64` 生成。

`node scripts/smoke.mjs 应用里的程序` 从头到尾试用一次，使用临时数据，在自己的电脑上不显示窗口。手动运行时用环境变量 `LEDGER_DESKTOP_DATA` 指定另一个数据文件夹，不要用自己的账本测试。

`node scripts/update.mjs 旧版程序 新版程序` 把虚构的账本从已发布的版本更新过来，再退回去，和 `Update rehearsal` 工作流对镜像做的一样。

## 目录

| 目录 | 内容 |
|---|---|
| `apps/api` | 服务、数据库、账单解析、后台任务、MCP |
| `apps/web` | 页面，`dev/` 是虚构数据 |
| `apps/desktop` | Mac 和 Windows 应用 |
| `packages/shared` | 服务和页面共用的类型 |
| `deploy` | 镜像里的启动和维护命令 |
| `scripts` | 截图、许可清单、公开前的检查 |

账单的解析在 `apps/api/src/ingest`。一家新银行是 `apps/api/src/ingest/providers` 里的一个文件夹，[那里的说明](../apps/api/src/ingest/providers/README.md)（英文）写了需要知道的一切。不要放入任何真实文件。

## 数据库

结构在 `apps/api/prisma/schema.prisma`，每次改动增加一个 migration。已经发布的 migration 不再修改，只能向前。

## 截图

```sh
pnpm screenshots
```

需要安装 Chrome。它用虚构数据重新生成 `docs/images` 里的图片。

## 第三方许可

`scripts/notices.mjs` 收集随软件发布的全部许可，遇到与 MIT 不相容的就停止。`scripts/prune-modules.mjs` 去掉运行时不需要的包。CI 每次都会检查。
