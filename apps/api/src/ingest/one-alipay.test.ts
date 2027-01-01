import Database from 'better-sqlite3'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { migrate } from '../migrate'
import { AccountsService } from '../modules/accounts/accounts.module'
import { transactionViews } from '../modules/categories/transaction-view'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { amount, MetricsService } from '../modules/metrics/metrics.service'
import { csv } from './fixtures.test-helper'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { debitPdf } from './parsers/cmb-debit.test-helper'
import { prepareLedger } from './startup'

jest.setTimeout(120_000)

const wallet = 'alipay-balance'
const latest = '20261223110000_one_alipay'
const card = '招商银行储蓄卡(5500)'
const months = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']
type Entry = [account: string, at: string, cents: number, acknowledged?: boolean]
type File = [string, Buffer]

let root: string
let previous: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-alipay-'))
  // The dump was written by commit 59eacee from invented statements and answers.
  previous = join(root, 'previous.db')
  const db = new Database(previous)
  db.exec(await readFile(resolve('src/ingest/one-alipay.test-helper.sql'), 'utf8'))
  db.close()
  template = join(root, 'empty.db')
  migrate(template)
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(from: string, entries: Entry[] = [], sql = '') {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(from, file)
  const raw = new Database(file)
  const insert = raw.prepare('INSERT INTO balance_snapshots (id, accountId, effectiveAt, balanceCents, acknowledged) VALUES (?, ?, ?, ?, ?)')
  entries.forEach(([account, at, cents, acknowledged], i) => insert.run('typed-' + i, account, at.length === 10 ? at + ' 23:59:59.999' : at + ':00.000', cents, Number(Boolean(acknowledged))))
  if (sql) raw.exec(sql)
  // The current client uses these. They are dropped again before the real migrations add them.
  if (from === previous) raw.exec(`ALTER TABLE transactions ADD COLUMN card TEXT; ALTER TABLE transactions ADD COLUMN method TEXT; ALTER TABLE dashboard_settings ADD COLUMN chatEnabled BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE accounts ADD COLUMN personId INTEGER NOT NULL DEFAULT 1; ALTER TABLE accounts ADD COLUMN personChosen BOOLEAN NOT NULL DEFAULT false; ALTER TABLE dashboard_settings ADD COLUMN firstPerson TEXT NOT NULL DEFAULT '我'; ALTER TABLE dashboard_settings ADD COLUMN secondPerson TEXT NOT NULL DEFAULT '老婆'; ALTER TABLE dashboard_settings ADD COLUMN province TEXT;
    CREATE TABLE login_people (login TEXT PRIMARY KEY, personId INTEGER); CREATE TABLE loans (accountId TEXT PRIMARY KEY, dueDay INTEGER, converted BOOLEAN, previousGroup TEXT, previousRepaymentDay INTEGER);
    CREATE TABLE hidden_transactions (transactionId TEXT PRIMARY KEY, hiddenAt DATETIME); CREATE TABLE hidden_merchants (merchant TEXT PRIMARY KEY)`)
  raw.close()
  const db = await connect('file:' + file)
  open.push(db)
  const intake = createIntake(db, data)
  const { parseInWorker: parse } = jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }
  const imports = new Imports(db, data, parse, intake.pipeline)
  const metrics = new MetricsService(db, { investments: {
    async valueAt() { return amount(0) }, async heldAt() { return new Map() }, async returnBetween() { return amount(0) }, async adjustmentsBetween() { return amount(0) },
    async linkedTransactionIds() { return [] }, async clearing() { return [] },
  } })
  const inbox = new MatchingContributor(db, intake.matching, intake.pipeline, intake.categories)
  return {
    db, metrics, inbox, accounts: new AccountsService(db, metrics),
    upgrade: () => {
      const old = new Database(file)
      old.exec('ALTER TABLE transactions DROP COLUMN card; ALTER TABLE transactions DROP COLUMN method; ALTER TABLE dashboard_settings DROP COLUMN chatEnabled; ALTER TABLE accounts DROP COLUMN personId; ALTER TABLE accounts DROP COLUMN personChosen; ALTER TABLE dashboard_settings DROP COLUMN firstPerson; ALTER TABLE dashboard_settings DROP COLUMN secondPerson; ALTER TABLE dashboard_settings DROP COLUMN province; DROP TABLE login_people; DROP TABLE loans; DROP TABLE hidden_transactions; DROP TABLE hidden_merchants')
      old.close()
      return migrate(file)
    },
    prepare: () => prepareLedger(db, intake),
    upload: async (...list: File[]) => {
      for (const [name, bytes] of list) expect(await imports.upload(name, bytes)).toMatchObject({ status: 'completed', error: null })
    },
    /** What each month shows. Net worth must also be the sum of the page of the accounts. */
    numbers: async () => {
      const result = []
      for (const month of months) {
        const { netWorth: { total, bridge }, income, expense, investmentReturn } = await metrics.overview('month', month)
        const { groups, netWorth: page } = await metrics.accounts(month)
        expect([month, groups.reduce((sum, group) => sum + (group.total.cents ?? 0), 0) + page.onTheWayCents + page.unfilledCents]).toEqual([month, total.cents ?? 0])
        expect([month, bridge.unexplained.cents]).toEqual([month, 0])
        result.push({ month, worth: total.cents!, income: income.value.cents, expense: expense.value.cents, returns: investmentReturn.value.cents,
          adjustments: bridge.adjustments.cents!, unrecorded: bridge.unrecorded.cents! })
      }
      return result
    },
    gaps: async () => {
      const state = await metrics.read()
      return state.accounts.flatMap(account => (state.snapshots.get(account.id) ?? []).filter(item => !item.acknowledged && state.hasGap(account, item))
        .map(item => [account.id, item.effectiveAt.slice(0, 10), state.snapshotCheck(account, item).differenceCents]))
    },
    entries: async () => (await db.balanceSnapshot.findMany({ where: { accountId: { startsWith: 'alipay' } }, orderBy: { effectiveAt: 'asc' } }))
      .map(item => [item.effectiveAt.slice(0, 16), Number(item.balanceCents), item.acknowledged]),
    questions: async () => (await inbox.list()).map(item => item.title),
    postings: async () => (await db.posting.findMany({ where: { transaction: { mergedIntoId: null } }, orderBy: [{ transactionId: 'asc' }, { amountCents: 'asc' }, { accountId: 'asc' }] }))
      .map(leg => [leg.transactionId, leg.accountId, Number(leg.amountCents), leg.effectiveAt]),
  }
}
const minus = <T extends { month: string; worth: number }>(rows: T[], cents: number) => rows.map(row => ({ ...row, worth: row.worth + cents }))
const permutations = <T>(items: T[]): T[][] => items.length < 2 ? [items]
  : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))

const filled: Record<string, Entry[]> = {
  'both on one day': [['alipay-balance', '2026-06-30', 0], ['alipay-fund', '2026-06-30 15:04', 500_000]],
  'both on different days, twice': [['alipay-fund', '2026-02-05 09:00', 200_000], ['alipay-balance', '2026-03-31', 700], ['alipay-fund', '2026-05-02', 210_000, true], ['alipay-balance', '2026-06-10 10:00', 0]],
  'both, before the first and after the last row': [['alipay-balance', '2025-12-31', 1000], ['alipay-fund', '2026-06-30', 500_000]],
  none: [],
}
it.each(Object.entries(filled))('keeps every number of every month with entries: %s', async (name, entries) => {
  const it = await ledger(previous, entries)
  const before = await it.numbers()
  const gaps = await it.gaps()
  const legs = await it.postings()
  expect(it.upgrade()).toEqual([latest, '20261223120000_money_advice', '20261223130000_private_names', '20261223140000_chat', '20261223150000_delete_transactions', '20261223160000_family_login', '20261223170000_hide_transactions', '20261223180000_daily_card_mail', '20261223190000_card_payments', '20261223200000_utilities', '20261223210000_mcp_write', '20261223220000_two_logins', '20261224100000_yuebao_name', '20261224120000_open_source', '20270101000000_loans'])
  expect(await it.numbers()).toEqual(before)
  expect((await it.gaps()).map(([, ...gap]) => gap)).toEqual(gaps.map(([, ...gap]) => gap))
  const moved = (rows: typeof legs) => rows.map(([id, account, ...rest]) => JSON.stringify([id, account === 'alipay-fund' ? wallet : account, ...rest])).sort()
  expect(moved(await it.postings())).toEqual(moved(legs))
  expect(await it.db.account.findMany({ where: { id: { startsWith: 'alipay' } } })).toMatchObject([{ id: wallet, name: '余额宝', kind: 'wallet', mode: 'auto' }])

  // Startup closes the two open questions between the pockets: 7.00 left and 13.00 arrived from nowhere until then.
  await it.prepare()
  const after = await it.numbers()
  const same = (rows: typeof after) => rows.map(({ income, expense, returns }) => [income, expense, returns])
  expect(same(after)).toEqual(same(before))
  const closed = 1300 - 700
  expect(after.find(row => row.month === '2026-04')!.unrecorded).toBe(before.find(row => row.month === '2026-04')!.unrecorded - closed)
  if (name === 'both on one day') {
    expect(after.slice(4)).toEqual([{ ...before[4], unrecorded: before[4].unrecorded - closed }, ...before.slice(5)])
    expect(after.slice(0, 4)).toEqual(minus(before.slice(0, 4), closed))
    expect(await it.entries()).toEqual([['2026-06-30 15:04', 500_000, false]])
  }
  expect((await it.questions()).filter(title => title.startsWith('合成'))).toEqual([])
  expect(await it.db.startupTask.count()).toBe(0)
})

it.each([['alipay-fund', 'alipay-balance'], ['alipay-balance', 'alipay-fund']])('lets the only entry, of %s, count alone', async (pocket, other) => {
  const it = await ledger(previous, [[pocket, '2026-06-30', 300_000]])
  const before = await it.numbers()
  const state = await it.metrics.read()
  // The other pocket never had a balance, so net worth counted the sum of its rows. The entry now covers both.
  const rows = state.legs.get(other)!.reduce((sum, leg) => sum + Number(leg.cents), 0)
  expect(rows).not.toBe(0)
  it.upgrade()
  expect(await it.entries()).toEqual([['2026-06-30 23:59', 300_000, false]])
  expect(await it.numbers()).toEqual(minus(before, -rows))
  expect(await it.gaps()).toEqual([])
})

it('leaves one entry when a day had several, also for other accounts, and asks nothing new', async () => {
  const day = '2026-06-30'
  const it = await ledger(previous, [
    [wallet, day + ' 15:03', 499_900], [wallet, day, 0], ['alipay-fund', day + ' 15:04', 500_000], ['huabei', day + ' 09:00', -5000, true], ['huabei', day, -5000],
  ])
  expect((await it.gaps()).map(gap => gap[2])).toEqual([-499_900])
  const before = await it.numbers()
  it.upgrade()
  expect(await it.entries()).toEqual([[day + ' 15:04', 500_000, false]])
  expect(await it.db.balanceSnapshot.count({ where: { accountId: 'huabei' } })).toBe(1)
  expect(await it.gaps()).toEqual([])
  // The replaced 4,999.00 no longer shape the months before that day. The end of that day is unchanged.
  expect((await it.numbers()).map(row => row.worth)).toEqual(before.map(row => row.month === '2026-06' ? row.worth : row.worth - 499_900))
})

it('keeps what pointed at the old accounts', async () => {
  const it = await ledger(previous, filled['both on one day'])
  const decisions = async () => (await it.db.matchDecision.findMany({ orderBy: { id: 'asc' } })).map(({ id, winnerId, loserId, status }) => ({ id, winnerId, loserId, status }))
  const annotations = await it.db.classification.findMany({ orderBy: { transactionId: 'asc' }, select: { transactionId: true, categoryId: true } })
  const merged = await decisions()
  const parents = await it.db.transaction.findMany({ where: { parentId: { not: null } }, select: { id: true, parentId: true } })
  it.upgrade()
  await it.prepare()
  expect(await decisions()).toEqual(merged)
  expect(await it.db.transaction.findMany({ where: { parentId: { not: null } }, select: { id: true, parentId: true } })).toEqual(parents)
  expect(await it.db.classification.findMany({ orderBy: { transactionId: 'asc' }, select: { transactionId: true, categoryId: true } })).toEqual(annotations)
  expect(await it.db.recurringCharge.findMany()).toMatchObject([{ accountId: wallet }])
  expect((await it.db.ownerCorrection.findMany()).map(item => item.value)).toEqual([wallet, wallet])
  const everything = JSON.stringify([await it.db.ownerCorrection.findMany(), await it.db.matchDecision.findMany(), await it.postings()])
  expect(everything).not.toContain('alipay-fund')
  const row = async (counterparty: string) => transactionViews(it.db, (await it.db.transaction.findMany({ where: { counterparty, mergedIntoId: null } })).map(item => item.id))
  for (const name of ['合成口袋', '合成已答', '合成未答', '合成半边']) {
    const [view] = await row(name)
    expect([name, view.kind, view.state, view.reason, view.postings.map(leg => leg.account.name)]).toEqual([name, 'transfer', 'posted', null, ['余额宝', '余额宝']])
  }
  expect(await row('示例杂货店')).toMatchObject([{ state: 'posted', reason: null, postings: [{ accountId: wallet, amountCents: -2100 }] }])
  // A pair can still be taken apart and restored.
  const half = (await it.db.matchDecision.findFirstOrThrow({ where: { patch: { contains: '"in-transit"' }, status: 'auto' } }))
  expect(JSON.parse(half.patch!).legs[0].after.accountId).toBe(wallet)
  // Moves inside the account are listed but neither flow in nor out.
  const april = await it.metrics.account(wallet, '2026-04')
  expect(april.entries.map(entry => entry.counterparty)).toEqual(expect.arrayContaining(['合成口袋', '合成已答', '合成未答']))
  expect([april.inflow.cents, april.outflow.cents]).toEqual([0, 2100])
})

it('adds nothing when the same and a longer file are imported again', async () => {
  const it = await ledger(previous, filled['both on one day'])
  it.upgrade()
  await it.prepare()
  const count = await it.db.transaction.count()
  const numbers = await it.numbers()
  const payloads = (await it.db.observation.findMany({ where: { sourceRecord: { source: 'alipay' } } })).map(item => JSON.parse(item.payload))
  const line = (row: Record<string, string | number>) => [row.date, row.type, row.counterparty, '', row.description, row.direction, (Number(row.cents) / 100).toFixed(2), row.method, row.status, row.providerId, row.merchantRef, ''].map(String)
  const rows = payloads.map(line)
  await it.upload(['same.csv', csv(rows, { alipay: true, exportAt: '2026-07-01 08:00:00' })])
  expect(await it.db.transaction.count()).toBe(count)
  expect(await it.numbers()).toEqual(numbers)
  // The rows after the entry of that day still count.
  await it.upload(['longer.csv', csv([...rows, ['2026-06-30 20:00:00', '餐饮美食', '示例面馆', '', '合成晚餐', '支出', '1.00', '余额宝', '交易成功', 'late', '', '']], { alipay: true, exportAt: '2026-07-02 08:00:00' })])
  expect(await it.db.transaction.count()).toBe(count + 1)
  expect((await it.numbers()).at(-1)!.worth).toBe(numbers.at(-1)!.worth - 100)
  expect(await it.gaps()).toEqual([])
  expect((await it.db.account.findMany({ where: { id: { startsWith: 'alipay' } } })).map(item => item.id)).toEqual([wallet])
})

it('imports pocket moves in every order without a question', async () => {
  const row = (id: string, type: string, text: string, amount: string, method: string, ref = '', direction = '不计收支') =>
    ['2026-03-05 12:00:00', type, '合成账户', '', text, direction, amount, method, '交易成功', id, ref, '']
  const files: File[] = [
    ['a.csv', csv([row('1', '其他', '合成收款', '90.00', '余额', '', '收入'), row('2', '投资理财', '余额宝-自动转入', '90.00', '余额'), row('3', '投资理财', '余额宝-转出到余额', '5.00', '余额宝'),
      row('4', '账户存取', '提现-实时提现', '7.00', '余额宝'), row('5', '账户存取', '充值-普通充值', '8.00', '余额宝'), row('6', '投资理财', '余额宝-转出到银行卡', '20.00', card)], { alipay: true, exportAt: '2026-03-07 12:00:00' })],
    ['c.csv', csv([row('7', '账户存取', '提现-实时提现', '6.00', '', 'half'), row('2', '投资理财', '余额宝-自动转入', '90.00', '余额')], { alipay: true, exportAt: '2026-03-08 12:00:00' })],
    ['d.csv', csv([row('8', '投资理财', '余额宝-转入', '6.00', '', 'half'), row('9', '投资理财', '余额宝-转入', '3.00', '余额宝', 'told'), row('10', '账户存取', '提现-实时提现', '3.00', '', 'told')], { alipay: true, exportAt: '2026-03-09 12:00:00' })],
    ['cmb.pdf', debitPdf([{ date: '2026-03-05', cents: 2000, summary: '汇入汇款', party: '支付宝（中国）网络技术有限公司' }], { opening: 0 })],
  ]
  for (const order of permutations(files)) {
    const it = await ledger(template)
    await it.upload(...order)
    expect(await it.questions()).toEqual([])
    const state = await it.metrics.read()
    expect((await state.accountSummary(state.accounts.find(account => account.id === wallet)!, '2026-03-31')).balance.cents).toBe(9000 - 2000)
    expect((await it.numbers())[3]).toMatchObject({ worth: 9000, income: 9000, expense: 0, unrecorded: 0 })
    expect((await it.accounts.snapshot(wallet, { date: '2026-03-31', balanceCents: 7000 })).differenceCents).toBeNull()
    expect(state.accounts.map(account => account.id)).not.toContain('alipay-fund')
  }
})

it('lets the last typed balance of a day win, in every order', async () => {
  const day = '2026-06-30'
  const inputs = [{ date: day, balanceCents: 100 }, { date: day + 'T09:00', balanceCents: 200 }, { date: day + 'T21:00', balanceCents: 300 }]
  for (const order of permutations(inputs)) {
    const it = await ledger(template)
    await it.db.account.create({ data: { id: 'cash', name: '示例', kind: 'wallet' } })
    await it.db.balanceSnapshot.create({ data: { id: 'statement:x', accountId: 'cash', effectiveAt: day + ' 23:59:59.999', balanceCents: 5n } })
    await it.db.balanceSnapshot.create({ data: { id: 'other', accountId: 'cash', effectiveAt: '2026-06-29 08:00:00.000', balanceCents: 7n } })
    for (const input of order) {
      await it.accounts.snapshot('cash', input)
      const kept = await it.db.balanceSnapshot.findMany({ where: { accountId: 'cash', effectiveAt: { startsWith: day } } })
      expect(kept.map(item => [Number(item.balanceCents), item.id.startsWith('statement:')])).toEqual([[input.balanceCents, false]])
    }
    expect(await it.db.balanceSnapshot.count()).toBe(2)
  }
})

it('upgrades a wallet with only 余额宝, a manual one, holdings in both, and a new file', async () => {
  const only = await ledger(template)
  expect(only.upgrade()).toEqual([])
  const it = await ledger(previous, [['alipay-fund', '2026-06-30', 500_000]], `
    INSERT INTO securities (id, code, name, type, market) VALUES ('s', '900001', '合成', '混合型', 'fund');
    INSERT INTO holdings (id, accountId, securityId) VALUES ('h1', 'alipay-balance', 's'), ('h2', 'alipay-fund', 's');
    INSERT INTO holding_trades (id, holdingId, type, date, shares, amountCents, feeCents) VALUES ('t', 'h2', 'buy', '2026-01-01', 1, 1, 0);
    UPDATE accounts SET mode = 'manual' WHERE id = 'alipay-fund';`)
  it.upgrade()
  expect(await it.db.holdingTrade.findMany()).toMatchObject([{ holdingId: 'h1' }])
  expect(await it.db.account.findUnique({ where: { id: wallet } })).toMatchObject({ mode: 'auto' })
  const fund = await ledger(previous, [['alipay-fund', '2026-06-30', 500_000]], `PRAGMA foreign_keys = OFF;
    UPDATE postings SET accountId = 'alipay-fund' WHERE accountId = 'alipay-balance'; DELETE FROM accounts WHERE id = 'alipay-balance';`)
  fund.upgrade()
  expect(await fund.entries()).toEqual([['2026-06-30 23:59', 500_000, false]])
  expect(await fund.db.account.findMany({ where: { id: { startsWith: 'alipay' } } })).toMatchObject([{ id: wallet, name: '余额宝', kind: 'wallet' }])
})
