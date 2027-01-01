import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { AccountsOverview, AiChanges, AiUndoResult, CategorySummary, InboxItem, LoanProposal, McpAccess, McpToken, Overview, TransactionsPage } from '@ledger/shared'
import Database from 'better-sqlite3'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clockAt } from '../../clock.test-helper'
import { csv, row, row as wechatRow } from '../../ingest/fixtures.test-helper'
import { cardRow, mail, section, summary } from '../../ingest/parsers/cmb-credit.test-helper'
import { cgbPdf } from '../../ingest/parsers/cgb-debit.test-helper'
import { debitPdf, holder, type DebitRow } from '../../ingest/parsers/cmb-debit.test-helper'
import { organizationName, personName } from '../categories/person-name'
import { migrate } from '../../migrate'
import { freePort } from '../../port.test-helper'
import { skillDocument } from './skill'
import { columns as bocColumns } from '../../ingest/providers/boc-debit-pdf/sample.test-helper'
import * as jd from '../../ingest/providers/jd-shop-csv/sample.test-helper'
import { csvBytes } from '../../ingest/providers/sample.test-helper'
import { dropTwoLogins } from '../../ingest/two-logins.test-helper'

jest.setTimeout(120_000)

type File = [string, Buffer]
type Input = Record<string, unknown>
// The answers of all tools have different shapes, and every test names the fields it expects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = Record<string, any>
const secret = 'synthetic-login-fixture'
const card = 'bank:招商银行:8848'
const bank = 'bank:招商银行:5500'
const wallet = 'wechat-balance'
const writeNames = ['edit_payment', 'save_category_rule', 'remove_category_rule', 'add_payment', 'change_added_payment', 'remove_added_payment', 'correct_payment', 'link_refund', 'merge_payments', 'separate_payments',
  'enter_balance', 'accept_difference', 'answer_open_question', 'create_account', 'change_account', 'add_holding', 'set_holding_shares', 'add_trade', 'remove_trade', 'add_recurring_charge', 'change_recurring_charge',
  'remove_recurring_charge', 'list_changes', 'undo_changes']

let root: string
let data: string
let logs = ''
let child: ChildProcess | undefined
let origin: string
let cookie: string
const clients: Client[] = []

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-write-'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${root}/seed.db` } })
})
beforeEach(async () => {
  logs = ''
  data = await mkdtemp(join(root, 'case-'))
  await copyFile(join(root, 'seed.db'), join(data, 'ledger.db'))
  await start()
})
async function start(env: Record<string, string> = {}) {
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  const salt = Buffer.alloc(16, 1)
  child = spawn(process.execPath, ['dist/main.js'], { env: { ...process.env, DATABASE_URL: `file:${data}/ledger.db`, LEDGER_DATA_DIR: data, PORT: String(port), LEDGER_ORIGIN: origin, ...env,
    LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(secret, salt, 64).toString('hex')}` } })
  child.stderr!.on('data', bytes => { logs += bytes })
  child.stdout!.on('data', bytes => { logs += bytes })
  for (let i = 0; !(await fetch(origin + '/api/health').then(response => response.ok, () => false)); i++) {
    if (i > 600 || child.exitCode !== null) throw new Error('Test API did not start: ' + logs)
    await new Promise(done => setTimeout(done, 30))
  }
  const response = await fetch(origin + '/api/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: secret }) })
  cookie = response.headers.get('set-cookie')!.split(';')[0]
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill()
    await once(child, 'exit')
  }
}
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close()
  await stop()
  // Neither amounts nor merchants nor reasons end up in a log. The library for PDF files warns about a part that is not needed.
  expect(logs.replace(/^Warning: Cannot (?:load|polyfill) .*\n(?:Require stack:\n- .*\n)?/gm, '')).toBe('')
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const form = body instanceof FormData
  const response = await fetch(origin + '/api' + path, { method, headers: { cookie, origin, ...(body !== undefined && !form && { 'content-type': 'application/json' }) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body) })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}
async function upload(...files: File[]) {
  for (const [name, bytes] of files) {
    const body = new FormData()
    body.set('file', new Blob([Uint8Array.from(bytes)]), name)
    expect(await api('/imports/upload', body)).toMatchObject({ status: 'completed' })
  }
}
async function connected(name: string, scope?: 'read' | 'write') {
  const { token } = await api<McpToken>('/settings/mcp', { name, scope })
  const client = new Client({ name: 'ledger-test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } })
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + '/mcp'), { requestInit: { headers: { authorization: 'Bearer ' + token } } }))
  clients.push(client)
  return client
}
async function call(client: Client, name: string, input: Input = {}): Promise<Answer> {
  const result = await client.callTool({ name, arguments: input })
  const [{ text }] = result.content as { text: string }[]
  if (result.isError) throw new Error(text)
  if (result.structuredContent) expect(result.structuredContent).toEqual(JSON.parse(text))
  return JSON.parse(text)
}
let keys = 0
const common = (run = 'round-1') => ({ reason: '合成的理由，两边都对得上', run, request_key: `synthetic-key-${++keys}` })
const write = (client: Client, name: string, input: Input, run?: string) => call(client, name, { ...common(run), ...input })

/** Everything in the books, without what only notes a time, and without the log itself. */
function books(options: { withoutSecurities?: boolean } = {}) {
  const db = new Database(join(data, 'ledger.db'), { readonly: true })
  try {
    return Object.fromEntries(['accounts', 'balance_snapshots', 'transactions', 'postings', 'transaction_annotations', 'classifications', 'category_rules', 'match_decisions', 'owner_corrections', 'loan_choices', 'hidden_transactions', 'holdings', 'holding_trades', 'recurring_charges', 'utility_known',
      ...options.withoutSecurities ? [] : ['securities']]
      .map(table => [table, (db.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[])
        .map(item => JSON.stringify(Object.fromEntries(Object.entries(item).filter(([name, value]) => !['createdAt', 'updatedAt', 'decidedAt'].includes(name) &&
          // Rows that are read from their file again get new ids for their two sides.
          !(table === 'postings' && name === 'id' && !String(value).startsWith('manual:')))))).sort()]))
  } finally { db.close() }
}
/** What the pages show. */
async function figures() {
  const months = ['2026-01', '2026-02', '2026-03']
  return {
    overview: await Promise.all(months.map(async month => (({ netWorth, income, expense, surplus }) => ({ netWorth, income, expense, surplus }))(await api<Overview>(`/overview?month=${month}`)))),
    accounts: await Promise.all(months.map(async month => (await api<AccountsOverview>(`/accounts?month=${month}`)).groups)),
    categories: await Promise.all(months.map(month => api<CategorySummary>(`/categories/summary?month=${month}&kind=expense`))),
    inbox: (await api<InboxItem[]>('/inbox')).map(item => item.id).sort(),
  }
}
const entries = async (query = '') => (await api<TransactionsPage>('/transactions?pageSize=100' + query)).entries
const idOf = async (merchant: string) => (await entries()).find(entry => entry.counterparty === merchant)!.id
const spent = async (month: string) => (await api<CategorySummary>(`/categories/summary?month=${month}&kind=expense`)).total.value.cents
const balance = async (month: string, id: string) => (await api<AccountsOverview>(`/accounts?month=${month}`)).groups.flatMap(group => group.accounts).find(account => account.id === id)!.balance.cents
const log = async (page = 1) => api<AiChanges>('/settings/mcp/changes?page=' + page)

const pay = (id: string, day: string, label: string, amount: string, more: Input = {}) => row({ id, date: `2026-${day} 12:00:00`, label, detail: '合成商品', amount, method: '零钱', ...more })
const debit = (rows: DebitRow[], opening = 1_000_000, period: [string, string] = ['2026-01-01', '2026-01-31']): File => ['debit.pdf', debitPdf(rows, { opening, period })]
const bill = (month: number, rows: string[][], totals: string[]): File => [`bill-${month}.eml`, mail(summary(totals) + section(rows), `2026年${month}月信用卡账单`)]
const january = bill(1, [cardRow({ date: '0111', posted: '0112', name: '合成家电', amount: '¥1,200.00' }), cardRow({ date: '0115', posted: '0116', name: '合成百货', amount: '¥88.00' })], ['1,288.00', '0.00', '0.00', '1,288.00', '0.00', '0.00'])

/** One invented household with something for every tool. */
async function household() {
  await upload(['wechat.csv', csv([
    pay('w1', '01-10', '合成咖啡', '19.90'), pay('w2', '01-12', '合成书店', '60.00'), pay('w3', '01-13', '欧阳晓明', '45.00', { kind: '转账', detail: '转账给欧阳晓明' }),
    pay('w4', '01-14', '合成健身', '300.00', { direction: '收入', kind: '商户消费', status: '已存入零钱', detail: '合成收入' }), pay('w5', '01-15', '合成百货', '88.00', { method: '招商银行信用卡(8848)' }),
    pay('w6', '01-20', '合成房贷', '2000.00'), pay('w7', '01-21', '合成神秘', '7.00', { method: '示例银行(1111)' }),
  ])], january, debit([{ date: '2026-01-05', cents: 500_000, summary: '代发工资', party: '示例科技有限公司' }, { date: '2026-01-20', cents: -30_000, summary: '快捷支付', party: '合成家具' }]))
  await api('/accounts', { name: '示例证券', group: 'invest', mode: 'manual' })
  await api('/accounts', { name: '现金', group: 'bank', mode: 'auto' })
}

it('changes the books with every tool: the trial tells the truth, a repeated call counts once, and all of it can be undone', async () => {
  await household()
  const mcp = await connected('甲工具', 'write')
  const ids = new Map<string, string>()
  const steps: [string, () => Promise<Input>, RegExp?][] = [
    ['edit_payment', async () => ({ id: await idOf('合成咖啡'), category: '咖啡茶饮', note: '合成备注' })],
    ['edit_payment', async () => ({ id: await idOf('合成房贷'), category: '还贷款本金' })],
    ['save_category_rule', async () => ({ match: 'contains', value: '合成书', category: '购物消费' })],
    ['remove_category_rule', async () => ({ rule_id: ids.get('save_category_rule') })],
    ['add_payment', async () => ({ type: 'expense', date: '2026-01-22', amount: '33.30', account: '现金', merchant: '合成菜场', category: '餐饮', note: '现金付的' })],
    ['change_added_payment', async () => ({ id: await idOf('合成菜场'), amount: '35.50', date: '2026-01-23' })],
    ['add_payment', async () => ({ type: 'refund', date: '2026-01-24', amount: '10.00', account: '现金', merchant: '合成退款', refund_of: await idOf('合成菜场') })],
    ['remove_added_payment', async () => ({ id: (await entries()).find(entry => entry.kind === 'refund')!.id })],
    ['add_payment', async () => ({ type: 'income', date: '2026-01-24', amount: '10.00', account: '现金', merchant: '合成来款' })],
    ['add_payment', async () => ({ type: 'loan_principal', date: '2026-01-24', amount: '500.00', account: bank, merchant: '合成贷款' })],
    ['add_payment', async () => ({ type: 'transfer', date: '2026-01-25', amount: '100.00', account: bank, to_account: '现金' })],
    ['add_payment', async () => ({ type: 'card_repayment', date: '2026-01-26', amount: '1288.00', account: bank, to_account: card })],
    ['add_payment', async () => ({ type: 'refund', date: '2026-01-27', amount: '6.00', account: '现金', merchant: '合成书店' })],
    ['link_refund', async () => ({ refund_id: (await entries()).find(entry => entry.kind === 'refund')!.id, purchase_id: (await entries()).find(entry => entry.kind === 'expense' && entry.counterparty === '合成书店')!.id })],
    ['correct_payment', async () => ({ id: await idOf('合成咖啡'), correction: 'not_charged' })],
    ['correct_payment', async () => ({ id: await idOf('合成神秘'), correction: 'account', account: bank })],
    ['separate_payments', async () => {
      const entry = (await entries()).find(entry => entry.mergedCopies.length)!
      return { id: entry.id, copy_id: entry.mergedCopies[0].id }
    }],
    ['merge_payments', async () => {
      const [one, two] = (await entries()).filter(entry => entry.counterparty === '合成百货')
      return { id: one.id, other_id: two.id }
    }],
    ['enter_balance', async () => ({ account: '现金', date: '2026-01-10', balance: '500.00' })],
    ['enter_balance', async () => ({ account: '现金', date: '2026-01-31', balance: '480.25' })],
    ['accept_difference', async () => ({ account: '现金', date: '2026-01-31' })],
    ['answer_open_question', async () => {
      const { questions } = await call(mcp, 'list_open_questions', { type: 'uncategorized' })
      return { question_id: questions.find((question: Answer) => question.actions.some((action: Answer) => action.action === 'category:expense')).question_id, action: 'category:expense', value: '购物消费' }
    }],
    ['create_account', async () => ({ name: '合成信用社', group: 'credit', mode: 'semi', repayment_day: 9 })],
    ['change_account', async () => ({ account: '合成信用社', name: '合成信用社二号', repayment_day: 12, mode: 'manual' })],
    ['add_holding', async () => ({ account: '示例证券', code: '000300', name: '示例沪深300', type: 'broad_index', date: '2026-01-05', shares: '1000', cost: '1000.00' })],
    ['set_holding_shares', async () => ({ holding_id: ids.get('add_holding'), date: '2026-01-06', shares: '1002.5' })],
    ['add_trade', async () => ({ holding_id: ids.get('add_holding'), type: 'buy', date: '2026-01-07', shares: '100', amount: '110.00', fee: '0.15' })],
    ['remove_trade', async () => ({ trade_id: ids.get('add_trade') })],
    ['add_recurring_charge', async () => ({ name: '合成会员', amount: '25.00', cycle: 'monthly', next_date: '2099-01-15', account: card, category: '购物消费' })],
    ['change_recurring_charge', async () => ({ charge_id: ids.get('add_recurring_charge'), amount: '30.00', account: null })],
    ['remove_recurring_charge', async () => ({ charge_id: ids.get('add_recurring_charge') })],
  ]
  expect(new Set([...steps.map(([name]) => name), 'list_changes', 'undo_changes'])).toEqual(new Set(writeNames))
  const [start, shown] = [books({ withoutSecurities: true }), await figures()]
  for (const [name, prepare] of steps) {
    const input = { ...common(), ...await prepare() }
    const before = books()
    const trial = await call(mcp, name, { ...input, dry_run: true }).catch(error => { throw new Error(`${name}: ${error}`) })
    expect(trial.status).toBe('dry_run')
    expect(books()).toEqual(before)
    const { change_id: id, rule_id, account_id, holding_id, trade_id, charge_id, ...done } = await call(mcp, name, input)
    for (const created of [rule_id, holding_id, trade_id, charge_id, account_id]) if (created) ids.set(name, created)
    expect({ ...done, status: 'dry_run' }).toEqual(trial)
    expect(done.title).toBeTruthy()
    expect(done.changed.length).toBeGreaterThan(0)
    const after = books()
    expect(after).not.toEqual(before)
    // Sent twice, written once.
    expect(await call(mcp, name, input)).toMatchObject({ status: 'written', change_id: id, repeated: true })
    expect(books()).toEqual(after)
    // Undone alone, and done again with a new key.
    expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由', dry_run: true })).toMatchObject({ status: 'dry_run', undone: [{ change_id: id }] })
    expect(books()).toEqual(after)
    expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', undone: [{ change_id: id }], left_alone: [] })
    expect({ name, ...books(), securities: [] }).toEqual({ name, ...before, securities: [] })
    const again = await call(mcp, name, { ...input, request_key: input.request_key + '-again' })
    for (const created of [again.rule_id, again.holding_id, again.trade_id, again.charge_id, again.account_id]) if (created) ids.set(name, created)
    // Sixty changes an hour is not the point of this test.
    const db = new Database(join(data, 'ledger.db'))
    db.prepare(`UPDATE ai_changes SET createdAt = strftime('%Y-%m-%dT%H:%M:%f+00:00', createdAt, '-2 hours')`).run()
    db.close()
  }
  expect(await figures()).not.toEqual(shown)
  const result = await call(mcp, 'undo_changes', { run: 'round-1', reason: '全部撤销' })
  expect(result.left_alone).toEqual([])
  expect(result.undone).toHaveLength(steps.length)
  expect(books({ withoutSecurities: true })).toEqual(start)
  expect(await figures()).toEqual(shown)
})

it('puts the reminder of a top-up away like any other question, and brings it back', async () => {
  await upload(['wechat.csv', csv(['01-01', '03-02', '05-01'].map((day, i) => pay(`p${i}`, day, '中国移动', '100.00', { detail: '话费充值' })))])
  const mcp = await connected('甲工具', 'write')
  const reminders = async () => (await call(mcp, 'list_open_questions', { type: 'top_up' })).questions as Answer[]
  const open = await reminders()
  expect(open).toMatchObject([{ question_id: 'top_up:phone', type: 'top_up', name: '该充值了', about: '话费该充值了', payment_count: 0, payments: [], actions: [{ action: 'known', label: '知道了', value: null }] }])
  expect((await call(mcp, 'get_data_status')).open_questions).toContainEqual({ name: '该充值了', count: 1 })
  await expect(write(mcp, 'answer_open_question', { question_id: 'top_up:phone', action: 'other' })).rejects.toThrow('Possible: known')
  const before = books()
  const input = { ...common(), question_id: 'top_up:phone', action: 'known' }
  const trial = await call(mcp, 'answer_open_question', { ...input, dry_run: true })
  expect(trial).toMatchObject({ status: 'dry_run', title: '处理待办：知道了 · 话费该充值了', changed: [{ name: '状态', before: '待处理', after: '知道了' }] })
  expect([books(), await reminders()]).toEqual([before, open])
  const { change_id: id, ...done } = await call(mcp, 'answer_open_question', input)
  expect({ ...done, status: 'dry_run' }).toEqual(trial)
  expect(await reminders()).toEqual([])
  expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', undone: [{ change_id: id }], left_alone: [] })
  expect([books(), await reminders()]).toEqual([before, open])
})

it.each([['captured', 2_000], ['not_charged', 1_000]] as const)('a second answer about a shop can be taken back, and then it is asked again: %s', async (action, cents) => {
  const day = '2026-01-12'
  await upload(['京东.csv', csvBytes(jd.file([{ day, goods: '示例商品', cents: 1_000, order: '300000000001', paid: '微信-招商银行储蓄卡' }]))], debit([{ date: day, cents: -1_000, summary: '快捷支付', party: '财付通-示例支付公司' }]))
  const mcp = await connected('甲工具', 'write')
  const question = async () => (await call(mcp, 'list_open_questions', { type: 'unresolved' })).questions.find((item: Answer) => item.actions.some((item: Answer) => item.label.startsWith('是另一笔')))
  await write(mcp, 'answer_open_question', { question_id: (await question()).question_id, action: 'captured' })
  expect([await question(), await spent('2026-01')]).toEqual([undefined, 2_000])
  await upload(['wechat.csv', csv([row({ id: 'w1', date: `${day} 10:00:08`, label: '京东', amount: '10.00', method: '招商银行储蓄卡(5500)' })])])
  const [asked, before] = [await question(), books()]
  expect(JSON.stringify(asked)).toContain('你回答过「是另一笔」。但「wechat.csv」里')
  expect(await spent('2026-01')).toBe(2_000)
  const { change_id: id } = await write(mcp, 'answer_open_question', { question_id: asked.question_id, action })
  expect([await question(), await spent('2026-01')]).toEqual([undefined, cents])
  expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', undone: [{ change_id: id }], left_alone: [] })
  expect([await question(), books()]).toEqual([asked, before])
})

it.each([['captured', '是两笔，以后不再问', 2_001], ['not_charged', '是同一笔，只记一笔', 1_001]] as const)('a second answer about a chosen account can be taken back, and then it is asked again: %s', async (action, label, cents) => {
  const day = '2026-01-15'
  await upload(['京东.csv', csvBytes(jd.file([{ day, goods: '示例商品', cents: 1_000, order: '300000000001', paid: '' }]))], debit([{ date: '2026-01-12', cents: -1, summary: '快捷支付', party: '示例店' }]))
  const mcp = await connected('甲工具', 'write')
  const questions = async () => (await call(mcp, 'list_open_questions', { type: 'unresolved' })).questions as Answer[]
  await write(mcp, 'answer_open_question', { question_id: (await questions())[0].question_id, action: 'funding_account', value: 'bank:招商银行:5500' })
  expect([await questions(), await spent('2026-01')]).toEqual([[], 1_001])
  await upload(['a.csv', csvBytes([['中国银行交易流水明细单'], [...bocColumns, '借记卡号'], [day, '10:00:00', '人民币', '-10.00', '100.00', '网上快捷支付', '手机银行', '', '', '京东支付-京东商城', '', '', '9876']])])
  const [asked, before, shown] = [await questions(), books(), await figures()]
  expect(asked).toMatchObject([{ payment_count: 2, detail: expect.stringContaining('你选过这笔是从') }])
  const input = { ...common(), question_id: asked[0].question_id, action }
  expect(await call(mcp, 'answer_open_question', { ...input, dry_run: true })).toMatchObject({ status: 'dry_run', title: expect.stringContaining(label) })
  expect(books()).toEqual(before)
  const { change_id: id } = await call(mcp, 'answer_open_question', input)
  expect([await questions(), await spent('2026-01')]).toEqual([[], cents])
  expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', undone: [{ change_id: id }], left_alone: [] })
  expect([await questions(), books(), await figures()]).toEqual([asked, before, shown])
})

it.each([['captured', '是两笔，以后不再问'], ['not_charged', '是同一笔，只记一笔']])('a second answer about an account out of the books can be taken back, and then it is asked again: %s', async (action, label) => {
  await upload(['cgb.pdf', cgbPdf([{ time: '2026-01-15 08:15:30', cents: -1_000, summary: '转账支出', party: holder, account: '6214000012345500' }], { period: ['2026-01-15', '2026-01-15'] })])
  const mcp = await connected('甲工具', 'write')
  const questions = async () => (await call(mcp, 'list_open_questions', { type: 'unresolved' })).questions as Answer[]
  await write(mcp, 'answer_open_question', { question_id: (await questions())[0].question_id, action: 'outside_account' })
  expect(await questions()).toEqual([])
  await upload(debit([{ date: '2026-01-15', cents: 1_000, summary: '汇入汇款', party: holder }]))
  const [asked, before, shown] = [await questions(), books(), await figures()]
  expect(asked).toMatchObject([{ payment_count: 2, detail: expect.stringContaining('你回答过，这笔钱的另一边是「不在账本里的账户」。但「debit.pdf」') }])
  const input = { ...common(), question_id: asked[0].question_id, action }
  expect(await call(mcp, 'answer_open_question', { ...input, dry_run: true })).toMatchObject({ status: 'dry_run', title: expect.stringContaining(label) })
  expect(books()).toEqual(before)
  const { change_id: id } = await call(mcp, 'answer_open_question', input)
  // Another payment than the one sent, so nobody knows where the received one came from.
  expect(await questions()).toHaveLength(action === 'captured' ? 1 : 0)
  expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', undone: [{ change_id: id }], left_alone: [] })
  expect([await questions(), books(), await figures()]).toEqual([asked, before, shown])
})

it('refuses what the page refuses, in words a model can act on, and writes nothing', async () => {
  await household()
  const mcp = await connected('甲工具', 'write')
  const coffee = await idOf('合成咖啡')
  const income = await idOf('合成健身')
  const base = { type: 'expense', date: '2026-01-22', amount: '33.30', account: '现金', merchant: '合成菜场' }
  const refused: [string, Input, RegExp][] = [
    ['edit_payment', { id: coffee, category: '不存在' }, /Unknown category|餐饮/], ['edit_payment', { id: coffee, category: '工资' }, /does not fit/], ['edit_payment', { id: coffee }, /Give a category or a note/], ['edit_payment', { id: 'nothing', note: 'x' }, /Unknown payment id/],
    ['save_category_rule', { match: 'contains', value: '合成', category: '还贷款本金' }, /edit_payment/], ['save_category_rule', { rule_id: 'nothing', match: 'equals', value: '合成', category: '餐饮' }, /list_category_rules/], ['remove_category_rule', { rule_id: 'nothing' }, /list_category_rules/],
    ['add_payment', { ...base, amount: '-5' }, /positive amount/], ['add_payment', { ...base, amount: '0.00' }, /more than zero/], ['add_payment', { ...base, date: '2099-01-01' }, /future/], ['add_payment', { ...base, date: '2026-02-30' }, /real day/],
    ['add_payment', { ...base, account: '不存在' }, /list_accounts/], ['add_payment', { ...base, merchant: undefined }, /merchant/], ['add_payment', { ...base, type: 'transfer' }, /to_account/], ['add_payment', { ...base, type: 'transfer', to_account: '现金' }, /must differ/],
    ['add_payment', { ...base, type: 'card_repayment', to_account: bank }, /credit account/], ['add_payment', { ...base, account: '示例证券' }, /add_trade/], ['add_payment', { ...base, type: 'refund', refund_of: income }, /purchase/], ['add_payment', { ...base, reason: '' }, /reason.*>=4/],
    ['change_added_payment', { id: coffee, amount: '1.00' }, /comes from a file/], ['remove_added_payment', { id: coffee }, /comes from a file/],
    ['correct_payment', { id: coffee, correction: 'account' }, /"account"/], ['correct_payment', { id: await idOf('合成家具'), correction: 'not_charged' }, /bank statement/], ['link_refund', { refund_id: coffee, purchase_id: income }, /no refund/],
    ['merge_payments', { id: coffee, other_id: income }, /cannot be one payment/], ['merge_payments', { id: coffee, other_id: coffee }, /one payment already/], ['separate_payments', { id: coffee, copy_id: coffee }, /not merged/],
    ['enter_balance', { account: '现金', date: '2026-01-10', balance: 'viel' }, /amount in yuan/], ['accept_difference', { account: '现金', date: '2026-01-10' }, /no balance on this day/],
    ['answer_open_question', { question_id: 'uncategorized:nothing', action: 'categorize' }, /not open any more/], ['answer_open_question', { question_id: 'password:x', action: 'x' }, /not open any more/],
    ['create_account', { name: '现金', group: 'bank' }, /name exists/], ['create_account', { name: '合成新', group: 'bank', repayment_day: 5 }, /Only a credit account/], ['change_account', { account: '现金' }, /Give a name/],
    ['add_holding', { account: '现金', code: '000300', name: '合成', type: 'bond', date: '2026-01-05', shares: '1', cost: '1' }, /investment account/], ['set_holding_shares', { holding_id: 'x', date: '2026-01-05', shares: '1' }, /get_investments/],
    ['add_trade', { holding_id: 'x', type: 'buy', date: '2026-01-05', shares: '1', amount: '1' }, /get_investments/], ['remove_trade', { trade_id: 'x' }, /get_investments/],
    ['add_recurring_charge', { name: '合成', amount: '1', cycle: 'monthly', next_date: '2099-01-01', category: '工资' }, /does not fit/], ['change_recurring_charge', { charge_id: 'x', amount: '1' }, /list_recurring/], ['remove_recurring_charge', { charge_id: 'x' }, /list_recurring/],
    ['undo_changes', { change_id: 'x', run: undefined, request_key: undefined }, /list_changes/], ['undo_changes', { run: undefined, request_key: undefined }, /either/],
  ]
  expect(new Set([...refused.map(([name]) => name), 'list_changes'])).toEqual(new Set(writeNames))
  const before = books()
  for (const [name, input, message] of refused) {
    await expect(write(mcp, name, input).then(answer => { throw new Error(`${name} answered ${JSON.stringify(answer)}`) })).rejects.toThrow(message)
  }
  expect(books()).toEqual(before)
  expect((await log()).total).toBe(0)
  // The key of one change cannot carry another one.
  const input = { ...common(), ...base }
  await call(mcp, 'add_payment', input)
  await expect(call(mcp, 'add_payment', { ...input, amount: '44.00' })).rejects.toThrow('different change')
  // Nothing new is no change.
  expect(await write(mcp, 'edit_payment', { id: coffee, note: null })).toMatchObject({ status: 'nothing_to_change' })
  expect((await log()).total).toBe(1)
})

it('shows a loan to every token, and lets none change it', async () => {
  await household()
  await upload(debit([{ date: '2026-02-20', cents: -500_000, summary: '贷款还款', party: '合成银行' }, { date: '2026-02-22', cents: -310_000, summary: '贷款还款', party: '合成银行' }], 1_470_000, ['2026-02-01', '2026-02-28']))
  const mortgage = (await entries()).find(entry => Math.abs(entry.amountCents) === 500_000 && entry.effectiveAt.startsWith('2026-02'))!
  await api(`/transactions/${mortgage.id}`, { categoryId: 'housing-1' }, 'PATCH')
  const { payments } = await api<LoanProposal>('/loans/new')
  const { payee, cents } = payments.find(payment => payment.cents === 500_000)!
  const mcp = await connected('甲工具', 'write')
  const without = await call(mcp, 'list_accounts', { month: '2026-02' })
  expect([JSON.stringify(without).includes('left_to_repay'), (await call(mcp, 'get_overview', { month: '2026-02' })).net_worth.loans]).toEqual([false, undefined])
  const { id } = await api<{ id: string }>('/loans', { name: '合成住房贷款', principalCents: 80_000_000, date: '2026-01-31', rate: 3.6, payments: [{ payee, cents }] })

  const look = await connected('乙工具')
  const accounts = await call(look, 'list_accounts', { month: '2026-02' })
  const group = accounts.groups.find((group: Answer) => group.name === '贷款')
  expect(group.accounts).toEqual([expect.objectContaining({ name: '合成住房贷款', balance: '-797400.00', loan: { left_to_repay: '797400.00', principal_typed_on: '2026-01-31', estimated_since: true, waiting_for_a_statement: false } })])
  const overview = await call(look, 'get_overview', { month: '2026-02' })
  expect(overview).toMatchObject({ loan_principal_in_spending: { amount: '2600.00', estimated: true }, net_worth: { loans: { left_to_repay: '797400.00', value_of_the_home_included: false } } })
  expect(JSON.stringify(overview)).toContain('loan_principal_repaid')
  // The month in which the loan appears has no change, and says why.
  const start = await call(look, 'get_overview', { month: '2026-01' })
  expect([start.net_worth.change, JSON.stringify(start).includes('loan_counted_from_here'), JSON.stringify(start.gaps)]).toEqual([null, true, expect.stringContaining('the debt is not counted')])
  const explained = await call(look, 'explain_balance', { account: '合成住房贷款', date: '2026-02-28' })
  expect(JSON.stringify(explained)).toMatch(/repayments.*2600\.00|2600\.00.*repayments/)
  expect(JSON.stringify(await call(look, 'list_card_bills'))).not.toContain('合成住房贷款')
  expect(JSON.stringify((await call(look, 'get_coverage')))).not.toContain('合成住房贷款')
  const { questions } = await call(look, 'list_open_questions')
  const asked = questions.find((item: Answer) => String(item.question_id ?? item.id).startsWith('loan_payment:'))
  expect(asked).toBeDefined()

  const before = books()
  const base = { date: '2026-02-21', amount: '100.00', merchant: '合成银行' }
  for (const [name, input] of [
    ['enter_balance', { account: '合成住房贷款', date: '2026-02-28', balance: '-5.00' }], ['accept_difference', { account: id, date: '2026-01-31' }], ['change_account', { account: '合成住房贷款', name: '别的' }],
    ['add_payment', { ...base, type: 'transfer', account: bank, to_account: '合成住房贷款' }], ['add_payment', { ...base, type: 'card_repayment', account: bank, to_account: '合成住房贷款' }], ['add_payment', { ...base, type: 'expense', account: '合成住房贷款' }],
    ['answer_open_question', { question_id: asked.question_id ?? asked.id, action: 'none' }],
  ] as [string, Input][]) await expect(write(mcp, name, input)).rejects.toThrow(/Only the user can/)
  await expect(write(mcp, 'create_account', { name: '假贷款', group: 'loan' })).rejects.toThrow(/group/)
  expect(books()).toEqual(before)
})

it('shows the write tools only to a token that was made for them', async () => {
  await household()
  const [reader, writer] = [await connected('只看的'), await connected('能改的', 'write')]
  const names = async (client: Client) => (await client.listTools()).tools.map(tool => tool.name)
  const readNames = await names(reader)
  for (const name of writeNames) expect(readNames).not.toContain(name)
  expect(await names(writer)).toEqual([...readNames, ...writeNames])
  expect(reader.getInstructions()).not.toContain('dry_run')
  expect(writer.getInstructions()).toContain('dry_run')
  for (const { name, annotations } of (await writer.listTools()).tools) {
    const adds = ['add_payment', 'create_account', 'add_holding', 'add_trade', 'add_recurring_charge'].includes(name)
    const reads = readNames.includes(name) || name === 'list_changes'
    expect({ name, ...annotations }).toMatchObject({ name, readOnlyHint: reads, destructiveHint: !reads && !adds, idempotentHint: true, openWorldHint: false })
  }
  const document = skillDocument(origin)
  for (const name of [...readNames, ...writeNames]) expect(document).toContain('`' + name + '`')

  const before = books()
  const input = { type: 'expense', date: '2026-01-22', amount: '33.30', account: '现金', merchant: '合成菜场' }
  await expect(write(reader, 'add_payment', input)).rejects.toThrow(/not found|unknown|add_payment/i)
  const { tokens } = await api<McpAccess>('/settings/mcp')
  expect(tokens.map(({ name, scope }) => [name, scope])).toEqual([['只看的', undefined], ['能改的', 'write']])
  await expect(api('/settings/mcp', { name: '别的', scope: 'admin' })).rejects.toThrow('400')
  for (const method of ['PATCH', 'PUT']) await expect(api('/settings/mcp/' + tokens[0].id, { scope: 'write' }, method)).rejects.toThrow('404')

  await api('/settings/mcp/' + tokens[1].id, undefined, 'DELETE')
  await expect(write(writer, 'add_payment', input)).rejects.toThrow()
  expect(books()).toEqual(before)
  expect((await log()).total).toBe(0)
})

it('does not know a hidden payment', async () => {
  await household()
  const mcp = await connected('甲工具', 'write')
  const id = await idOf('合成书店')
  const coffee = await idOf('合成咖啡')
  const { change_id: changed } = await write(mcp, 'edit_payment', { id, note: '合成备注' })
  await api(`/hidden-transactions/${id}`, { action: 'hide' })
  const before = books()
  const unknown = /Unknown payment id/
  for (const reference of [id, id.slice(0, 12)]) {
    await expect(call(mcp, 'get_transaction', { id: reference })).rejects.toThrow(unknown)
    for (const [name, input] of [
      ['edit_payment', { id: reference, note: 'x' }], ['correct_payment', { id: reference, correction: 'not_charged' }], ['merge_payments', { id: coffee, other_id: reference }], ['separate_payments', { id: reference, copy_id: coffee }],
      ['change_added_payment', { id: reference, amount: '1' }], ['remove_added_payment', { id: reference }], ['link_refund', { refund_id: coffee, purchase_id: reference }],
      ['add_payment', { type: 'refund', date: '2026-01-22', amount: '1', account: '现金', merchant: '合成', refund_of: reference }],
    ] as [string, Input][]) await expect(write(mcp, name, input)).rejects.toThrow(unknown)
  }
  await expect(call(mcp, 'undo_changes', { change_id: changed, reason: '合成的理由' })).rejects.toThrow('No such change')
  expect(await call(mcp, 'list_changes')).toMatchObject({ total: 0, changes: [] })
  const tools = ['list_transactions', 'get_spending', 'list_open_questions', 'get_coverage', 'list_card_bills', 'list_category_rules', 'list_changes']
  const answers = JSON.stringify([await Promise.all(tools.map(name => call(mcp, name))), await call(mcp, 'explain_balance', { account: wallet })])
  for (const text of ['合成书店', id, id.slice(0, 12), '合成备注']) expect(answers).not.toContain(text)
  // The page keeps the change, without telling about whom.
  expect((await log()).changes).toMatchObject([{ title: '一笔已隐藏的流水', reason: '', fields: [], transactionId: null }])
  expect(books()).toEqual(before)
})

it('an exchange in two currencies is answered and taken back', async () => {
  const row = (currency: string, amount: string, balance: string) => ['2026-01-15', '10:00:00', currency, amount, balance, amount.startsWith('-') ? '转账支出' : '转账收入', '手机银行', '', '', '测试甲', '', '', '9876']
  const file = (...row: string[]) => csvBytes([['中国银行交易流水明细单'], [...bocColumns, '借记卡号'], row])
  await upload(['a.csv', file(...row('人民币', '-900.00', '100.00'))], ['b.csv', file(...row('港币', '1000.00', '1000.00'))])
  const mcp = await connected('测试助手', 'write')
  const before = [books(), await figures()]
  const { questions } = await call(mcp, 'list_open_questions', { type: 'unresolved' }) as { questions: { question_id: string; detail: string; actions: { action: string }[] }[] }
  expect(questions).toMatchObject([{ detail: 'possible_exchange', actions: [{ action: 'exchange', value: null }, { action: 'no_exchange', value: null }] }])
  const spent = async () => (await api<CategorySummary>('/categories/summary?month=2026-01&kind=expense')).total.value.cents
  expect(await spent()).toBe(90_000)
  for (const action of ['exchange', 'no_exchange']) {
    const done = await write(mcp, 'answer_open_question', { question_id: questions[0].question_id, action })
    expect(done).toMatchObject({ status: 'written', payments_answered: 2 })
    expect(await spent()).toBe(action === 'exchange' ? 0 : 90_000)
    expect((await api<InboxItem[]>('/inbox')).filter(item => item.id === questions[0].question_id)).toEqual([])
    expect(await call(mcp, 'undo_changes', { change_id: done.change_id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', left_alone: [] })
    expect([books(), await figures()]).toEqual(before)
  }
})

it.each(['wechat.csv', '京东.csv'].flatMap(name => [['exchange', '是两笔，以后不再问', name], ['no_exchange', '是同一笔，不是换汇', name]]))('a second answer about an exchange can be taken back, and then it is asked again: %s, %s, %s', async (action, label, name) => {
  const row = (currency: string, amount: string, balance: string) => ['2026-01-15', '10:00:00', currency, amount, balance, amount.startsWith('-') ? '转账支出' : '转账收入', '手机银行', '', '', '测试甲', '', '', '9876']
  const file = (...row: string[]) => csvBytes([['中国银行交易流水明细单'], [...bocColumns, '借记卡号'], row])
  await upload(['a.csv', file(...row('人民币', '-900.00', '100.00'))], ['b.csv', file(...row('港币', '1000.00', '1000.00'))])
  const mcp = await connected('测试助手', 'write')
  const questions = async () => (await call(mcp, 'list_open_questions', { type: 'unresolved' })).questions as Answer[]
  await write(mcp, 'answer_open_question', { question_id: (await questions())[0].question_id, action: 'exchange' })
  expect(await questions()).toEqual([])
  await upload(name === 'wechat.csv' ? ['wechat.csv', csv([wechatRow({ id: 'w1', date: '2026-01-15 09:00:00', label: '示例商店', amount: '900.00', method: '中国银行储蓄卡(9876)' })])]
    : [name, csvBytes(jd.file([{ day: '2026-01-15', goods: '示例电器', cents: 90_000, paid: '中国银行储蓄卡(9876)', order: '300000000001' }]))])
  const [asked, before, shown] = [await questions(), books(), await figures()]
  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ payment_count: 2, detail: expect.stringContaining(`「${name}」`) })
  const input = { ...common(), question_id: asked[0].question_id, action }
  expect(await call(mcp, 'answer_open_question', { ...input, dry_run: true })).toMatchObject({ status: 'dry_run', title: expect.stringContaining(label) })
  expect(books()).toEqual(before)
  const { change_id: id } = await call(mcp, 'answer_open_question', input)
  expect((await questions()).map(item => item.detail)).toEqual(action === 'exchange' ? [] : [expect.not.stringContaining('你回答过')])
  expect(await spent('2026-01')).toBe(90_000)
  expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', undone: [{ change_id: id }], left_alone: [] })
  expect([await questions(), books(), await figures()]).toEqual([asked, before, shown])
})

it.each([['loan', '是还「合成住房贷款」，以后不再问', 300_000], ['shop_debt', '是还京东白条', 0]] as const)('a second answer about a loan can be taken back, and then it is asked again: %s', async (action, label, cents) => {
  await upload(debit([{ date: '2026-02-15', cents: -500_000, summary: '贷款还款', party: '合成银行' }, { date: '2026-02-20', cents: -300_000, summary: '贷款还款', party: '京东支付-白条还款' }], 1_470_000, ['2026-02-01', '2026-02-28']))
  const { payments } = await api<LoanProposal>('/loans/new')
  const { id: loanId } = await api<{ id: string }>('/loans', { name: '合成住房贷款', principalCents: 80_000_000, date: '2026-01-31', rate: 3.6, payments: payments.filter(({ cents }) => cents === 500_000).map(({ payee, cents }) => ({ payee, cents })) })
  const [asking] = (await api<InboxItem[]>('/inbox')).filter(item => item.type === 'loan_payment')
  await api(`/inbox/${encodeURIComponent(asking.id)}`, { action: 'loan:' + loanId })
  const mcp = await connected('测试助手', 'write')
  const questions = async () => (await call(mcp, 'list_open_questions', { type: 'unresolved' })).questions as Answer[]
  expect([await questions(), await spent('2026-02')]).toEqual([[], 800_000])
  await upload(['京东.csv', csvBytes(jd.file([{ day: '2026-02-20', shop: '京东金融', goods: '白条还款', cents: 300_000, way: '不计收支', paid: '招商银行储蓄卡(5500)', order: '300000000001' }], '2026-02-01', '2026-02-28'))])
  const [asked, before, shown] = [await questions(), books(), await figures()]
  expect(asked).toMatchObject([{ payment_count: 2, detail: expect.stringContaining('「京东.csv」') }])
  const input = { ...common(), question_id: asked[0].question_id, action }
  expect(await call(mcp, 'answer_open_question', { ...input, dry_run: true })).toMatchObject({ status: 'dry_run', title: expect.stringContaining(label) })
  expect(books()).toEqual(before)
  const { change_id: id } = await call(mcp, 'answer_open_question', input)
  expect([await questions(), await spent('2026-02'), books().loan_choices.length]).toEqual([[], 500_000 + cents, cents ? 1 : 0])
  expect(await call(mcp, 'undo_changes', { change_id: id, reason: '合成的撤销理由' })).toMatchObject({ status: 'done', undone: [{ change_id: id }], left_alone: [] })
  expect([await questions(), books(), await figures()]).toEqual([asked, before, shown])
})

it('undo leaves alone what somebody changed later, one by one and for a whole round', async () => {
  await household()
  const mcp = await connected('甲工具', 'write')
  const [coffee, books_] = [await idOf('合成咖啡'), await idOf('合成书店')]
  const first = await write(mcp, 'edit_payment', { id: coffee, note: '甲' }, 'one')
  const second = await write(mcp, 'edit_payment', { id: books_, note: '乙' }, 'one')
  const other = await write(mcp, 'create_account', { name: '合成储蓄', group: 'bank' }, 'two')
  await api(`/transactions/${coffee}`, { note: '本人写的' }, 'PATCH')
  const single = await api<AiUndoResult>(`/settings/mcp/changes/${first.change_id}/undo`, {})
  expect(single).toMatchObject({ undone: [], left: [{ id: first.change_id, reason: expect.stringContaining('之后又改过') }] })
  expect((await log()).changes.map(change => change.openInRun)).toEqual([1, 2, 2])
  const round = await api<AiUndoResult>(`/settings/mcp/changes/${second.change_id}/undo`, { run: true })
  expect(round).toMatchObject({ undone: [second.change_id], left: [{ id: first.change_id }] })
  expect((await entries()).filter(entry => [coffee, books_].includes(entry.id)).map(entry => entry.note).sort()).toEqual(['本人写的', null].sort())
  expect(await api<AiUndoResult>(`/settings/mcp/changes/${second.change_id}/undo`, {})).toMatchObject({ undone: [], left: [{ reason: '已经撤销过' }] })
  // An account that is in use by now stays.
  const account = (await api<AccountsOverview>('/accounts?month=2026-01')).groups.flatMap(group => group.accounts).find(item => item.name === '合成储蓄')!
  await api(`/accounts/${encodeURIComponent(account.id)}/snapshots`, { date: '2026-01-20', balanceCents: 100 })
  expect((await api<AiUndoResult>(`/settings/mcp/changes/${other.change_id}/undo`, {})).left).toHaveLength(1)
  // Another token cannot undo it, and nobody can without the login.
  await expect(call(await connected('乙工具', 'write'), 'undo_changes', { change_id: first.change_id, reason: '合成的理由' })).rejects.toThrow('No such change')
  expect((await fetch(origin + '/api/settings/mcp/changes')).status).toBe(401)
  expect((await log()).changes.map(change => [change.tokenName, change.undoneBy, change.reason])).toEqual([['甲工具', null, '合成的理由，两边都对得上'], ['甲工具', '本人', '合成的理由，两边都对得上'], ['甲工具', null, '合成的理由，两边都对得上']])
})

it('saves the books before the first change of a day and stops at the limit of an hour', async () => {
  await household()
  const mcp = await connected('甲工具', 'write')
  const backups = () => readdir(join(data, 'backups')).catch(() => [])
  const existing = (await backups()).length
  const coffee = await idOf('合成咖啡')
  await write(mcp, 'edit_payment', { id: coffee, note: '零', dry_run: true })
  expect(await backups()).toHaveLength(existing)
  await write(mcp, 'edit_payment', { id: coffee, note: '一' })
  expect(await backups()).toHaveLength(existing + 1)
  await write(mcp, 'edit_payment', { id: coffee, note: '二' })
  expect(await backups()).toHaveLength(existing + 1)
  const db = new Database(join(data, 'ledger.db'))
  const [{ createdAt }] = db.prepare('SELECT createdAt FROM ai_changes LIMIT 1').all() as { createdAt: string }[]
  const insert = db.prepare(`INSERT INTO ai_changes (id, createdAt, tokenId, tokenName, run, requestKey, request, tool, reason, title, fields, rows, answer) VALUES (?, ?, 'x', 'x', 'x', ?, 'x', 'x', 'x', 'x', '[]', '[]', '{"title":"x","changed":[]}')`)
  for (let i = 0; i < 58; i++) insert.run('other-' + i, createdAt, 'other-' + i)
  db.close()
  await expect(write(mcp, 'edit_payment', { id: coffee, note: '三' })).rejects.toThrow(/at most 60 changes per hour.*in \d+ minutes/)
  // Trying and undoing stay possible.
  expect(await write(mcp, 'edit_payment', { id: coffee, note: '三', dry_run: true })).toMatchObject({ status: 'dry_run' })
  expect(await call(mcp, 'undo_changes', { run: 'round-1', reason: '合成的理由' })).toMatchObject({ undone: [{}, {}] })
})

it('writes several calls at once one after the other', async () => {
  await household()
  const mcp = await connected('甲工具', 'write')
  const input = { type: 'expense', date: '2026-01-22', amount: '1.00', account: '现金', merchant: '合成菜场' }
  const same = { ...common(), ...input }
  const answers = await Promise.all([...Array.from({ length: 4 }, () => write(mcp, 'add_payment', { ...input, merchant: '合成菜场' + ++keys })), call(mcp, 'add_payment', same), call(mcp, 'add_payment', same)])
  expect(answers.filter(answer => answer.repeated)).toHaveLength(1)
  expect(await spent('2026-01')).toBe(((await entries()).filter(entry => ['expense', 'refund'].includes(entry.kind)).reduce((sum, entry) => sum + entry.amountCents, 0)))
  expect((await entries()).filter(entry => entry.id.startsWith('manual:'))).toHaveLength(5)
})

const added = async () => (await entries()).filter(entry => entry.id.startsWith('manual:'))
type Case = { name: string; base: File[]; real: File; input: Input; month: string; merchant: string; accounts: string[] }
const cases: Case[] = [
  { name: 'a purchase on a card bill', base: [january], month: '2026-02', merchant: '合成灯具', accounts: [card], input: { type: 'expense', date: '2026-02-09', amount: '66.60', account: card, merchant: '灯具店', category: '购物消费', note: '合成备注' },
    real: bill(2, [cardRow({ date: '0210', posted: '0211', name: '合成灯具', amount: '¥66.60' })], ['1,354.60', '1,288.00', '0.00', '66.60', '0.00', '0.00']) },
  { name: 'the repayment on the next card bill', base: [january, debit([{ date: '2026-01-05', cents: 500_000, summary: '代发工资', party: '示例科技有限公司' }])], month: '2026-02', merchant: '网上还款', accounts: [card, bank],
    input: { type: 'card_repayment', date: '2026-02-08', amount: '1288.00', account: bank, to_account: card, note: '合成备注' },
    real: bill(2, [cardRow({ date: '', posted: '0208', name: '网上还款', amount: '¥-1,288.00' }), cardRow({ date: '0210', posted: '0211', name: '合成灯具', amount: '¥66.60' })], ['66.60', '1,288.00', '1,288.00', '66.60', '0.00', '0.00']) },
  { name: 'a payment from the debit card', base: [debit([{ date: '2026-01-05', cents: 500_000, summary: '代发工资', party: '示例科技有限公司' }])], month: '2026-02', merchant: '合成家具', accounts: [bank],
    input: { type: 'expense', date: '2026-02-03', amount: '300.00', account: bank, merchant: '合成家具', category: '购物消费', note: '合成备注' },
    real: ['debit-2.pdf', debitPdf([{ date: '2026-02-03', cents: -30_000, summary: '快捷支付', party: '合成家具' }], { opening: 1_500_000, period: ['2026-02-01', '2026-02-28'] })] },
  { name: 'a payment in Alipay', base: [['alipay-1.csv', csv([['2026-01-05 12:00:00', '餐饮美食', '合成早点', '', '合成商品', '支出', '5.00', '余额', '交易成功', 'a0', '', '']], { alipay: true })]], month: '2026-02', merchant: '合成面馆', accounts: ['alipay-balance'],
    input: { type: 'expense', date: '2026-02-06', amount: '28.00', account: 'alipay-balance', merchant: '合成面馆', category: '餐饮', note: '合成备注' },
    real: ['alipay-2.csv', csv([['2026-02-06 12:00:00', '餐饮美食', '合成面馆', '', '合成商品', '支出', '28.00', '余额', '交易成功', 'a1', '', '']], { alipay: true, exportAt: '2026-03-01 12:00:00' })] },
]
it.each(cases)('counts $name once, whichever comes first', async ({ base, real, input, month, merchant, accounts }) => {
  await upload(...base)
  const mcp = await connected('甲工具', 'write')
  const plainSpent = await spent(month)
  const state = async () => ({ spent: await spent(month), balances: await Promise.all(accounts.map(account => balance(month, account))), rows: (await entries('&month=' + month)).map(({ id, kind, amountCents, note, categoryName, postings }) => ({ id, kind, amountCents, note, categoryName, postings: postings.map(leg => [leg.accountId, leg.amountCents]).sort() })) })

  // First by hand, then the file.
  const { change_id: id, payment } = await write(mcp, 'add_payment', input)
  expect(payment).toMatchObject({ added_by_ai: true })
  expect(await added()).toHaveLength(1)
  const alone = await state()
  if (input.type === 'expense') expect(alone.spent).toBe(plainSpent! + Math.round(Number(input.amount) * 100))
  await upload(real)
  const joined = await state()
  expect(await added()).toEqual([])
  const [entry] = (await entries('&month=' + month)).filter(item => item.amountCents === Math.round(Number(input.amount) * 100))
  expect(entry).toMatchObject({ counterparty: expect.stringContaining(input.type === 'expense' ? merchant : ''), note: '合成备注', mergedCopies: [{ id: expect.stringContaining('manual:') }] })
  if (input.category) expect(entry.categoryName).toBe(input.category)
  expect(await call(mcp, 'get_transaction', { id: entry.id })).toMatchObject({ payment: { note: '合成备注' }, copies: [{ shown: true }, { shown: false, source: expect.stringContaining('AI 补记'), merged_by: 'ledger' }], ai_changes: [{ change_id: id }] })
  expect((await log()).changes[0].transactionId).toBe(entry.id)

  // Undoing takes only the added one away. The real row stays.
  expect(await api<AiUndoResult>(`/settings/mcp/changes/${id}/undo`, {})).toEqual({ undone: [id], left: [] })
  const without = await state()
  expect(await added()).toEqual([])
  if (input.type === 'expense') expect({ ...without, rows: null }).toEqual({ ...joined, rows: null })
  expect(without.rows.map(item => item.id)).toEqual(joined.rows.map(item => item.id))

  // The other way round: the file is there already.
  const late = await write(mcp, 'add_payment', input, 'second')
  expect(late.already_in_the_files).toContain('counts once')
  expect(await state()).toEqual(joined)
  if (input.type === 'expense') expect(late.effects.spending).toEqual([])
  // Really another payment: it can be told apart, and stays apart.
  const copy = (await entries('&month=' + month)).find(item => item.mergedCopies.length)!
  await write(mcp, 'separate_payments', { id: copy.id, copy_id: copy.mergedCopies[0].id }, 'second')
  expect(await added()).toHaveLength(1)
  expect(await api<AiUndoResult>(`/settings/mcp/changes/${late.change_id}/undo`, { run: true })).toMatchObject({ left: [] })
  expect(await state()).toEqual(without)
})

it('finds a repayment that no file has, writes it as the skill says and counts it once when the bill comes', async () => {
  // The debit account was only exported for January. The repayment of February is in no file, only in the balance of the bank.
  await upload(january, debit([{ date: '2026-01-05', cents: 500_000, summary: '代发工资', party: '示例科技有限公司' }]))
  await api(`/accounts/${encodeURIComponent(bank)}/snapshots`, { date: '2026-02-20', balanceCents: 1_500_000 - 128_800 })
  await api(`/accounts/${encodeURIComponent(card)}/snapshots`, { date: '2026-02-20', balanceCents: 0 })
  const start = await figures()
  const mcp = await connected('甲工具', 'write')

  const coverage = await call(mcp, 'get_coverage')
  expect(coverage.sources.flatMap((source: Answer) => source.not_covered)).toContainEqual(expect.objectContaining({ from: '2026-02-01' }))
  const { bills: [unpaid] } = await call(mcp, 'list_card_bills', { account: card })
  expect(unpaid).toMatchObject({ closing_day: '2026-01-31', printed_total_owed: '1288.00', purchases: { count: 2, sum: '1288.00' }, repayments_after_it: { sum: '0.00', list: [] } })
  // Two independent sides: the bank has exactly this much less, and the card owes nothing any more.
  const difference = async (account: string) => (await call(mcp, 'explain_balance', { account, date: '2026-02-28', months: 2 })).known_balances[0]
  expect(await difference(bank)).toMatchObject({ date: '2026-02-20', type: 'typed_in', difference: '-1288.00' })
  expect(await difference(card)).toMatchObject({ balance: '0.00' })

  const input = { ...common('check-2026-02'), type: 'card_repayment', date: '2026-02-08', amount: '1288.00', account: bank, to_account: card, reason: '1 月账单欠 1288.00，储蓄卡 2 月 20 日的余额正好少 1288.00' }
  const trial = await call(mcp, 'add_payment', { ...input, dry_run: true })
  expect(trial).toMatchObject({ status: 'dry_run', effects: { spending: [], income: [] } })
  expect(await figures()).toEqual(start)
  await call(mcp, 'add_payment', input)
  expect(await difference(bank)).toMatchObject({ difference: '0.00' })
  expect((await call(mcp, 'list_card_bills', { account: card })).bills[0].repayments_after_it).toMatchObject({ sum: '1288.00', list: [{ source: expect.stringContaining('AI 补记') }] })

  // The real rows come, first on the card bill, then from the bank.
  await upload(bill(2, [cardRow({ date: '', posted: '0208', name: '网上还款', amount: '¥-1,288.00' }), cardRow({ date: '0225', posted: '0226', name: '合成灯具', amount: '¥66.60' })], ['66.60', '1,288.00', '1,288.00', '66.60', '0.00', '0.00']))
  const once = async () => {
    expect((await call(mcp, 'list_card_bills', { account: card })).bills).toMatchObject([{ closing_day: '2026-02-28', printed_total_owed: '66.60', purchases: { sum: '66.60' }, repayments_printed_on_it: { sum: '1288.00' } }, { closing_day: '2026-01-31' }])
    const { bills } = await call(mcp, 'list_card_bills', { account: card, to: '2026-01' })
    expect(bills[0].repayments_after_it.list).toHaveLength(1)
    expect(bills[0].repayments_after_it.sum).toBe('1288.00')
    expect(await difference(bank)).toMatchObject({ difference: '0.00' })
    expect(await added()).toEqual([])
    expect(await balance('2026-02', bank)).toBe(1_500_000 - 128_800)
    expect(await balance('2026-02', card)).toBe(-6_660)
  }
  await once()
  await upload(['debit-2.pdf', debitPdf([{ date: '2026-02-08', cents: -128_800, summary: '信用卡自动还款', party: holder }], { opening: 1_500_000, period: ['2026-02-01', '2026-02-28'] })])
  await once()
  expect(await spent('2026-02')).toBe(6_660)
})

it.each([['2026-12-01', '2026-11'], ['2026-12-31', '2026-11'], ['2027-01-01', '2026-12'], ['2027-10-15', '2027-09']])('tells on %s which month ends of the past a change moves, with the figures of the history', async (today, lastMonth) => {
  await stop()
  await start(clockAt(today))
  await upload(['wechat.csv', csv([pay('w1', '01-10', '合成咖啡', '19.90')])], january, debit([{ date: '2026-01-05', cents: 500_000, summary: '代发工资', party: '示例科技有限公司' }]))
  const known = (id: string, date: string, balanceCents: number) => api(`/accounts/${encodeURIComponent(id)}/snapshots`, { date, balanceCents })
  // The card is read backwards from its only known balance. The cash account is counted forwards from its first one to the next.
  await known(card, '2026-05-22', 0)
  const [{ id: cash }, { id: passbook }] = [await api<{ id: string }>('/accounts', { name: '现金', group: 'bank', mode: 'auto' }), await api<{ id: string }>('/accounts', { name: '存折', group: 'bank', mode: 'auto' })]
  for (const id of [cash, passbook]) {
    await known(id, '2025-12-31', 200_000)
    await known(id, '2026-05-23', 100_000)
  }
  const mcp = await connected('甲工具', 'write')
  const cardName = '招商银行信用卡 8848'

  type Points = Record<string, number | null>
  const cents = (text: string | null) => text === null ? null : Math.round(Number(text) * 100)
  const state = async () => {
    const { months } = await call(mcp, 'get_net_worth_history', { months: 120 })
    const ends = async (account: string): Promise<Points> => Object.fromEntries((await call(mcp, 'explain_balance', { account, months: 24 })).month_ends.map((item: Answer) => [item.date.slice(0, 7), cents(item.balance)]))
    return { worth: Object.fromEntries(months.slice(0, -1).map((item: Answer) => [item.month, cents(item.net_worth)])) as Points, [cardName]: await ends(card), 现金: await ends(cash) }
  }
  /** Every month of the answer moves by what it says, and no other month moves. */
  const check = (past: Answer, before: Record<string, Points>, after: Record<string, Points>) => {
    for (const name of ['worth', cardName, '现金']) {
      const list = name === 'worth' ? past.net_worth : past.balances.filter((move: Answer) => move.account === name)
      for (const month of Object.keys(before.worth)) {
        const move = list.find((item: Answer) => item.from <= month && month <= item.to)
        expect([name, month, (after[name][month] ?? 0) - (before[name][month] ?? 0)]).toEqual([name, month, move ? cents(move.change) : 0])
      }
    }
  }
  const change = async (input: Input) => {
    const before = await state()
    const request = { ...common(), ...input }
    const trial = await call(mcp, 'add_payment', { ...request, dry_run: true })
    expect(await state()).toEqual(before)
    const done = await call(mcp, 'add_payment', request)
    expect(done.effects).toEqual(trial.effects)
    const after = await state()
    check(done.effects.past_month_ends, before, after)
    return { before, after, done, past: done.effects.past_month_ends }
  }

  // A repayment between the last month end and both known balances: today stays, everything before moves on the card alone.
  const repaid = await change({ type: 'card_repayment', date: '2026-05-20', amount: '1288.00', account: cash, to_account: card })
  expect(repaid.done.effects).toMatchObject({ balances: [], net_worth: { change: '0.00' } })
  expect(repaid.past).toEqual({ net_worth: [{ from: '2025-12', to: '2026-04', change: '-1288.00' }], balances: [{ account: cardName, from: '2025-12', to: '2026-04', change: '-1288.00' }] })
  expect((await log()).changes[0].past).toBe('影响：2025年12月至2026年4月的月末净资产各少 ¥1,288.00')

  // Counted forwards, only the month ends up to the next known balance move.
  const spentCash = await change({ type: 'expense', date: '2026-03-10', amount: '50.00', account: cash, merchant: '合成菜场' })
  expect(spentCash.past).toEqual({ net_worth: [{ from: '2026-03', to: '2026-04', change: '-50.00' }], balances: [{ account: '现金', from: '2026-03', to: '2026-04', change: '-50.00' }] })
  // Before the first known balance of the cash and before the first row of the books. The month appears in the history with it.
  const early = await change({ type: 'expense', date: '2025-11-10', amount: '70.00', account: cash, merchant: '合成旧店' })
  expect(early.past.balances).toEqual([])
  const earlier = await change({ type: 'expense', date: '2025-12-10', amount: '30.00', account: cash, merchant: '合成旧店' })
  expect(earlier.past).toEqual({ net_worth: [{ from: '2025-11', to: '2025-11', change: '+30.00' }], balances: [{ account: '现金', from: '2025-11', to: '2025-11', change: '+30.00' }] })
  // The first row of an account lets the history read it backwards, so its balance before the first known one appears there.
  const first = await change({ type: 'expense', date: '2026-05-24', amount: '1.00', account: passbook, merchant: '合成菜场' })
  expect(first.past).toEqual({ net_worth: [{ from: '2025-11', to: '2025-11', change: '+2000.00' }, { from: '2026-05', to: lastMonth, change: '-1.00' }],
    balances: [{ account: '存折', from: '2025-11', to: '2025-11', change: null, before: null, after: '2000.00' }, { account: '存折', from: '2026-05', to: lastMonth, change: '-1.00' }] })
  // Two sides that cancel out in the net worth still move their accounts.
  const inside = await change({ type: 'transfer', date: '2026-03-15', amount: '20.00', account: cash, to_account: passbook })
  expect(inside.past).toEqual({ net_worth: [], balances: expect.arrayContaining([{ account: '现金', from: '2026-03', to: '2026-04', change: '-20.00' }, { account: '存折', from: '2026-03', to: '2026-04', change: '+20.00' }]) })
  expect((await log()).changes[0].past).toMatch(/^影响：(?=.*2026年3月至2026年4月的月末余额（现金）各少 ¥20\.00)(?=.*余额（存折）各多 ¥20\.00)/)

  // Undoing says the opposite, tried first and done.
  const before = await state()
  const undo = { change_id: repaid.done.change_id, reason: '合成的撤销理由' }
  const trial = await call(mcp, 'undo_changes', { ...undo, dry_run: true })
  expect(await state()).toEqual(before)
  const undone = await call(mcp, 'undo_changes', undo)
  expect(undone.effects).toEqual(trial.effects)
  expect(undone.effects.past_month_ends.balances.filter((move: Answer) => move.account === cardName)).toEqual([{ account: cardName, from: '2025-11', to: '2026-04', change: '+1288.00' }])
  check(undone.effects.past_month_ends, before, await state())
  expect((await log()).changes.at(-1)!.past).toBeNull()
  // A change of today alone moves nothing in the past.
  expect((await write(mcp, 'edit_payment', { id: await idOf('合成咖啡'), note: '备注' })).effects.past_month_ends).toEqual({ net_worth: [], balances: [] })
})

it('shows the interest of a bank and masks a person with the surname 应', async () => {
  // As the bank prints it, with a half-width and a full-width bracket.
  const printed = '应付利息-应付个人活期存款利息(自动计提）（新)'
  await upload(debit([{ date: '2026-01-05', cents: 500_000, summary: '汇入汇款', party: '应小合' }, { date: '2026-01-21', cents: 123, summary: '账户结息', party: printed }]))
  const rows = (await call(await connected('甲工具'), 'list_transactions')).transactions
  expect(rows).toMatchObject([{ merchant: printed, name_masked: false }, { merchant: '应**', name_masked: true }])
  for (const name of [printed, '应付利息-应付个人活期存款利息', '应付利息-应付个人活期存款利息（自动计提）（新）', '应付利息-应付个人活期存\n款利息(自动计提）（新)', '应付利息', '应收利息', '存款利息', '结息', '利息', '个人活期结息', '应付利息20260121']) expect([name, organizationName(name)]).toEqual([name, true])
  // Cut off anywhere after the first word.
  for (let end = '应付利息'.length; end < printed.length; end++) expect([printed.slice(0, end), organizationName(printed.slice(0, end))]).toEqual([printed.slice(0, end), true])
  for (const name of ['应小合', '应付利息-应小合', '应付利息-应小合(自动计提）（新)', '应付利息(新)-应小', '应付利息-应新', '应付个人', '应利', '应小息', '利息-李小红', '结息 欧阳合成']) expect([name, organizationName(name)]).toEqual([name, false])
  // What DeepSeek may be asked about stays as strict as it was.
  expect(personName('应付利息')).toBe(true)
})

it('tries a change in 1,400 wallet and 600 card rows quickly', async () => {
  const [day, month] = [(i: number) => String(1 + i % 28).padStart(2, '0'), (i: number) => String(1 + i % 11).padStart(2, '0')]
  await upload(['wallet.csv', csv(Array.from({ length: 1400 }, (_, i) => [`2026-${month(i)}-${day(i)} 12:00:00`, '服装鞋帽', `合成店铺${i % 90}`, '', '合成商品', '支出',
    (10 + i % 40).toFixed(2), i < 595 ? '招商银行信用卡(8848)' : '账户余额', '交易成功', String(10_000 + i), '', '']), { alipay: true, exportAt: '2026-12-01 12:00:00' })],
  ...Array.from({ length: 11 }, (_, m): File => [`card-${m}.eml`, mail(section(Array.from({ length: 600 }, (_, i) => i).filter(i => i % 11 === m).map(i => cardRow({
    date: month(i) + day(i), name: i < 595 ? `支付宝-合成法人${i % 70}有限公司` : `合成直付公司${i}`, amount: '¥' + (10 + i % 40).toFixed(2) }))), `2026年${m + 1}月信用卡账单`)]))
  const mcp = await connected('甲工具', 'write')
  const from = performance.now()
  await write(mcp, 'add_payment', { type: 'card_repayment', date: '2026-10-08', amount: '1288.00', account: 'alipay-balance', to_account: card, dry_run: true })
  const time = Math.round(performance.now() - from)
  console.info('dry run with 1,400 wallet and 600 card rows (ms)', time)
  expect(time).toBeLessThan(5000)
})

it.each([['20261223190000_card_payments', ['20261223200000_utilities', '20261223210000_mcp_write', '20261223220000_two_logins', '20261224100000_yuebao_name', '20261224120000_open_source', '20270101000000_loans']], ['20261223200000_utilities', ['20261223210000_mcp_write', '20261223220000_two_logins', '20261224100000_yuebao_name', '20261224120000_open_source', '20270101000000_loans']]])('takes over the ledger of version %s with the same figures', async (version, missing) => {
  await household()
  const [before, shown] = [books(), await figures()]
  await stop()
  const file = join(data, 'ledger.db')
  const db = new Database(file)
  db.exec(dropTwoLogins)
  db.exec('DROP TABLE ai_changes; DROP TABLE loans; DROP TABLE loan_rates; DROP TABLE loan_rules; DROP TABLE loan_choices; DROP TABLE loan_payments')
  if (missing.includes('20261223200000_utilities')) db.exec('DROP TABLE utility_tariffs; DROP TABLE utility_readings; DROP TABLE utility_known; DROP TABLE petrol_prices')
  db.prepare('DELETE FROM _prisma_migrations WHERE migration_name > ?').run(version)
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
  expect(migrate(file)).toEqual(missing)
  await start()
  expect(books()).toEqual(before)
  expect(await figures()).toEqual(shown)
  expect(await write(await connected('甲工具', 'write'), 'edit_payment', { id: await idOf('合成咖啡'), note: '新' })).toMatchObject({ status: 'written' })
})
