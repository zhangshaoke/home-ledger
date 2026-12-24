import Database from 'better-sqlite3'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { InboxItem, Overview, TransactionsPage, TransactionView } from '@ledger/shared'
import { checkSchema, connect } from '../database'
import { deepSeekJob } from '../modules/settings/ai'
import { csv } from './fixtures.test-helper'
import { withImportLock } from './mailbox-import-lock'
import { cardRow, mail, section } from './parsers/cmb-credit.test-helper'
import { freePort } from '../port.test-helper'

jest.setTimeout(60_000)

const secret = 'synthetic-login-fixture'
const salt = Buffer.alloc(16, 1)
const children = new Set<ChildProcess>()
let data: string
let file: string

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'ledger-upgrade-'))
  file = join(data, 'ledger.db')
})
afterEach(async () => {
  for (const child of children) await stop(child)
  await rm(data, { recursive: true, force: true })
})
const migrate = () => execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + file } })
async function stop(child: ChildProcess) {
  children.delete(child)
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill()
  await once(child, 'exit')
}

async function start() {
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, ['dist/main.js'], { stdio: 'ignore', env: {
    ...process.env, DATABASE_URL: 'file:' + file, LEDGER_DATA_DIR: data, PORT: String(port), LEDGER_ORIGIN: origin,
    LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(secret, salt, 64).toString('hex')}`,
  } })
  children.add(child)
  const ready = (async () => {
    while (child.exitCode === null) {
      if (await fetch(origin + '/api/health').then(response => response.ok, () => false)) return true
      await delay(30)
    }
    return false
  })()
  return { child, origin, ready }
}

async function session(origin: string) {
  const response = await fetch(origin + '/api/login', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: secret }),
  })
  const headers = { origin, cookie: response.headers.get('set-cookie')!.split(';')[0] }
  return {
    get: async <T>(path: string): Promise<T> => {
      const reply = await fetch(origin + '/api' + path, { headers })
      expect(reply.ok).toBe(true)
      return reply.json()
    },
    upload: async (name: string, bytes: Buffer) => {
      const body = new FormData()
      body.set('file', new Blob([Uint8Array.from(bytes)]), name)
      const reply = await fetch(origin + '/api/imports/upload', { method: 'POST', headers, body })
      expect(await reply.json()).toMatchObject({ status: 'completed' })
    },
  }
}

function contents() {
  const db = new Database(file, { readonly: true })
  try {
    const tables = ['transactions', 'postings', 'match_decisions', 'classifications', 'transaction_annotations', 'owner_corrections',
      'category_rules', 'merchant_ai_decisions', 'startup_tasks', 'import_batches', 'observations']
    return Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]))
  } finally { db.close() }
}

// The dump was written by the version before the cards became accounts, from invented statements, including owner choices and an AI answer.
async function previousLedger() {
  const db = new Database(file)
  db.exec(await readFile(resolve('src/ingest/card-upgrade.test-helper.sql'), 'utf8'))
  db.pragma('journal_mode = WAL')
  db.close()
  migrate()
}

it('matches, links and classifies the rows of the previous version once', async () => {
  await previousLedger()
  const before = contents()
  expect(before.startup_tasks).toHaveLength(2)
  const requests: string[] = []
  const ai = async () => {
    const db = await connect('file:' + file)
    try {
      await checkSchema(db)
      await deepSeekJob(db, { baseUrl: 'https://deepseek.invalid', apiKey: 'fixture-deepseek-key' }, async (_, init) => {
        const labels: string[] = JSON.parse(JSON.parse(String(init!.body)).messages[1].content)
        requests.push(...labels)
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          results: labels.map((_, index) => ({ index, categoryId: 'food-2', unsure: false })) }) } }] })
      }).run()
    } finally { await db.$disconnect() }
  }
  await ai()
  expect(requests).toEqual([])

  // A failure at the last step leaves everything for the next start.
  const fault = (sql: string) => { const db = new Database(file); db.exec(sql); db.close() }
  fault("CREATE TRIGGER fault BEFORE DELETE ON startup_tasks BEGIN SELECT RAISE(ABORT, 'synthetic crash'); END")
  expect(await (await start()).ready).toBe(false)
  expect(contents()).toEqual(before)
  fault('DROP TRIGGER fault')

  // Startup waits for a running import, and two processes do the work only once.
  let first: Awaited<ReturnType<typeof start>>
  let second: Awaited<ReturnType<typeof start>>
  await withImportLock(data, async () => {
    first = await start()
    second = await start()
    await delay(1500)
    expect(first.child.exitCode).toBeNull()
    expect(contents()).toEqual(before)
  })
  expect(await Promise.all([first!.ready, second!.ready])).toEqual([true, true])
  await stop(second!.child)
  const after = contents()
  expect(after.startup_tasks).toEqual([])
  for (const table of ['transaction_annotations', 'owner_corrections', 'category_rules', 'observations']) {
    expect(after[table]).toEqual(before[table])
  }

  const api = await session(first!.origin)
  const { entries } = await api.get<TransactionsPage>('/transactions?pageSize=100')
  const find = (name: string, kind = 'expense') => entries.filter(entry => entry.counterparty === name && entry.kind === kind)
  const copies = (entry: TransactionView) => entry.mergedCopies.map(copy => copy.counterparty)
  expect(find('合成小店').map(copies)).toEqual([['支付宝-合成餐饮有限公司']])
  expect(find('合成小店', 'refund').map(copies)).toEqual([['支付宝-合成餐饮有限公司']])
  expect(find('合成便利').map(copies)).toEqual([['支付宝-合成零售有限公司'], ['支付宝-合成零售有限公司']])
  expect(find('合*').map(copies)).toEqual([['支付宝-合成某某百货经营部']])
  expect(find('合成名同店').map(copies)).toEqual([['支付宝-合成名同店']])
  expect(find('合成撤销店').map(copies)).toEqual([[]])
  expect(find('支付宝-合成撤销店')).toHaveLength(1)
  expect(find('合成确认店').map(copies).sort()).toEqual([[], ['支付宝-合成确认店']])
  expect(find('合成规则店')).toMatchObject([{ categoryId: 'shopping', categorySource: 'rule', mergedCopies: [{}] }])
  expect(find('合成备注店')).toMatchObject([{ categoryId: 'housing', categorySource: 'user', note: '合成备注', mergedCopies: [{}] }])
  expect(find('合成车行')).toMatchObject([{ categoryName: '用车' }])
  expect(find('余额宝', 'income')).toMatchObject([{ categoryName: '利息' }])
  expect(find('合成来源', 'income')).toMatchObject([{ categoryName: '其他', parentCategoryName: '其他收入' }])
  const rows = after.transactions as { id: string; parentId: string | null; reason: string | null }[]
  const stored = (entry: TransactionView) => rows.find(row => row.id === entry.id)!
  expect(stored(find('合成航空公司', 'refund')[0])).toMatchObject({ parentId: find('合成航空公司')[0].id, reason: null })
  expect(stored(find('合成手动公司', 'refund')[0])).toMatchObject({ parentId: find('合成名同店')[0].id, reason: null })
  expect(find('合成无源公司', 'refund')).toMatchObject([{ state: 'posted', reason: 'unlinked_refund' }])
  const inbox = await api.get<InboxItem[]>('/inbox')
  expect(inbox.filter(item => item.type === 'unresolved')).toEqual([])
  expect(inbox.filter(item => item.type === 'match').map(item => item.transactions.length)).toEqual([3])

  await ai()
  expect(requests).not.toContain('支付宝-合成某某百货经营部')

  // A later start changes nothing.
  await stop(first!.child)
  const settled = contents()
  const again = await start()
  expect(await again.ready).toBe(true)
  expect(contents()).toEqual(settled)
})

it('imports 1,400 wallet and 600 card rows and serves the inbox and overview quickly', async () => {
  migrate()
  const web = await start()
  expect(await web.ready).toBe(true)
  const api = await session(web.origin)
  const day = (i: number) => String(1 + i % 28).padStart(2, '0')
  const month = (i: number) => String(1 + i % 11).padStart(2, '0')
  const wallets = Array.from({ length: 1400 }, (_, i) => [`2026-${month(i)}-${day(i)} 12:00:00`, '服装鞋帽', `合成店铺${i % 90}`, '', '合成商品', '支出',
    (10 + i % 40).toFixed(2), i < 595 ? '招商银行信用卡(8848)' : '账户余额', '交易成功', String(10_000 + i), '', ''])
  const bills = Array.from({ length: 11 }, (_, m) => {
    const rows = Array.from({ length: 600 }, (_, i) => i).filter(i => i % 11 === m).map(i => cardRow({
      date: month(i) + day(i), name: i < 595 ? `支付宝-合成法人${i % 70}有限公司` : `合成直付公司${i}`, amount: '¥' + (10 + i % 40).toFixed(2),
    }))
    return mail(section(rows), `2026年${m + 1}月信用卡账单`)
  })
  const times: Record<string, number> = {}
  const timed = async <T>(name: string, run: () => Promise<T>) => {
    const from = performance.now()
    const result = await run()
    times[name] = Math.round(performance.now() - from)
    return result
  }
  await timed('wallet import', () => api.upload('wallet.csv', csv(wallets, { alipay: true })))
  await timed('11 card imports', async () => { for (const [i, bytes] of bills.entries()) await api.upload(`card-${i}.eml`, bytes) })
  const inbox = await timed('inbox', () => api.get<InboxItem[]>('/inbox'))
  await timed('overview', () => api.get<Overview>('/overview?month=2026-05'))
  console.info('1,400 wallet and 600 card rows (ms)', times)
  expect(contents().match_decisions).toHaveLength(595)
  expect(inbox.filter(item => item.type === 'match' || item.type === 'unresolved')).toEqual([])
  expect(times['11 card imports']).toBeLessThan(30_000)
  expect(times.inbox).toBeLessThan(1500)
  expect(times.overview).toBeLessThan(1500)
})
