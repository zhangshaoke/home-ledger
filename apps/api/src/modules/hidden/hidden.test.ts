import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { AccountDetail, AccountsOverview, Advice, BooksCheck, CategoryDetail, CategorySummary, InboxItem, ImportBatch, Investments, McpToken, Overview, Recurring, Rule, TransactionHiding, TransactionsPage } from '@ledger/shared'
import Database from 'better-sqlite3'
import { spawn, type ChildProcess } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { cp, copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { clockAt } from '../../clock.test-helper'
import { connect } from '../../database'
import { forFamily } from '../../family'
import { csv, row } from '../../ingest/fixtures.test-helper'
import { cardRow, mail, section } from '../../ingest/parsers/cmb-credit.test-helper'
import { migrate } from '../../migrate'
import { freePort } from '../../port.test-helper'
import { calls as toolCalls, fakeDeepSeek, says } from '../chat/deepseek.test-helper'
import { readBack } from '../export/beancount.test-helper'
import { shiftDay } from '../investments/dates'
import { monthOffset, shanghaiToday } from '../metrics/metrics.service'
import { csvBytes } from '../../ingest/providers/sample.test-helper'
import { dropTwoLogins } from '../../ingest/two-logins.test-helper'

// It reads every page again and again, which takes more than 90 seconds on the Windows machines of GitHub.
jest.setTimeout(240_000)

const secret = 'synthetic-login-fixture'
const fund = '合成甲混合A'
let root: string
let data: string
let logs: string
let child: ChildProcess | undefined
let origin: string
let cookie: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-hide-'))
  migrate(join(root, 'seed.db'))
  const db = await connect(`file:${root}/seed.db`)
  try {
    await db.fundLookup.create({ data: { name: fund, status: 'matched', code: '900001', type: '混合型-偏股', checkedAt: new Date() } })
    const { id: securityId } = await db.security.create({ data: { market: 'fund', code: '900001', name: fund, type: 'mixed', navFrom: '2025-11-03', navTo: '2026-04-30', purchaseFee: 1500 } })
    const prices = []
    for (let date = '2025-11-03'; date <= '2026-04-30'; date = shiftDay(date, 1)) if (![0, 6].includes(new Date(date).getUTCDay())) prices.push({ securityId, date, price: BigInt(10_000 + prices.length * 10) })
    await db.dailyPrice.createMany({ data: prices })
  } finally { await db.$disconnect() }
})
beforeEach(async () => {
  ofHousehold = []
  logs = ''
  data = await mkdtemp(join(root, 'case-'))
  await copyFile(join(root, 'seed.db'), join(data, 'ledger.db'))
})
afterEach(async () => {
  await stop()
  expect(logs).toBe('')
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  child.kill()
  await once(child, 'exit')
}
async function start(env: Record<string, string> = {}) {
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  const salt = Buffer.alloc(16, 1)
  child = spawn(process.execPath, ['dist/main.js'], { env: { ...process.env, DEEPSEEK_API_KEY: '', DATABASE_URL: `file:${data}/ledger.db`, LEDGER_DATA_DIR: data, PORT: String(port), LEDGER_ORIGIN: origin, ...env,
    LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(secret, salt, 64).toString('hex')}` } })
  for (const stream of [child.stderr!, child.stdout!]) stream.on('data', bytes => { logs += bytes })
  for (let i = 0; !(await fetch(origin + '/api/health').then(response => response.ok, () => false)); i++) {
    if (i > 600 || child.exitCode !== null) throw new Error('Test API did not start: ' + logs)
    await new Promise(done => setTimeout(done, 30))
  }
  const response = await fetch(origin + '/api/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: secret }) })
  cookie = response.headers.get('set-cookie')!.split(';')[0]
}
const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => fetch(origin + '/api' + path, { method,
  headers: { cookie, origin, ...(body !== undefined && !(body instanceof FormData) && { 'content-type': 'application/json' }), ...headers },
  body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body) })
async function api<T>(path: string, method?: string, body?: unknown): Promise<T> {
  const response = await send(path, method, body)
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}
async function upload(name: string, bytes: Buffer) {
  const body = new FormData()
  body.set('file', new Blob([Uint8Array.from(bytes)]), name)
  expect(await api('/imports/upload', 'POST', body)).toMatchObject({ status: 'completed', error: null })
}

const fundRow = (id: string, at: string, amount: string, label: string) => [at, '投资理财', label, '', `蚂蚁财富-${fund}-买入`, '不计收支', amount, '余额宝', '交易成功', id.padStart(28, '0'), '', '']
const rows = [
  row({ id: 'first', label: '合成早餐', detail: '包子', amount: '5.00', method: '零钱', date: '2026-01-02 08:00:00' }),
  row({ id: 'plain', label: '合成独行店', detail: '咖啡豆', amount: '77.31', method: '零钱', date: '2026-02-14 07:31:00' }),
  row({ id: 'merged', label: '合成双份店', amount: '100.00' }),
  row({ id: 'purchase', ref: 'order-9', label: '合成商场', amount: '50', status: '已全额退款', method: '零钱' }),
  row({ id: 'refund', kind: '商户消费-退款', ref: 'order-9', label: '合成商场', amount: '50', direction: '收入', status: '已退回零钱', date: '2026-02-03 20:00:00', method: '零钱' }),
  row({ id: 'cash-out', label: '合成提现通道', kind: '零钱提现', amount: '200', method: '某银行', direction: '/', status: '提现已到账', fee: '服务费¥0.20', date: '2026-01-25 10:00:00' }),
  row({ id: 'repay', label: '合成还款通道', date: '2026-01-31 18:00:00', kind: '信用卡还款', method: '招商银行储蓄卡(5500)', status: '还款成功', direction: '/', amount: '310.00' }),
  row({ id: 'salary', label: '示例科技有限公司', direction: '收入', detail: '工资', amount: '9000.00', method: '/', status: '已存入零钱', date: '2026-01-10 10:00:00' }),
  row({ id: 'open', label: '合成无名处', detail: '甲乙', amount: '61', status: '对方未收款', method: '零钱', date: '2026-02-05 10:00:00' }),
  row({ id: 'unknown', label: '合成戊己庚', detail: '戊己', amount: '41', method: '零钱', date: '2026-02-06 10:00:00' }),
  row({ id: 'loan', label: '合成房贷通道', detail: '还本金', amount: '88.13', method: '零钱', date: '2026-02-08 10:00:00' }),
  row({ id: 'last', label: '合成早餐', detail: '豆浆', amount: '6.00', method: '零钱', date: '2026-02-27 08:00:00' }),
]
const wallet = (exportAt = '2026-03-01 12:00:00', ...more: string[][]) => csv([...rows, ...more], { exportAt })
const statement = (title = '2026年2月信用卡账单') => mail(section([cardRow({ name: '合成双份店' }), cardRow({ date: '', posted: '0201', name: '网上还款', amount: '¥-310.00' })])
  + section([cardRow({ date: '0210', name: 'SYNTH ABROAD', amount: '$14.03' })], 'USD'), title)

/** The same card in another format, which does not have the repayment. */
const otherFormat = csvBytes([['招商银行信用卡对账单（个人消费卡账户 2026年02月）'], ['交易日', '记账日', '交易摘要', '人民币金额', '卡号末四位', '交易地金额'],
  ...[['01/20', '01/21', '合成旧店', '1.00'], ['01/23', '01/23', '合成双份店', '100.00'], ['02/19', '02/20', '合成新店', '1.00']].map(cells => [...cells, '8848', cells[3]])])

/** What is hidden, how to find it, and what must not be readable afterwards. */
const kinds: Record<string, { find: string; copies?: number; along?: number; words?: string[] }> = {
  plain: { find: '合成独行店' }, merged: { find: '合成双份店', copies: 1 }, refunded: { find: '合成商场', along: 1 }, transfer: { find: '合成提现通道', along: 1 },
  repayment: { find: '合成还款通道', copies: 1, words: ['网上还款'] }, income: { find: '示例科技有限公司' }, fund: { find: '合成基金直销' }, foreign: { find: 'SYNTH ABROAD' },
  unsettled: { find: '合成无名处' }, principal: { find: '合成房贷通道' }, uncategorized: { find: '合成戊己庚' },
}
async function household() {
  await start()
  await upload('wechat.csv', wallet())
  await upload('card.eml', statement())
  await upload('card.csv', otherFormat)
  await upload('alipay.csv', csv([fundRow('1', '2026-01-14 10:00:00', '500.00', '合成基金直销'), fundRow('2', '2026-02-10 10:00:00', '300.00', '合成基金代销')], { alipay: true, exportAt: '2026-03-01 12:00:00' }))
  await api('/accounts/wechat-balance/snapshots', 'POST', { date: '2026-01-15', balanceCents: 900_000 })
  await api(`/transactions/${(await find('合成房贷通道')).id}`, 'PATCH', { categoryId: 'transfer-3' })
  ofHousehold = [['explain_balance', { account: '微信零钱', date: '2026-02-28', months: 2 }], ['explain_balance', { account: 'bank:招商银行:8848', date: '2026-02-28' }], ['get_transaction', { id: (await find('合成早餐')).id }]]
}

const months = ['2026-01', '2026-02', '2026-03']
const all = (query = '') => api<TransactionsPage>('/transactions?pageSize=100' + query)
const hiddenRows = (query = '') => api<TransactionsPage>('/hidden-transactions?pageSize=100' + query)
const hide = (id: string, merchant = false) => api(`/hidden-transactions/${id}`, 'POST', { action: 'hide', merchant })
const show = (id: string, merchant = false) => api(`/hidden-transactions/${id}`, 'POST', { action: 'show', merchant })
const describeRow = (id: string) => api<TransactionHiding>(`/hidden-transactions/${id}`)
async function find(name: string, kind?: string) {
  const [found] = (await all()).entries.filter(row => row.counterparty === name && (kind ? row.kind === kind : row.kind !== 'refund' && row.kind !== 'fee'))
  expect([name, Boolean(found)]).toEqual([name, true])
  return found
}

/** Every normal GET route with every month, account, category, kind and holding. */
async function pages(more: string[] = []) {
  const { groups } = await api<AccountsOverview>('/accounts?month=2026-03')
  const { funds, stocks } = await api<Investments>('/investments?month=2026-03')
  const visible = (await all()).entries
  const imports = await api<ImportBatch[]>('/imports')
  const paths = ['/health', '/imports', '/imports/daily', '/categories', '/transactions?pageSize=100', '/transactions?category=none', '/transactions?category=guessed', '/inbox', '/recurring', '/utilities', '/advice', '/loans/new',
    '/settings', '/settings/family', '/settings/mailbox', '/settings/mcp', '/settings/mcp/changes', '/settings/ai-progress', '/settings/books', '/overview?period=month&month=' + shanghaiToday().slice(0, 7), '/transactions?q=' + encodeURIComponent('合成'), ...more,
    ...imports.flatMap(({ id, coverage }) => coverage.flatMap(({ hash, overlap }) => overlap ? [`/imports/${id}/replacement/${hash}`] : [])),
    ...visible.filter(row => !['fee', 'income'].includes(row.kind)).map(row => `/transactions/${row.id}/merge-candidates`), ...[...funds, ...stocks].map(item => `/holdings/${encodeURIComponent(item.id)}/trades`),
    ...months.flatMap(month => [
      ...['month', 'quarter', 'year'].map(period => `/overview?period=${period}&month=${month}`), `/accounts?month=${month}`, `/investments?month=${month}`, `/rules?month=${month}`,
      ...['expense', 'income', 'transfer'].map(kind => `/categories/summary?month=${month}&kind=${kind}`), ...['food', 'shopping', 'other-income', 'transfer-3'].map(id => `/categories/${id}?month=${month}`),
      ...groups.flatMap(group => group.accounts.flatMap(({ id }) => [`/accounts/${encodeURIComponent(id)}?month=${month}`, `/transactions?month=${month}&account=${encodeURIComponent(id)}`])),
    ])]
  const result: Record<string, unknown> = {}
  // A token notes its use once a minute, which a slow computer reaches. Each start compares the books again.
  for (const path of new Set(paths)) result[path] = JSON.parse(JSON.stringify(await api(path)), (key, value) => ['lastUsedAt', 'checkedAt'].includes(key) ? undefined : value)
  return result
}

/** Lists of rows and their lengths. Everything else must not change. */
const lists = new Set(['entries', 'entryCount', 'recent', 'transactionCount', 'count', 'upcoming', 'inboxCount', 'highlight', 'updatedAt', 'accounts', 'monthHits', 'rules',
  'transactions', 'total_rows', 'pages', 'largest_payments', 'rows', 'last_change', 'open_questions', 'trades', 'trade_count', 'charges', 'recorded', 'seen_in_statements', 'due_in_14_days', 'fundInTransit', 'questions', 'list', 'rows_in_other_currencies'])
function figures(answers: Record<string, unknown>) {
  const kept = Object.entries(answers).filter(([path]) => !/^\/(inbox|transactions|holdings|recurring|rules|settings\/(ai-progress|books)|imports\/\w+\/replacement)/.test(path))
  return JSON.parse(JSON.stringify(Object.fromEntries(kept), function (key, value) {
    if (key === 'accounts' && Array.isArray(value)) return value.map(account => ({ ...account, updatedAt: null, last_change: null }))
    if (key === 'total' && typeof value === 'number' && ('entries' in this || 'questions' in this)) return undefined
    // The days of the visible questions.
    if (key === 'period' && 'questions' in this) return undefined
    if (key === 'detail' && typeof value === 'string') return value.replace(/^(\d+|Some)(?= (spending|income) rows)/, 'N')
    // How many rows are open is said without the hidden ones.
    if (key === 'text' && typeof value === 'string' && /^\d+ 笔/.test(value)) return value.replace(/^\d+/, 'N')
    return lists.has(key) ? undefined : value
  }))
}

/** Calls about one account or a payment that stays visible, which need the household. */
let ofHousehold: [string, Record<string, unknown>][] = []
const calls = (words: string[]): [string, Record<string, unknown>][] => [
  ['list_transactions', { page_size: 100 }], ...months.map((month): [string, Record<string, unknown>] => ['list_transactions', { month }]), ...words.map((search): [string, Record<string, unknown>] => ['list_transactions', { search }]),
  ['list_transactions', { category: 'unclassified' }], ['get_spending', { month: '2026-03', months: 3 }], ['get_spending', { month: '2026-03', months: 3, kind: 'income' }], ['get_spending', { month: '2026-02', months: 2, category: '餐饮' }],
  ['get_overview', { month: '2026-02' }], ['get_overview', { month: '2026-02', period: 'year' }], ['list_accounts', { month: '2026-02' }], ['list_accounts', {}], ['get_net_worth_history', { months: 12 }],
  ['get_investments', { month: '2026-02', include_trades: true }], ['list_recurring', {}], ['get_utilities', {}], ['get_findings', {}], ['get_data_status', {}],
  ['list_card_bills', {}], ['get_coverage', {}],
  ['list_open_questions', {}], ['list_category_rules', {}], ...ofHousehold,
]
async function mcp<T>(work: (ask: (words?: string[]) => Promise<Record<string, unknown>>) => Promise<T>) {
  const { token } = await api<McpToken>('/settings/mcp', 'POST', { name: '合成工具' })
  const client = new Client({ name: 'ledger-test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + '/mcp'), { requestInit: { headers: { authorization: 'Bearer ' + token } } }))
  try {
    const { tools } = await client.listTools()
    expect([...new Set(['explain_balance', 'get_transaction', ...calls([]).map(([name]) => name)])].sort()).toEqual(tools.map(tool => tool.name).sort())
    return await work(async (words = []) => Object.fromEntries(await Promise.all(calls(words).map(async ([name, input]) => {
      const result = await client.callTool({ name, arguments: input })
      expect([name, result.isError ?? false]).toEqual([name, false])
      return [name + JSON.stringify(input), JSON.parse((result.content as { text: string }[])[0].text)] as const
    }))))
  } finally { await client.close() }
}
function free(answers: Record<string, unknown>, words: string[]) {
  for (const [path, answer] of Object.entries(answers)) for (const word of words) expect([path, word, (JSON.stringify(answer) ?? '').includes(word)]).toEqual([path, word, false])
}

it('compares the journal with the page at the start and after each import', async () => {
  /** The first result that is newer. */
  const compared = async (since = '') => {
    for (let i = 0; i < 300; i++) {
      const { last } = await api<BooksCheck>('/settings/books')
      if (last && last.checkedAt > since) return last
      await new Promise(done => setTimeout(done, 30))
    }
    throw new Error('The books were not compared')
  }
  await start()
  const first = await compared()
  expect(first).toMatchObject({ failed: false, differences: [] })
  await upload('wechat.csv', wallet())
  const second = await compared(first.checkedAt)
  expect(second).toMatchObject({ failed: false, differences: [] })
  expect(second.figures).toBeGreaterThan(first.figures)
})

it('gives the books as a file, which stays nowhere else', async () => {
  await household()
  // The comparison of the books may still be writing its result.
  const files = async () => (await readdir(data, { recursive: true })).filter(name => !name.startsWith('ledger.db') && !name.startsWith('books-check.json')).sort()
  const before = await files()
  const response = await send('/export')
  expect([response.status, response.headers.get('content-type'), response.headers.get('content-disposition'), response.headers.get('cache-control')])
    .toEqual([200, 'text/plain; charset=utf-8', `attachment; filename="home-ledger-${shanghaiToday()}.beancount"`, 'no-store'])
  const { faults, postings, names } = readBack(await response.text())
  expect(faults).toEqual([])
  expect(postings.length).toBeGreaterThan(20)
  expect([...names.values()]).toContain('合成甲混合A')
  expect(await files()).toEqual(before)
  expect((await fetch(origin + '/api/export')).status).toBe(401)
})

it('walks every GET route of the application', async () => {
  await household()
  // The export is no JSON and has a test of its own.
  const visited = [...Object.keys(await pages()), '/export'].map(path => '/api' + path.split('?')[0])
  const routes: string[] = []
  for (const file of await readdir('src', { recursive: true })) {
    if (!file.endsWith('.ts') || file.includes('.test') || file.startsWith('generated')) continue
    let base = ''
    for (const [, kind, path = ''] of (await readFile(join('src', file), 'utf8')).matchAll(/@(Controller|Get)\((?:'([^']*)')?\)/g)) {
      if (kind === 'Controller') base = path
      else routes.push('/' + [base, path].filter(Boolean).join('/'))
    }
  }
  expect(routes.length).toBeGreaterThan(18)
  const missing = routes.filter(route => !visited.some(path => new RegExp('^' + route.replace(/:\w+/g, '[^/]+') + '$').test(path)))
  expect(missing.sort()).toEqual(['/api/hidden-transactions', '/api/hidden-transactions/:id', '/api/loans/:id/principals/:principal/removal', '/api/loans/:id/removal', '/api/session', '/api/settings/password', '/api/setup'])
})

it('hides each kind of row everywhere and changes no figure', async () => {
  await household()
  await api('/rules', 'POST', { field: 'counterparty', op: 'equals', value: '合成独行店', categoryId: 'food', priority: 0 })
  await mcp(async ask => {
    const ids = new Map<string, string>()
    for (const [kind, { find: name }] of Object.entries(kinds)) {
      const entry = await find(name)
      ids.set(kind, entry.id)
      await api(`/transactions/${entry.id}`, 'PATCH', { note: `合成备注${kind}` })
    }
    const [before, answers] = [await pages(), await ask()]
    const [numbers, facts] = [figures(before), figures(answers)]
    for (const [kind, { find: name, copies = 0, along = 0, words = [] }] of Object.entries(kinds)) {
      const id = ids.get(kind)!
      expect([kind, JSON.stringify(before).includes(name), JSON.stringify(answers).includes(name)]).toEqual([kind, true, true])
      const entry = await find(name)
      expect([kind, entry.mergedCopies.length]).toEqual([kind, copies])
      expect([kind, await describeRow(id)]).toEqual([kind, { along, merchant: name, others: 0, automatic: false }])
      await hide(id)
      const now = await pages([`/transactions?q=${encodeURIComponent(name)}`])
      const secret = [name, `合成备注${kind}`, id, ...entry.mergedCopies.map(copy => copy.id), ...words]
      free(now, secret)
      delete now[`/transactions?q=${encodeURIComponent(name)}`]
      expect(figures(now)).toEqual(numbers)
      const said = await ask([name])
      free(said, secret)
      expect(said[`list_transactions${JSON.stringify({ search: name })}`]).toMatchObject({ total_rows: 0 })
      delete said[`list_transactions${JSON.stringify({ search: name })}`]
      expect(figures(said)).toEqual(facts)
      expect((await all()).total).toBe((before['/transactions?pageSize=100'] as TransactionsPage).total - 1 - along)
      const other = await find('合成早餐')
      for (const target of [id, ...entry.mergedCopies.map(copy => copy.id)]) for (const [path, method, body] of [
        ['', 'PATCH', { note: 'x' }], ['/merge-candidates', 'GET', undefined], ['/merge', 'POST', { otherId: other.id }], ['/unmerge', 'POST', {}],
      ] as const) {
        const [mine, unknown] = await Promise.all([target, 'unknown'].map(item => send(`/transactions/${item}${path}`, method, body)))
        expect([kind, path, mine.status, await mine.text()]).toEqual([kind, path, 404, await unknown.text()])
      }
      expect((await send(`/transactions/${other.id}/merge`, 'POST', { otherId: id })).status).toBe(404)
      const kept = await hiddenRows()
      expect([kind, kept.total, kept.entries.find(row => row.id === id)]).toEqual([kind, 1 + along, entry])
      await show(id)
      expect(await pages()).toEqual(before)
    }
    // All of them together, as the chat sees them too.
    for (const id of ids.values()) await hide(id)
    const words = Object.entries(kinds).flatMap(([kind, item]) => [item.find, `合成备注${kind}`, ids.get(kind)!])
    const now = await pages()
    free(now, words)
    free({ export: await (await send('/export')).text() }, words)
    expect(figures(now)).toEqual(numbers)
    expect(figures(await ask())).toEqual(facts)
    await stop()
    const deepSeek = await fakeDeepSeek(data)
    try {
      await start(deepSeek.env)
      await api('/settings', 'PATCH', { chatEnabled: true })
      const list = calls([])
      deepSeek.script(toolCalls(list.slice(0, 8)), toolCalls(list.slice(8, 16)), toolCalls(list.slice(16)), says('好的。'))
      const response = await send('/chat', 'POST', { messages: [{ role: 'user', content: '看看账本' }] })
      const spoken = await response.text()
      expect(deepSeek.bodies).toHaveLength(4)
      expect(deepSeek.bodies[3].messages.filter(item => item.role === 'tool')).toHaveLength(list.length)
      free({ spoken, sent: deepSeek.bodies }, words)
      await api('/settings', 'PATCH', { chatEnabled: false })
    } finally { deepSeek.close() }
  })
})

it('answers the family as if a hidden row did not exist', async () => {
  await household()
  const password = 'synthetic-family'
  await api('/settings/family', 'PUT', { password })
  const login = await fetch(origin + '/api/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password }) })
  const family = { cookie: login.headers.get('set-cookie')!.split(';')[0] }
  /** What the family gets on every GET path of the owner. A closed one answers like an unknown path. */
  const look = async (more: string[] = []) => {
    const owner = await pages(more)
    const seen: Record<string, unknown> = {}
    for (const [path, answer] of Object.entries(owner)) {
      const response = await send(path, 'GET', undefined, family)
      const text = await response.text()
      if (response.status === 404) {
        expect(JSON.parse(text)).toEqual({ message: `Cannot GET /api${path}`, error: 'Not Found', statusCode: 404 })
        continue
      }
      expect([path, response.status]).toEqual([path, 200])
      seen[path] = JSON.parse(text)
      expect(seen[path]).toEqual(forFamily(answer))
      const extra = await send(`${path}${path.includes('?') ? '&' : '?'}hidden=1&hidden=true&includeHidden=true&showHidden=1&action=show&role=owner`, 'GET', undefined, family)
      expect([path, extra.status, await extra.text()]).toEqual([path, 200, text])
    }
    return seen
  }
  const names = Object.values(kinds).map(item => item.find)
  const before = await look()
  const open = new Set(Object.keys(before).map(path => path.split('?')[0].replace(/^\/(accounts|categories|holdings)\/(?!summary)[^/]+/, '/$1/:id')))
  expect([...open].sort()).toEqual(['/accounts', '/accounts/:id', '/categories', '/categories/:id', '/categories/summary', '/health', '/holdings/:id/trades', '/investments', '/overview', '/transactions', '/utilities'])
  for (const name of names) expect([name, JSON.stringify(before).includes(name)]).toEqual([name, true])

  const secret: string[] = []
  const amounts = new Set<number>()
  for (const [kind, { find: name, words = [] }] of Object.entries(kinds)) {
    const entry = await find(name)
    await api(`/transactions/${entry.id}`, 'PATCH', { note: `合成备注${kind}` })
    secret.push(name, `合成备注${kind}`, entry.id, ...entry.mergedCopies.map(copy => copy.id), ...words)
    await hide(entry.id, true)
  }
  const kept = await hiddenRows()
  for (const row of kept.entries) {
    secret.push(row.id)
    amounts.add(Math.abs(row.amountCents))
  }
  const searches = names.map(name => `/transactions?q=${encodeURIComponent(name)}`)
  const now = await look([...searches, ...months.flatMap(month => ['pageSize=100', ...['none', 'food', 'shopping'].map(id => `category=${id}&kind=expense`)].map(query => `/transactions?month=${month}&${query}`))])
  for (const path of searches) {
    expect(now[path]).toMatchObject({ total: 0, entries: [] })
    delete now[path]
  }
  free(now, secret)
  expect(JSON.stringify(now)).not.toMatch(/hidden|hide|隐藏/i)
  expect(figures(now)).toEqual(figures(before))

  // Every list is as long as the number beside it says, and no row in it has the amount of a hidden one.
  const listed = (path: string) => (now[path] as { entries: { id: string; amountCents: number }[] }).entries
  for (const path of Object.keys(now).filter(path => /^\/(transactions|accounts\/)/.test(path))) {
    const answer = now[path] as TransactionsPage & AccountDetail
    expect([path, listed(path).length]).toEqual([path, path.startsWith('/transactions') ? answer.total : answer.entryCount])
    expect([path, listed(path).filter(row => amounts.has(Math.abs(row.amountCents)))]).toEqual([path, []])
  }
  expect(kept.total).toBeGreaterThan(names.length)
  expect((before['/transactions?pageSize=100'] as TransactionsPage).total - kept.total).toBe(listed('/transactions?pageSize=100').length)
  for (const month of months) {
    const inMonth = (query: string) => listed(`/transactions?month=${month}&${query}`).length
    expect([month, (now[`/overview?period=month&month=${month}`] as Overview).transactionCount]).toEqual([month, inMonth('pageSize=100')])
    expect([month, (now[`/categories/summary?month=${month}&kind=expense`] as CategorySummary).uncategorized.count]).toEqual([month, inMonth('category=none&kind=expense')])
    for (const id of ['food', 'shopping']) expect([month, id, (now[`/categories/${id}?month=${month}`] as CategoryDetail).children.reduce((sum, child) => sum + child.count, 0)]).toEqual([month, id, inMonth(`category=${id}&kind=expense`)])
  }

  for (const [path, method, body] of [['', 'GET', undefined], ['?q=x', 'GET', undefined], ['/' + kept.entries[0].id, 'GET', undefined], ['/' + kept.entries[0].id, 'POST', { action: 'show' }], ['/unknown', 'POST', { action: 'hide' }]] as const) {
    const response = await send('/hidden-transactions' + path, method, body, family)
    expect([response.status, await response.json()]).toEqual([404, { message: `Cannot ${method} /api/hidden-transactions${path}`, error: 'Not Found', statusCode: 404 }])
  }
  expect(await hiddenRows()).toEqual(kept)
})

// The reminder on the first day of a month is among what is due only on some of these days.
it.each(['2026-12-01', '2026-12-15', '2026-12-20', '2026-12-31', '2027-01-01', '2027-12-15'])('names no hidden charge in recurring lists, what is due, findings and rules on %s', async today => {
  const past = [7, 6, 5, 4, 3, 2, 1].map(back => monthOffset(today.slice(0, 7), -back))
  await start(clockAt(today))
  await upload('wechat.csv', csv(past.flatMap((month, i) => [
    row({ id: 'a' + i, label: '合成影音', detail: '会员', amount: i < 5 ? '100.00' : '130.00', method: '零钱', date: `${month}-01 09:00:00` }),
    row({ id: 'b' + i, label: '合成云盘', detail: '空间', amount: i < 5 ? '40.00' : '50.00', method: '零钱', date: `${month}-02 09:00:00` }),
    row({ id: 'c' + i, label: '合成菜场', detail: '买菜', amount: String(300 + i * 7), method: '零钱', date: `${month}-28 09:00:00` }),
  ]).concat([row({ id: 'first', label: '合成菜场', detail: '买菜', amount: '2', method: '零钱', date: `${past[0]}-01 00:00:01` }), row({ id: 'now', label: '合成菜场', detail: '买菜', amount: '3', method: '零钱', date: `${today} 00:00:01` })]), { exportAt: `${today} 12:00:00` }))
  await api('/recurring', 'POST', { name: '合成影音会员', amountCents: 13_000, currency: 'CNY', cycle: 'monthly', nextDate: shiftDay(today, 2) })
  await api('/rules', 'POST', { field: 'counterparty', op: 'contains', value: '合成影音', categoryId: 'food', priority: 0 })
  const look = async () => ({ recurring: await api<Recurring[]>('/recurring'), overview: await api<Overview>(`/overview?period=month&month=${today.slice(0, 7)}`), advice: await api<Advice>('/advice'), rules: await api<Rule[]>('/rules') })
  await mcp(async ask => {
    const [before, said] = [await look(), await ask()]
    for (const answer of Object.values(before)) expect(JSON.stringify(answer)).toContain('合成影音')
    const [first] = (await all('&q=' + encodeURIComponent('合成影音'))).entries
    expect(await describeRow(first.id)).toMatchObject({ others: 6 })
    await hide(first.id, true)
    const [now, told] = [await look(), await ask()]
    free({ ...now, ...told }, ['合成影音'])
    const charges = (answers: Record<string, unknown>) => answers['list_recurring{}'] as { monthly_total: { charges: number; amount: string }; seen_in_statements: { merchant: string }[]; recorded: unknown[] }
    expect(charges(told).monthly_total).toEqual({ amount: charges(said).monthly_total.amount, charges: charges(said).monthly_total.charges - 1 })
    expect(charges(told)).toMatchObject({ recorded: [], seen_in_statements: [{ merchant: '合成云盘' }] })
    for (const answers of [said, told]) expect(answers['list_recurring{}']).toMatchObject({ as_of: today, period: { from: today, to: shiftDay(today, 13), finished: false } })
    expect(figures(told)).toEqual(figures(said))
    const points = (advice: Advice) => advice.points.map(({ ids, figures }) => ({ ids, figures }))
    expect(points(now.advice)).toEqual(points(before.advice))
    const up = now.advice.points.find(point => point.ids.includes('charge_up'))!
    expect(up.reason).toMatch(/^「合成云盘」从 ¥40 涨到 ¥50等，每年多付/)
    expect(up.links.map(link => link.label)).toEqual(['合成云盘'])
    await hide((await find('合成云盘')).id, true)
    expect((await api<Advice>('/advice')).points.find(point => point.ids.includes('charge_up'))).toMatchObject({ reason: '有 2 项扣款涨价，每年多付 ¥480。', links: [] })
  })
})

it('hides new rows of a merchant from the first moment until the owner ends it', async () => {
  await household()
  const row1 = row({ id: 'new-1', label: '合成独行店', detail: '新来的', amount: '12', method: '零钱', date: '2026-02-20 10:00:00' })
  const row2 = row({ id: 'new-2', label: '合成 独行店', detail: '又来的', amount: '13', status: '对方未收款', method: '零钱', date: '2026-02-21 10:00:00' })
  const old = await find('合成独行店')
  await hide(old.id, true)
  expect(await describeRow(old.id)).toEqual({ along: 0, merchant: '合成独行店', others: 0, automatic: true })
  const before = await all()
  const spent = async () => (await api<Overview>('/overview?period=month&month=2026-02')).expense
  const [{ value, count }, inbox] = [await spent(), await api<InboxItem[]>('/inbox')]
  await upload('more.csv', wallet('2026-03-05 12:00:00', row1, row2))
  expect(await all()).toEqual(before)
  expect(await api('/inbox')).toEqual(inbox)
  free(await pages(), ['独行店', '新来的', '又来的'])
  expect(await spent()).toMatchObject({ value: { cents: value.cents! + 1200 }, count })
  expect((await hiddenRows()).total).toBe(3)
  expect((await hiddenRows('&q=' + encodeURIComponent('新来'))).entries).toMatchObject([{ description: '新来的' }])

  // Shown again without ending it: this row stays, also after an import and a restart.
  const back = (await hiddenRows()).entries.find(row => row.description === '新来的')!
  await show(back.id)
  await upload('again.csv', wallet('2026-03-06 12:00:00', row1, row2))
  await stop()
  await start()
  expect((await all('&q=' + encodeURIComponent('独行店'))).entries.map(row => row.id)).toEqual([back.id])
  expect(await describeRow(back.id)).toMatchObject({ automatic: true })
  // Ended: only what comes later is visible.
  await show(old.id, true)
  await upload('later.csv', wallet('2026-03-07 12:00:00', row1, row2, row({ id: 'new-3', label: '合成独行店', detail: '第三次', amount: '14', method: '零钱', date: '2026-02-22 10:00:00' })))
  expect((await all('&q=' + encodeURIComponent('独行店'))).entries.map(row => row.description)).toEqual(['第三次', '新来的', '咖啡豆'])
  expect((await hiddenRows()).entries.map(row => row.description)).toEqual(['又来的'])
  expect(await describeRow(back.id)).toMatchObject({ automatic: false, others: 2 })
})

it('keeps a row hidden when it is imported again, joined by a copy or followed by its refund', async () => {
  await start()
  const [paid, bought, returned] = [rows[2], rows[3], rows[4]]
  await upload('wechat.csv', csv([paid, bought]))
  for (const name of ['合成双份店', '合成商场']) await hide((await find(name)).id)
  const worth = async () => (await api<Overview>('/overview?period=month&month=2026-01')).expense.value.cents
  const before = await worth()
  await upload('again.csv', csv([paid, bought], { exportAt: '2026-02-02 12:00:00' }))
  await upload('card.eml', statement())
  // Counted once: the card row is the same payment. The other card rows are a repayment and one in dollars.
  expect(await worth()).toBe(before)
  await upload('later.csv', csv([paid, bought, returned], { exportAt: '2026-03-05 12:00:00' }))
  expect((await all()).entries.map(row => row.counterparty).sort()).toEqual(['SYNTH ABROAD', '网上还款'])
  expect((await hiddenRows()).entries.map(row => [row.counterparty, row.kind, row.mergedCopies.length])).toEqual([['合成商场', 'refund', 0], ['合成双份店', 'expense', 1], ['合成商场', 'expense', 0]].sort((a, b) => String(a).localeCompare(String(b))).sort((a, b) => a[1] === 'refund' ? -1 : b[1] === 'refund' ? 1 : 0))
})

it('does not show a hidden row in a question about an uncertain pair', async () => {
  await start()
  const same = (id: string, label: string) => row({ id, label, amount: '100.00' })
  await upload('wechat.csv', csv([same('A', '合成甲店'), same('B', '合成乙店')]))
  await upload('card.eml', mail(section([cardRow({ name: '财付通-合成' })])))
  const questions = async () => (await api<InboxItem[]>('/inbox')).filter(item => item.type === 'match')
  const names = (item: InboxItem) => item.transactions.map(row => row.counterparty).sort()
  expect((await questions()).map(names)).toEqual([['合成乙店', '合成甲店', '财付通-合成'].sort()])
  const [a, b] = [await find('合成甲店'), await find('合成乙店')]
  await hide(a.id)
  const [question] = await questions()
  expect(names(question)).toEqual(['合成乙店', '财付通-合成'].sort())
  free({ question }, ['合成甲店', a.id])
  const [anchor] = question.actions[0].id.split(':').slice(1)
  expect((await send(`/inbox/${encodeURIComponent(question.id)}`, 'POST', { action: question.actions[0].id, value: a.id })).status).toBe(409)
  await hide(b.id)
  expect(await questions()).toEqual([])
  expect((await all()).entries.map(row => row.counterparty)).toEqual(['财付通-合成'])
  await show(b.id)
  await api(`/inbox/${encodeURIComponent(question.id)}`, 'POST', { action: question.actions[0].id, value: question.transactions.find(row => row.id !== anchor)!.id })
  expect(await questions()).toEqual([])
  expect((await all()).entries).toMatchObject([{ counterparty: '合成乙店', mergedCopies: [{ channel: 'cmb_credit' }] }])
})

it('takes no hidden payment for an entered trade and answers only the owner', async () => {
  await household()
  const { id } = await find('合成独行店')
  const broker = await api<{ id: string }>('/accounts', 'POST', { name: '示例证券', group: 'invest', mode: 'manual' })
  const holding = await api<{ id: string }>('/holdings', 'POST', { accountId: broker.id, code: '000300', name: '示例指数', type: 'broad_index', openingDate: '2026-01-01', openingShares: '100', openingCostCents: 10_000 })
  const trade = { type: 'buy', date: '2026-02-14', shares: '10', amountCents: 7731, feeCents: 0, cashTransactionId: id }
  await hide(id)
  expect((await send(`/holdings/${holding.id}/trades`, 'POST', trade)).status).toBe(400)
  await show(id)
  await api(`/holdings/${holding.id}/trades`, 'POST', trade)
  await hide(id)
  expect((await api<unknown[]>(`/holdings/${holding.id}/trades`))).toHaveLength(1)

  const shown = await all()
  for (const [path, method, body] of [['', 'GET', undefined], ['/' + id, 'GET', undefined], ['/' + id, 'POST', { action: 'show' }]] as const) {
    expect((await send('/hidden-transactions' + path, method, body, { cookie: '' })).status).toBe(401)
    if (method === 'POST') expect((await send('/hidden-transactions' + path, method, body, { origin: 'https://evil.example' })).status).toBe(403)
  }
  for (const body of [{}, { action: 'delete' }, { action: 'hide', merchant: 'yes' }]) expect((await send('/hidden-transactions/' + id, 'POST', body)).status).toBe(400)
  for (const [method, body] of [['GET', undefined], ['POST', { action: 'hide' }]] as const) expect((await send('/hidden-transactions/unknown', method, body)).status).toBe(404)
  for (const [path, method] of [['/transactions/' + id, 'DELETE'], [`/transactions/${id}/deletion`, 'GET']]) expect((await send(path, method)).status).toBe(404)
  expect(await all()).toEqual(shown)

  // Requests at the same time, also with an import, end in the same state.
  const [salary, other] = [await find('示例科技有限公司'), await find('合成戊己庚')]
  const answers = await Promise.all([salary.id, salary.id, other.id].map(target => send(`/hidden-transactions/${target}`, 'POST', { action: 'hide', merchant: true })))
  expect(answers.map(answer => answer.status)).toEqual([200, 200, 200])
  expect((await all()).total).toBe(shown.total - 2)
  await Promise.all([upload('again.csv', wallet('2026-03-05 12:00:00')), hide((await find('合成早餐')).id, true)])
  expect((await all()).total).toBe(shown.total - 4)
  await stop()
  await start()
  expect((await all()).total).toBe(shown.total - 4)
})

it.each(['20261223160000_family_login', '20261223150000_delete_transactions', '20261223130000_private_names'])('adds hiding to a ledger of version %s without a changed figure', async version => {
  await household()
  // What an older version always had, and the update stores.
  await api('/settings', 'PATCH', { people: ['我', '老婆'], province: '浙江' })
  const before = await pages()
  await stop()
  // The state of the older version: the same rows without what later migrations added.
  const file = join(data, 'ledger.db')
  const db = new Database(file)
  db.exec(dropTwoLogins)
  db.exec("ALTER TABLE transactions DROP COLUMN card; ALTER TABLE transactions DROP COLUMN method; ALTER TABLE import_batches DROP COLUMN day; ALTER TABLE source_records DROP COLUMN confirmedById; DROP TABLE ai_changes; DROP TABLE utility_tariffs; DROP TABLE utility_readings; DROP TABLE utility_known; DROP TABLE petrol_prices; DROP TABLE hidden_transactions; DROP TABLE hidden_merchants; CREATE TABLE \"deletion_marks\" (\n    \"mark\" TEXT NOT NULL PRIMARY KEY\n); INSERT INTO deletion_marks VALUES ('x')")
  db.exec('DROP TABLE loans; DROP TABLE loan_rates; DROP TABLE loan_rules; DROP TABLE loan_choices; DROP TABLE loan_payments')
  if (version < '20261223160000') db.exec('ALTER TABLE sessions DROP COLUMN role')
  if (version < '20261223150000') db.exec('DROP TABLE deletion_marks; ALTER TABLE dashboard_settings DROP COLUMN chatEnabled')
  db.prepare('DELETE FROM _prisma_migrations WHERE migration_name > ?').run(version)
  const shape = (source: Database.Database) => source.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => JSON.stringify(row).replace(/\\n|\s/g, ''))
  const directory = join(data, 'migrations')
  await cp(resolve('prisma/migrations'), directory, { recursive: true })
  for (const name of await readdir(directory)) if (/^\d/.test(name) && name > version) await rm(join(directory, name), { recursive: true })
  migrate(join(data, 'old.db'), directory)
  const old = new Database(join(data, 'old.db'), { readonly: true })
  expect(shape(db)).toEqual(shape(old))
  old.close()
  db.close()
  expect(migrate(file).at(-1)).toBe('20270101000000_loans')
  const now = new Database(file, { readonly: true })
  expect(shape(now).join()).not.toContain('deletion_marks')
  now.close()
  await start()
  expect(await pages()).toEqual(before)
  await hide((await find('合成独行店')).id)
  expect(figures(await pages())).toEqual(figures(before))
})
