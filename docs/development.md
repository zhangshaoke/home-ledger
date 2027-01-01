# Development

[简体中文](development.zh-CN.md)

You need Node 22.23.2 and pnpm 10.33.2. The tests also need `openssl`.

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

Open `http://localhost:3000` and set a password. `data/` is not committed to the repository. Background jobs are a separate process: run `node dist/worker.js` in `apps/api` with the same environment variables.

## Only the pages

This needs no service and no database, and uses invented data:

```sh
LEDGER_WEB_FIXTURES=1 pnpm --filter @ledger/web dev
```

To connect to the service on your computer, run `pnpm --filter @ledger/web dev` and set `LEDGER_ORIGIN=http://localhost:5173` for the service.

## Checks

```sh
pnpm typecheck
pnpm lint
pnpm build
pnpm test
pnpm test:scripts
```

`pnpm test` starts the compiled service, so run `pnpm build` first. It uses temporary databases and does not touch your data.

To compare the double entry of an own ledger with the figures on the page: `pnpm --filter @ledger/api check-books FILE`, where FILE is a daily backup. It only reads the file, and prints counts and kinds, no amounts or names.

The tests of the export also run [Beancount](https://github.com/beancount/beancount) when `BEAN_CHECK` is the path of its program `bean-check`, as CI does. Install what `scripts/beancount.txt` lists into a virtual environment of Python. It is never shipped.

To try 「问账本」 (Ask the ledger) with an invented ledger and your own DeepSeek key: `DEEPSEEK_API_KEY=… node apps/api/scripts/try-chat.mjs`. This costs a small amount.

## Desktop app

`apps/desktop` has its own dependencies and lockfile and is not part of the main workspace. The app brings its own Node to run the service, in the same version as `.node-version`.

```sh
pnpm build
cd apps/desktop
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm service
pnpm dist --mac --arm64
```

`pnpm service` prepares the service, the pages and Node in `resources`. The installers are in `release`. The installer for Windows is built on Windows with `pnpm dist --win --x64`.

`node scripts/smoke.mjs PROGRAM-INSIDE-THE-APP` tries everything once from beginning to end. It uses temporary data and shows no windows on your own computer. When you run the app by hand, use the environment variable `LEDGER_DESKTOP_DATA` to choose another data folder. Do not test with your own ledger.

`node scripts/update.mjs OLD-PROGRAM NEW-PROGRAM` updates invented books from a published version and goes back, as the `Update rehearsal` workflow does with the image.

## Folders

| Folder | Content |
|---|---|
| `apps/api` | Service, database, reading of statements, background jobs, MCP |
| `apps/web` | Pages, with invented data in `dev/` |
| `apps/desktop` | Mac and Windows app |
| `packages/shared` | Types used by both the service and the pages |
| `deploy` | Commands for start and maintenance in the image |
| `scripts` | Screenshots, list of licenses, checks before publishing |

The code that reads statements is in `apps/api/src/ingest`. A new bank is one folder in `apps/api/src/ingest/providers`, and [the guide there](../apps/api/src/ingest/providers/README.md) has everything it needs. Do not add any real file.

## Database

The structure is in `apps/api/prisma/schema.prisma`. Every change adds a migration. A migration that was published is never changed again, there is only a way forward.

## Screenshots

```sh
pnpm screenshots
```

This needs Chrome. It makes the pictures in `docs/images` again with invented data: whole pages for the guides, and the framed ones for the README.

## Third-party licenses

`scripts/notices.mjs` collects all licenses that are shipped with the software and stops if one is not compatible with MIT. `scripts/prune-modules.mjs` removes packages that are not needed at run time. CI checks this every time.
