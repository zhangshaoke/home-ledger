import Database from 'better-sqlite3'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { checkSchema, connect } from './database'
import { migrate } from './migrate'
import { freePort } from './port.test-helper'

jest.setTimeout(60_000)

let root: string
const children = new Set<ChildProcess>()
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'ledger-migrate-')) })
afterEach(async () => {
  for (const child of children) await stop(child)
  await rm(root, { recursive: true, force: true })
})

async function stop(child: ChildProcess) {
  children.delete(child)
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill()
  await once(child, 'exit')
}

const prisma = (file: string) => execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + file }, stdio: 'pipe' }).toString()
const schema = (file: string) => {
  const db = new Database(file, { readonly: true })
  try {
    return db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all()
      .map(item => JSON.stringify(item).replace(/\s+/g, ' '))
  } finally { db.close() }
}

it('builds the same schema and history as Prisma', async () => {
  const [own, reference] = [join(root, 'own.db'), join(root, 'prisma.db')]
  expect(migrate(own)).toHaveLength(26)
  expect(migrate(own)).toEqual([])
  prisma(reference)
  expect(schema(own)).toEqual(schema(reference))
  expect(prisma(own)).toContain('No pending migrations')
  expect(migrate(reference)).toEqual([])
})

it('updates the previous version while the worker has the database open', async () => {
  const file = join(root, 'ledger.db')
  const previous = new Database(file)
  previous.exec(await readFile(resolve('src/modules/categories/category-upgrade.test-helper.sql'), 'utf8'))
  previous.pragma('journal_mode = WAL')
  previous.close()
  const worker = await connect('file:' + file)
  try {
    expect(await worker.jobRun.count()).toBe(0)
    expect(migrate(file, undefined, 1000)).toEqual(['20261223090000_auto_category', '20261223100000_net_worth', '20261223110000_one_alipay', '20261223120000_money_advice', '20261223130000_private_names', '20261223140000_chat', '20261223150000_delete_transactions', '20261223160000_family_login', '20261223170000_hide_transactions', '20261223180000_daily_card_mail', '20261223190000_card_payments', '20261223200000_utilities', '20261223210000_mcp_write', '20261223220000_two_logins', '20261224100000_yuebao_name', '20261224120000_open_source', '20270101000000_loans'])
    await worker.jobRun.create({ data: { name: 'still-running', startedAt: new Date(), result: 'ok' } })
    await checkSchema(worker)
  } finally { await worker.$disconnect() }
})

it('leaves the database as it was when a migration fails', async () => {
  const file = join(root, 'ledger.db')
  migrate(file)
  const directory = join(root, 'migrations')
  await cp(resolve('prisma/migrations'), directory, { recursive: true })
  for (const [name, sql] of [['20991231000000_good', 'CREATE TABLE good (id TEXT);'], ['20991231000001_bad', 'CREATE TABLE bad (id TEXT); SELECT missing();']]) {
    await mkdir(join(directory, name))
    await writeFile(join(directory, name, 'migration.sql'), sql)
  }
  const before = schema(file)
  expect(() => migrate(file, directory)).toThrow('missing')
  expect(schema(file)).toEqual(before)
  expect(migrate(file)).toEqual([])
})

// The image runs on Linux. scripts/smoke.mjs of the desktop app does the same on Windows.
const unix = process.platform === 'win32' ? it.skip : it
unix('restarts web with the image command while the worker runs', async () => {
  const [port, health] = [await freePort(), await freePort()]
  const env = {
    ...process.env, DATABASE_URL: 'file:' + join(root, 'ledger.db'), LEDGER_DATA_DIR: root, PORT: String(port), LEDGER_ORIGIN: `http://127.0.0.1:${port}`,
    LEDGER_PASSWORD_HASH: `scrypt:${'01'.repeat(16)}:${'02'.repeat(64)}`, WEB_HEALTH_URL: `http://127.0.0.1:${port}/api/health`, LEDGER_WORKER_HEALTH_PORT: String(health), LEDGER_PETROL_PROVINCE: 'none',
  }
  const command = JSON.parse(/^CMD (.+)$/m.exec(await readFile(resolve('../../Dockerfile'), 'utf8'))![1]) as string[]
  const start = async (args: string[], url: string) => {
    const child = spawn(args[0], args.slice(1), { env, stdio: 'ignore' })
    children.add(child)
    const from = Date.now()
    while (child.exitCode === null && Date.now() - from < 20_000) {
      if (await fetch(url).then(response => response.ok, () => false)) return child
      await delay(50)
    }
    throw new Error(`Did not start: ${args.join(' ')}`)
  }
  let web = await start(command, env.WEB_HEALTH_URL)
  const worker = await start([process.execPath, 'dist/worker.js'], `http://127.0.0.1:${health}/health`)
  for (let i = 0; i < 2; i++) {
    await stop(web)
    web = await start(command, env.WEB_HEALTH_URL)
  }
  expect(worker.exitCode).toBeNull()
})
