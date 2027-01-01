import 'reflect-metadata'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { connect } from '../../database'
import type { Prisma } from '../../generated/client'
import { applyStatements } from '../../ingest/ledger'
import { csv, row } from '../../ingest/fixtures.test-helper'
import { unpack } from '../../ingest/archive'
import type { InvestmentSource } from '../../ports'
import { AccountsModule, AccountsService } from '../accounts/accounts.module'
import { CategoriesService } from '../categories/categories.service'
import { CategoriesModule } from '../categories/categories.module'
import { dashboardInbox } from '../categories/inbox'
import { BooksCheck } from '../journal/check'
import { expectSameBooks } from '../journal/compare.test-helper'
import { OverviewModule } from '../overview/overview.module'
import { SettingsModule, SettingsService } from '../settings/settings.module'
import { amount, MetricsService } from './metrics.service'
import { contract, list } from './contract.test-helper'

let directory: string
let seed: string
let db: Awaited<ReturnType<typeof connect>>
let categories: CategoriesService
let metrics: MetricsService
let accounts: AccountsService

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'ledger-m2-test-'))
  seed = join(directory, 'seed.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + seed } })
}, 15000)
beforeEach(async () => {
  const path = join(await mkdtemp(join(directory, 'case-')), 'db.sqlite')
  await copyFile(seed, path)
  db = await connect('file:' + path)
  categories = new CategoriesService(db)
  metrics = new MetricsService(db)
  accounts = new AccountsService(db, metrics)
})
afterEach(async () => {
  try {
    // The reference has its trades in a fake only. journal.test.ts compares the same seeds with real ones.
    await expectSameBooks(db, ['agrees with independent chronological replay on 256 seeded SQLite ledgers'])
  } finally { await db.$disconnect() }
})
afterAll(async () => { await rm(directory, { recursive: true, force: true }) })

const cash = { id: 'cash', name: 'Cash', kind: 'bank' }
const date = (day: string, time = '09:00:00') => day + ' ' + time
function entry(id: string, on: string, kind: string, cents: number, data: Partial<Prisma.TransactionCreateManyInput> = {}): Prisma.TransactionCreateManyInput {
  return { id, effectiveAt: on, amountCents: BigInt(cents), kind, state: 'posted', currency: 'CNY', counterparty: id, description: '', ...data }
}
async function insert(rows: Prisma.TransactionCreateManyInput[], legs = true) {
  for (let i = 0; i < rows.length; i += 80) {
    const batch = rows.slice(i, i + 80)
    await db.transaction.createMany({ data: batch })
    if (legs) await db.posting.createMany({ data: batch.map(row => ({
      accountId: cash.id, transactionId: row.id, effectiveAt: row.effectiveAt,
      currency: 'CNY', amountCents: BigInt(row.amountCents) * (row.kind === 'expense' ? -1n : 1n),
    })) })
  }
}
/** For figures of a fake, which is in no table. The journal reads the trades themselves, see side-duties.test.ts. */
const source = async () => 'sums' as const
function investment(overrides: Partial<InvestmentSource> = {}): InvestmentSource {
  return {
    async valueAt() { return amount(0) }, async heldAt() { return new Map() }, async returnBetween() { return amount(0) }, async adjustmentsBetween() { return amount(0) },
    async linkedTransactionIds() { return [] }, async clearing() { return [] }, ...overrides,
  }
}

it('matches every November design category, balance, surplus and savings amount', async () => {
  await db.account.create({ data: cash })
  await accounts.snapshot(cash.id, { date: '2026-09-30', balanceCents: 84_654_600 })
  const groups = [
    ['housing', '住房物业', 420000], ['food', '餐饮美食', 382000], ['shopping', '日用百货', 296000],
    ['leisure', '文化休闲', 112000], ['transport', '交通出行', 98000], ['subscriptions', '软件订阅', 42000],
    ['services', '生活服务', 34000], ['social', '公益捐赠', 23600], ['health', '医疗健康', 21000],
  ] as const
  const rows = groups.flatMap(([, category, value], index) =>
    Array.from({ length: 14 }, (_, i) => entry(`purchase-${index}-${i}`, date('2026-11-15'), 'expense',
      i === 13 ? value - 13 * Math.floor(value / 14) : Math.floor(value / 14), { category })),
  )
  await insert([
    entry('oct', date('2026-10-31'), 'expense', 1_310_000),
    entry('salary', date('2026-11-01'), 'income', 3_600_000, { category: '工资' }),
    entry('reimbursement', date('2026-11-01'), 'income', 260_000, { category: '报销' }), ...rows,
  ])
  await categories.initialize()
  const service = new MetricsService(db, { source, investments: investment({
    async valueAt(day) { return amount(day < '2026-11-01' ? 42_358_600 : 42_680_000) },
    async returnBetween(from, to) { return amount(from <= '2026-11-30' && to >= '2026-11-30' ? 321_400 : 0) },
  }) })
  const overview = await service.overview('month', '2026-11')
  expect(overview.income).toMatchObject({ value: amount(3_860_000), reimbursementCents: 260_000 })
  expect(overview.expense).toMatchObject({ value: amount(1_428_600), count: 126, dailyAverageCents: 47_620, changeRate: 118600 / 1310000 })
  expect(overview.surplus.value.cents).toBe(2_431_400)
  expect(overview.savings.rate).toBeCloseTo(0.630, 3)
  expect(overview.savings.aboveTargetCents).toBe(501_400)
  expect(overview.netWorth).toMatchObject({ change: amount(2_752_800), total: amount(128_456_000), bridge: { unexplained: amount(0) } })
  const summary = (await service.read()).categorySummary('2026-11', 'expense')
  expect(summary.categories.map(({ id, cents }) => [id, cents])).toEqual(groups.map(([id, , cents]) => [id, cents]))
  expect(summary.fixed).toMatchObject({ cents: 462000, share: 462000 / 1428600 })
  expect((await service.overview('quarter', '2026-11')).expense.value.cents).toBe(2_738_600)
  expect((await service.overview('year', '2026-11')).expense.value.cents).toBe(2_738_600)
})

it('excludes merged, transfer, void and unresolved events and inherits the original category across refund months', async () => {
  await db.account.create({ data: cash })
  await insert([
    entry('original', date('2026-01-02'), 'expense', 10000, { category: '餐饮美食' }),
    entry('refund1', date('2026-02-02'), 'refund', 3000, { parentId: 'original' }),
    entry('refund2', date('2026-03-02'), 'refund', 7000, { parentId: 'original' }),
    entry('copy', date('2026-01-02'), 'expense', 10000, { mergedIntoId: 'original' }),
    entry('transfer', date('2026-01-09'), 'transfer', 900000),
    entry('void', date('2026-01-09'), 'expense', 900000, { state: 'voided' }),
    entry('unresolved', date('2026-01-09'), 'income', 900000, { state: 'unresolved' }),
  ], false)
  await categories.initialize()
  const [jan, feb, mar] = await Promise.all(['01', '02', '03'].map(month => metrics.overview('month', '2026-' + month)))
  expect([jan, feb, mar].map(result => result.expense.value.cents)).toEqual([10000, -3000, -7000])
  expect(jan.income.value).toEqual(amount(0, 'unresolved_rows'))
  expect(jan.savings.rate).toBeNull()
  expect(jan.netWorth.total.reasons).toContain('investments_missing')
  const result = await categories.transactions({ category: 'food', q: 'refund', pageSize: '1', page: '2' })
  expect(result.total).toBe(2)
  expect(result.entries.map(row => row.id)).toEqual(['refund1'])
  expect(await categories.byIds(['copy', 'unknown'])).toEqual([expect.objectContaining({
    id: 'original', mergedCopies: [expect.objectContaining({ id: 'copy' })],
  })])
})

it('replays only postings after a timed snapshot, lets a date-only one replace it, and creates one gap', async () => {
  await db.account.create({ data: cash })
  await accounts.snapshot(cash.id, { date: '2026-01-01', balanceCents: 10000 })
  await insert([
    entry('first', date('2026-01-10'), 'income', 2000),
    entry('last', date('2026-01-10', '15:00:00'), 'expense', 1000),
  ])
  expect(await accounts.snapshot(cash.id, { date: '2026-01-10T12:00', balanceCents: 13000 })).toEqual({ computedCents: 12000, differenceCents: 1000 })
  expect((await metrics.account(cash.id, '2026-01')).account.balance.cents).toBe(12000)
  expect(await accounts.snapshot(cash.id, { date: '2026-01-10', balanceCents: 12000 })).toEqual({ computedCents: 11000, differenceCents: 1000 })
  expect(await db.balanceSnapshot.count()).toBe(2)
  const contributor = dashboardInbox(db, categories, metrics)
  const gaps = (await contributor.list()).filter(item => item.type === 'balance_gap')
  expect(gaps).toHaveLength(1)
  await contributor.act(gaps[0].id, { action: 'acknowledge' })
  expect((await contributor.list()).filter(item => item.type === 'balance_gap')).toHaveLength(0)
  await insert([entry('no-time', '2026-02-06', 'income', 500)])
  expect(await accounts.snapshot(cash.id, { date: '2026-02-06T12:00', balanceCents: 12000 })).toEqual({ computedCents: null, differenceCents: null })
  expect((await contributor.list()).filter(item => item.type === 'balance_gap')).toHaveLength(1)
})

it('reports which accounts never had a real balance and keeps only the latest number of a day', async () => {
  await db.account.createMany({ data: [cash, { id: 'wallet', name: 'Wallet', kind: 'wallet' }, { id: 'card', name: 'Card', kind: 'liability' },
    { id: 'fund', name: 'Fund', kind: 'invest' }] })
  await insert([
    entry('morning', date('2026-10-05'), 'expense', 3000), entry('noon', date('2026-10-05', '12:30:00'), 'expense', 500),
    entry('evening', date('2026-10-05', '20:00:00'), 'expense', 700),
  ], false)
  await db.posting.createMany({ data: [['morning', '09:00:00', -3000n], ['noon', '12:30:00', -500n], ['evening', '20:00:00', -700n]].map(([id, time, cents]) => ({
    transactionId: String(id), accountId: 'wallet', amountCents: BigInt(cents), currency: 'CNY', effectiveAt: date('2026-10-05', String(time)) })) })
  const service = new MetricsService(db, { investments: investment() })
  const since = async () => Object.fromEntries((await service.accounts('2026-10')).groups.flatMap(group => group.accounts).map(item => [item.id, item.balanceSince]))
  const missing = async () => (await service.overview('month', '2026-10')).accountGroups.flatMap(group => group.missingBalances)
  const wallet = async () => (await service.account('wallet', '2026-10')).account
  const gaps = async () => (await dashboardInbox(db, categories, service).list()).filter(item => item.type === 'balance_gap')
  expect(await since()).toEqual({ cash: null, wallet: null, card: null, fund: null })
  expect(await missing()).toEqual(['Cash', 'Wallet', 'Card'])
  expect((await wallet()).balance).toEqual(amount(-4200, 'unverified_account'))

  await accounts.snapshot('card', { date: '2026-10-05', balanceCents: -12345 })
  expect((await service.overview('month', '2026-10')).netWorth.liabilities.cents).toBe(-12345)
  await accounts.snapshot('wallet', { date: '2026-10-05T12:00', balanceCents: 99000 })
  expect(await wallet()).toMatchObject({ balance: amount(97800), balanceSince: '2026-10-05', toVerify: false })
  // The first number was a typing mistake. The second one of the day replaces it and leaves no difference to check.
  await accounts.snapshot('wallet', { date: '2026-10-05T13:00', balanceCents: 9000 })
  expect(await wallet()).toMatchObject({ balance: amount(8300), toVerify: false })
  await accounts.snapshot('wallet', { date: '2026-10-05T13:00', balanceCents: 9100 })
  expect(await wallet()).toMatchObject({ balance: amount(8400), toVerify: false })
  await accounts.snapshot('card', { date: '2026-10-05', balanceCents: -22345 })
  expect(await db.balanceSnapshot.count()).toBe(2)
  expect(await gaps()).toEqual([])
  expect(await missing()).toEqual(['Cash'])
  expect(await since()).toEqual({ cash: null, wallet: '2026-10-05', card: '2026-10-05', fund: null })
})

describe('months before the first balance', () => {
  const year = Array.from({ length: 12 }, (_, index) => `2025-${String(index + 1).padStart(2, '0')}`)
  const returns = 700
  const service = () => new MetricsService(db, { source, investments: investment({
    async valueAt(day) { return amount(100000 + returns * year.filter(month => month + '-28' <= day).length) },
    async returnBetween(from, to) { return amount(returns * year.filter(month => month + '-28' >= from && month + '-28' <= to).length) },
  }) })
  const book = async (id: string, on: string, kind: string, legs: [string, number][]) => {
    await db.transaction.create({ data: entry(id, on, kind, Math.abs(legs[0][1])) })
    await db.posting.createMany({ data: legs.map(([accountId, cents]) => ({ transactionId: id, accountId, amountCents: BigInt(cents), currency: 'CNY', effectiveAt: on })) })
  }
  const balances = async (id: string) => Promise.all(year.map(async month => (await service().account(id, month)).account.balance))
  const seedYear = async () => {
    await db.account.createMany({ data: [cash, { id: 'wallet', name: 'Wallet', kind: 'wallet' }, { id: 'card', name: 'Card', kind: 'liability' }] })
    for (const [index, month] of year.entries()) {
      if (index < 2) continue
      await book('pay' + month, date(month + '-03'), 'income', [['cash', 50000 + index]])
      await book('move' + month, date(month + '-04'), 'transfer', [['cash', -9000], ['wallet', 9000]])
      await book('meal' + month, date(month + '-10'), 'expense', [['wallet', -7000 - 10 * index]])
      await book('shop' + month, month + '-20', 'expense', [['card', -3000 - index]])
    }
  }
  const checkBridge = async (adjusted: Record<string, number>) => {
    for (const month of year) {
      const { netWorth, income, expense } = await service().overview('month', month)
      const { bridge } = netWorth
      expect([month, bridge.adjustments]).toEqual([month, amount(adjusted[month] ?? 0)])
      expect([month, netWorth.change.cents]).toEqual([month, income.value.cents! - expense.value.cents! + bridge.investmentReturn.cents! + bridge.adjustments.cents!])
      expect([month, bridge.unexplained, netWorth.total.partial]).toEqual([month, amount(0), false])
    }
  }

  it('follow from it for wallets, bank cards and credit cards, and the bridge closes in every month', async () => {
    await seedYear()
    await accounts.snapshot('cash', { date: '2025-08-15', balanceCents: 900000 })
    await accounts.snapshot('wallet', { date: '2025-10-04T12:00', balanceCents: 80000 })
    await accounts.snapshot('card', { date: '2025-12-31', balanceCents: -40000 })
    await checkBridge({})
    const wallet = await balances('wallet')
    expect(wallet[9]).toEqual(amount(80000 - 7090))
    expect(wallet[8]).toEqual(amount(80000 - 9000))
    expect(wallet[7]).toEqual(amount(80000 - 9000 - 9000 + 7080))
    expect(wallet[0]).toEqual(wallet[1])
    const card = await balances('card')
    expect(card[11]).toEqual(amount(-40000))
    expect(card[10]).toEqual(amount(-40000 + 3011))
    const detail = await service().account('card', '2025-12')
    expect(detail.change).toEqual(amount(-3011))
    expect(detail.series.at(-2)?.value).toEqual(card[10])
    const before = (await service().accounts('2025-03')).groups.flatMap(group => group.accounts)
    expect(before.map(item => [item.toVerify, item.balance.partial])).toEqual([[false, false], [false, false], [false, false]])
    expect((await service().overview('month', '2025-12')).netWorth.yearChange.partial).toBe(false)
    // A later balance that differs from the rows is a difference of its own month only.
    await accounts.snapshot('wallet', { date: '2025-11-30', balanceCents: Number(wallet[10].cents) + 1234 })
    await checkBridge({ '2025-11': 1234 })
  })

  it('do not depend on the order in which two balances are entered', async () => {
    await seedYear()
    for (const id of ['cash', 'card']) await accounts.snapshot(id, { date: '2025-06-30', balanceCents: -5000 })
    const june = { date: '2025-06-30', balanceCents: 30000 }, october = { date: '2025-10-31', balanceCents: 40000 }
    await accounts.snapshot('wallet', october)
    await checkBridge({})
    await accounts.snapshot('wallet', june)
    const reversed = await balances('wallet')
    expect(reversed[5]).toEqual(amount(30000))
    expect(reversed[4]).toEqual(amount(30000 - 9000 + 7050))
    expect(reversed[9]).toEqual(amount(40000))
    const gap = 40000 - 30000 - [6, 7, 8, 9].reduce((sum, index) => sum + 2000 - 10 * index, 0)
    await checkBridge({ '2025-10': gap })
    await db.balanceSnapshot.deleteMany({ where: { accountId: 'wallet' } })
    await accounts.snapshot('wallet', june)
    await accounts.snapshot('wallet', october)
    expect(await balances('wallet')).toEqual(reversed)
  })

  it('stay unknown for manual accounts and accounts without rows, and unchanged without any balance', async () => {
    await db.account.createMany({ data: [{ ...cash, mode: 'manual' }, { id: 'empty', name: 'Empty', kind: 'bank' }, { id: 'none', name: 'None', kind: 'wallet' },
      { id: 'usd', name: 'USD card', kind: 'liability', currency: 'USD' }] })
    await book('meal', date('2025-03-01'), 'expense', [['none', -500]])
    await db.transaction.create({ data: entry('abroad', date('2025-03-01'), 'expense', 300, { currency: 'USD' }) })
    await db.posting.create({ data: { transactionId: 'abroad', accountId: 'usd', amountCents: -300n, currency: 'USD', effectiveAt: date('2025-03-01') } })
    for (const id of ['cash', 'empty']) await accounts.snapshot(id, { date: '2025-06-10', balanceCents: 6000 })
    await accounts.snapshot('usd', { date: '2025-06-10', balanceCents: -900 })
    for (const id of ['cash', 'empty']) {
      expect((await balances(id)).slice(4, 6)).toEqual([amount(null, 'unverified_account'), amount(6000)])
    }
    expect((await balances('usd'))[4]).toEqual(amount(-300, 'unverified_account'))
    expect((await balances('none'))[5]).toEqual(amount(-500, 'unverified_account'))
    expect((await service().overview('month', '2025-06')).netWorth.bridge.adjustments).toEqual(amount(12000, 'foreign_liability'))
  })
})

it.each([
  ['buy', -10100, 10000, -100], ['sell', 9900, -10000, -100], ['dividend', 1000, 0, 1000],
] as const)('reconciles %s and fees in both cash/trade date orders and exposes a missing leg', async (kind, cashEffect, market, pnl) => {
  await db.account.createMany({ data: [cash, { id: 'in-transit', name: 'Transit', kind: 'clearing' }, { id: 'invest', name: 'Invest', kind: 'invest' }] })
  await accounts.snapshot(cash.id, { date: '2025-12-31', balanceCents: 50000 })
  for (const cashFirst of [true, false]) {
    const cashDate = cashFirst ? '2026-01-31' : '2026-02-01'
    const tradeDate = cashFirst ? '2026-02-01' : '2026-01-31'
    const fee = kind === 'dividend' ? 0 : -100
    const id = 'linked'
    await insert([entry(id, cashDate, kind === 'buy' ? 'expense' : 'income', Math.abs(cashEffect - fee)),
      entry('linked:fee', cashDate, 'fee', fee, { parentId: id })], false)
    await db.posting.createMany({ data: [
      { accountId: cash.id, transactionId: id, amountCents: BigInt(cashEffect - fee), effectiveAt: cashDate, currency: 'CNY' },
      { accountId: cash.id, transactionId: 'linked:fee', amountCents: BigInt(fee), effectiveAt: cashDate, currency: 'CNY' },
      { accountId: 'invest', transactionId: id, amountCents: BigInt(-cashEffect), effectiveAt: cashDate, currency: 'CNY' },
    ] })
    const service = new MetricsService(db, { source, investments: investment({
      async valueAt(day) { return amount(50000 + (day >= tradeDate ? market : 0)) },
      async returnBetween(from, to) { return amount(tradeDate >= from && tradeDate <= to ? pnl : 0) },
      async linkedTransactionIds() { return [id, 'linked:fee'] },
      async clearing() { return [{ date: cashDate, cents: -cashEffect }, { date: tradeDate, cents: cashEffect }] },
    }) })
    const [jan, feb] = await Promise.all([service.overview('month', '2026-01'), service.overview('month', '2026-02')])
    expect(jan.netWorth.total.cents).toBe(100000 + (cashFirst ? 0 : pnl))
    expect(feb.netWorth.total.cents).toBe(100000 + pnl)
    for (const overview of [jan, feb]) {
      expect(overview.netWorth.bridge.unexplained.cents).toBe(0)
      expect(overview.income.value.cents).toBe(0)
      expect(overview.expense.value.cents).toBe(0)
    }
    await db.posting.deleteMany({ where: { transactionId: id, accountId: cash.id } })
    const broken = await service.overview('month', cashDate.slice(0, 7))
    expect(broken.netWorth.bridge.unexplained.cents).toBe(-(cashEffect - fee))
    await db.posting.deleteMany()
    await db.transaction.delete({ where: { id: 'linked:fee' } })
    await db.transaction.delete({ where: { id } })
  }
})

it('keeps a USD-only credit-card snapshot partial until the owner enters integer CNY cents', async () => {
  const card = await accounts.write({ name: 'USD card', group: 'credit', mode: 'semi', currency: 'USD' })
  await accounts.snapshot(card.id, { date: '2026-11-30', balanceCents: -2000 })
  expect((await metrics.account(card.id, '2026-11')).account.balance.cents).toBe(-2000)
  const service = new MetricsService(db, { investments: investment() })
  expect((await service.overview('month', '2026-11')).netWorth.total.reasons).toContain('foreign_liability')
  const contributor = dashboardInbox(db, categories, metrics)
  const [item] = (await contributor.list()).filter(item => item.type === 'foreign_liability')
  await contributor.act(item.id, { action: 'set_cny', value: '14500' })
  expect((await service.overview('month', '2026-11')).netWorth.total).toEqual(amount(-14500))
  expect((await contributor.list()).filter(item => item.type === 'foreign_liability')).toEqual([])
})

it('retains owner fields through rebuilt postings, merged IDs, and prioritized rule changes', async () => {
  const old = csv([row({ id: 'stable', detail: 'initial' })], { exportAt: '2026-03-01 00:00:00' })
  const newer = csv([row({ id: 'stable', detail: 'revised' })], { exportAt: '2026-04-01 00:00:00' })
  const importStatement = async (id: string, bytes: Buffer) => {
    await db.importBatch.create({ data: { id, filename: 'fixture.csv', status: 'completed' } })
    const [{ statement }] = await unpack('a.csv', bytes)
    await db.$transaction(async tx => {
      await applyStatements(tx, id, [{ hash: id, statement }])
      const ids = await tx.transaction.findMany({ select: { id: true } })
      await categories.categorizer.run(tx, ids.map(row => row.id))
    })
  }
  await importStatement('first', old)
  const event = await db.transaction.findFirstOrThrow()
  const base = { field: 'description', op: 'contains', value: 'initial' } as const
  await categories.rule({ ...base, categoryId: 'food-1', priority: 10 }, '2026-01')
  const winner = await categories.rule({ ...base, categoryId: 'shopping-1', priority: 1 }, '2026-01')
  expect((await categories.byIds([event.id]))[0].categoryId).toBe('shopping-1')
  await categories.deleteRule(winner.id)
  expect((await categories.byIds([event.id]))[0].categoryId).toBe('food-1')
  await categories.patch(event.id, { categoryId: 'housing-1', note: 'owner note' })
  await importStatement('second', newer)
  expect((await categories.byIds([event.id]))[0]).toMatchObject({ description: 'revised', categoryId: 'housing-1', note: 'owner note', categorySource: 'user' })
  await insert([entry('alternate', date('2026-03-01'), 'expense', 10)], false)
  await categories.patch('alternate', { note: 'newer copy note' })
  await db.transaction.update({ where: { id: 'alternate' }, data: { mergedIntoId: event.id } })
  expect((await categories.byIds(['alternate']))[0]).toMatchObject({ id: event.id, categoryId: 'housing-1', note: 'newer copy note' })
})

it('checks every HTTP response against the shared contract and times it with 20,000 events', async () => {
  await db.account.create({ data: cash })
  await insert(Array.from({ length: 20000 }, (_, index) => entry(
    'fixture-' + index, date('2026-' + String(index % 12 + 1).padStart(2, '0') + '-07'), 'expense', 100,
    { category: index === 0 ? null : '餐饮美食', ...(index === 1 ? { mergedIntoId: 'fixture-0' } : {}) },
  )))
  await categories.initialize()
  const settings = new SettingsService(db, {})
  @Module({ imports: [
    OverviewModule.register(metrics), AccountsModule.register(accounts, metrics),
    CategoriesModule.register(categories, metrics), SettingsModule.register(settings, new BooksCheck(db, directory)),
  ] })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false })
  try {
    await app.listen(0, '127.0.0.1')
    const origin = await app.getUrl()
    const timings: [string, number][] = []
    const api = async <T>(method: string, path: string, check: (response: unknown) => T, body?: unknown) => {
      const start = performance.now()
      const response = await fetch(origin + '/api' + path, {
        method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      })
      const result: unknown = await response.json()
      const duration = performance.now() - start
      timings.push([method + ' ' + path.replace(/[a-f0-9-]{36}/g, ':id'), Number(duration.toFixed(1))])
      expect(response.status).toBe(method === 'POST' ? 201 : 200)
      expect(duration).toBeLessThan(method === 'GET' ? 1000 : 5000)
      return check(result)
    }
    const summary = await api('GET', '/overview?month=2026-11', contract.overview)
    expect(summary.expense.count).toBe(1666)
    expect(summary.income.value.cents).toBe(0)
    expect(summary.netWorth.investments.cents).toBeNull()
    expect(summary.savings.rate).toBeNull()
    await api('GET', '/overview?month=2026-11&period=quarter', contract.overview)
    await api('GET', '/overview?month=2026-11&period=year', contract.overview)
    const page = await api('GET', '/transactions?month=2026-01&category=food&q=fixture&pageSize=100', contract.transactions)
    expect(page.entries).toHaveLength(100)
    const copy = await api('PATCH', '/transactions/fixture-1', contract.transaction, { note: 'A note', categoryId: 'food-1' })
    expect(copy).toMatchObject({ id: 'fixture-0', note: 'A note', originalAmountCents: null, mergedCopies: [{ id: 'fixture-1' }] })
    await api('GET', '/accounts?month=2026-11', contract.accounts)
    const created = await api('POST', '/accounts', contract.accountSummary, { name: 'New', group: 'bank', mode: 'manual' })
    expect(created.balance.cents).toBeNull()
    await api('PATCH', '/accounts/' + created.id, contract.accountSummary, { institution: 'Synthetic Bank' })
    const first = await api('POST', '/accounts/' + created.id + '/snapshots', contract.snapshot, { date: '2026-10-02', balanceCents: 0 })
    expect(first).toEqual({ computedCents: null, differenceCents: null })
    const second = await api('POST', '/accounts/' + created.id + '/snapshots', contract.snapshot, { date: '2026-10-03', balanceCents: 0 })
    expect(second).toEqual({ computedCents: 0, differenceCents: 0 })
    const detail = await api('GET', '/accounts/' + created.id + '?month=2026-11', contract.accountDetail)
    expect(detail.account.balance.cents).toBe(0)
    await api('GET', '/accounts/cash?month=2026-11', contract.accountDetail)
    expect(await api('GET', '/categories', list(contract.node))).toHaveLength(12)
    await api('GET', '/categories/summary?month=2026-11&kind=expense', contract.categorySummary)
    await api('GET', '/categories/food?month=2026-11', contract.categoryDetail)
    expect(await api('GET', '/rules', list(contract.rule))).toEqual([])
    const rule = await api('POST', '/rules', contract.rule, { field: 'counterparty', op: 'contains', value: 'fixture', categoryId: 'food-1' })
    await api('PATCH', '/rules/' + rule.id, contract.rule, { categoryId: 'food-2' })
    await api('DELETE', '/rules/' + rule.id, contract.ok)
    const people = [{ id: 1, name: '我' }, { id: 2, name: '家人' }]
    expect(await api('GET', '/settings', contract.settings)).toEqual({ savingsTarget: 0.5, aiEnabled: false, chatEnabled: false, aiConfigured: false, aiKeySource: null, people, province: null, petrolProvince: null })
    expect(await api('PATCH', '/settings', contract.settings, { savingsTarget: 0 })).toEqual({ savingsTarget: 0, aiEnabled: false, chatEnabled: false, aiConfigured: false, aiKeySource: null, people, province: null, petrolProvince: null })
    const inbox = dashboardInbox(db, categories, metrics)
    await db.transaction.create({ data: entry('unrated', date('2026-11-07'), 'expense', 100) })
    const start = performance.now()
    const item = list(contract.inboxItem)(await inbox.list()).find(item => item.title === 'unrated')!
    timings.push(['Inbox contributor list', Number((performance.now() - start).toFixed(1))])
    const actStart = performance.now()
    await inbox.act(item.id, { action: 'category:expense', value: 'food-3' })
    timings.push(['Inbox contributor action', Number((performance.now() - actStart).toFixed(1))])
    const invalid = await fetch(origin + '/api/overview?month=bad')
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ message: 'Invalid month' })
    console.info('Route milliseconds with 20,000 events', JSON.stringify(timings))
  } finally {
    await app.close()
  }
}, 55000)

it('bounds regex evaluation and keeps a provider fallback when the earlier rule times out', async () => {
  const base = { field: 'counterparty', op: 'regex', categoryId: 'shopping-1' } as const
  await expect(categories.rule({ ...base, value: '[' }, '2026-11')).rejects.toThrow('Invalid regex')
  await expect(categories.rule({ ...base, value: 'x'.repeat(129) }, '2026-11')).rejects.toThrow('Regex is too long')
  await insert([
    entry('long', date('2026-11-10'), 'expense', 2000, { counterparty: 'a'.repeat(450) + '!', category: '餐饮美食' }),
    entry('normal', date('2026-11-10'), 'expense', 1000, { counterparty: 'Synthetic shop', category: '餐饮美食' }),
  ], false)
  await categories.rule({ ...base, value: '^(a+)+$', priority: 1 }, '2026-11')
  await categories.rule({ ...base, value: '^Synthetic', priority: 2 }, '2026-11')
  const rows = await categories.byIds(['long', 'normal'])
  expect(rows.map(({ categoryId, categorySource }) => [categoryId, categorySource])).toEqual([
    ['food', 'provider'], ['shopping-1', 'rule'],
  ])
})

it('keeps manual balances snapshot-only and threads pending-match, upcoming and inbox ports', async () => {
  await db.account.create({ data: { ...cash, mode: 'manual' } })
  await accounts.snapshot(cash.id, { date: '2026-10-31', balanceCents: 10000 })
  await insert([entry('manual-import', date('2026-11-02'), 'income', 1000)])
  expect((await metrics.account(cash.id, '2026-11')).account.balance.cents).toBe(10000)
  const upcoming = jest.fn(async () => [])
  const service = new MetricsService(db, { investments: investment(), unmatchedMonths: async () => ['2026-11'],
    upcoming: { next: upcoming }, inboxCount: async () => 3 })
  const result = await service.overview('month', '2026-11')
  expect(result.inboxCount).toBe(3)
  expect(upcoming).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 14)
  expect(result.income.value).toEqual(amount(1000, 'unmatched_candidates'))
  expect(result.netWorth.total).toEqual(amount(10000, 'unmatched_candidates'))
})

describe('edge cases', () => {
  it('uses the converted USD ledger balance for net worth and asks again after later activity', async () => {
    const card = await accounts.write({ name: 'USD', group: 'credit', mode: 'semi', currency: 'USD' })
    const service = new MetricsService(db, { investments: investment() })
    const inbox = dashboardInbox(db, categories, service)
    const usd = async (id: string, date: string) => {
      await insert([entry(id, date, 'expense', 1000, { currency: 'USD' })], false)
      await db.posting.create({ data: { transactionId: id, accountId: card.id, amountCents: -1000n, currency: 'USD', effectiveAt: date } })
    }
    await usd('first', '2026-09-01')
    await accounts.snapshot(card.id, { date: '2026-09-30', balanceCents: -1000 })
    const initial = (await inbox.list()).find(item => item.type === 'foreign_liability')!
    await inbox.act(initial.id, { action: 'set_cny', value: '7000' })
    expect((await service.overview('month', '2026-09')).netWorth.total).toEqual(amount(-7000))
    await usd('later', '2026-10-01')
    expect((await service.overview('month', '2026-10')).netWorth.total.reasons).toContain('foreign_liability')
    const later = (await inbox.list()).filter(item => item.type === 'foreign_liability')
    expect(later).toHaveLength(1)
    expect(later[0].month).toBe('2026-10')
    await inbox.act(later[0].id, { action: 'set_cny', value: '-13900' })
    expect((await service.overview('month', '2026-09')).netWorth.total).toEqual(amount(-7000))
    expect((await service.overview('month', '2026-10')).netWorth.total).toEqual(amount(-13900))
    expect((await inbox.list()).filter(item => item.type === 'foreign_liability')).toEqual([])
  })

  it('keeps missing pre-cutoff balances visibly unverified even with known assets', async () => {
    await db.account.createMany({ data: [cash, { id: 'later-snapshot', name: 'Later snapshot', kind: 'bank' },
      { id: 'later-posting', name: 'Later posting', kind: 'bank' }] })
    await accounts.snapshot(cash.id, { date: '2026-08-31', balanceCents: 5000 })
    await accounts.snapshot('later-snapshot', { date: '2026-10-31', balanceCents: 7000 })
    await insert([entry('later-event', '2026-11-01', 'income', 100)], false)
    await db.posting.create({ data: { transactionId: 'later-event', accountId: 'later-posting', amountCents: 100n, currency: 'CNY', effectiveAt: '2026-11-01' } })
    const service = new MetricsService(db, { investments: investment() })
    const result = await service.overview('month', '2026-09')
    expect(result.netWorth.total).toEqual(amount(5000, 'unverified_account'))
    expect(result.netWorth.bridge.opening).toEqual(amount(5000, 'unverified_account'))
    expect(result.netWorth.series.at(-1)?.value).toEqual(amount(5000, 'unverified_account'))
    expect(result.netWorth.changeRate).toBeNull()
  })

  it('clears the timed snapshot ambiguity after acknowledgement', async () => {
    await db.account.create({ data: cash })
    await insert([entry('day', '2026-10-01', 'income', 100)])
    await accounts.snapshot(cash.id, { date: '2026-10-01T12:00', balanceCents: 5000 })
    const service = new MetricsService(db, { investments: investment() })
    const inbox = dashboardInbox(db, categories, service)
    expect((await service.account(cash.id, '2026-10')).account.balance.partial).toBe(true)
    const gap = (await inbox.list()).find(item => item.type === 'balance_gap')!
    await inbox.act(gap.id, { action: 'acknowledge' })
    expect((await service.account(cash.id, '2026-10')).account.balance).toEqual(amount(5100))
    expect((await service.overview('month', '2026-10')).netWorth.total).toEqual(amount(5100))
  })

  it('offers signed CNY conversion for a foreign asset', async () => {
    const asset = await accounts.write({ name: 'EUR bank', group: 'bank', mode: 'manual', currency: 'EUR' })
    await accounts.snapshot(asset.id, { date: '2026-10-31', balanceCents: 3000 })
    const service = new MetricsService(db, { investments: investment() })
    const inbox = dashboardInbox(db, categories, service)
    const item = (await inbox.list()).find(item => item.type === 'foreign_liability')
    expect(item?.accountId).toBe(asset.id)
    await inbox.act(item!.id, { action: 'set_cny', value: '23400' })
    expect((await service.overview('month', '2026-10')).netWorth.total).toEqual(amount(23400))
  })

  it('averages category spending only over observed ledger history', async () => {
    expect((await metrics.read()).categoryDetail('food', '2026-10')).toMatchObject({ sixMonthAverageCents: null, yearProjectionCents: null })
    await insert([entry('meal', '2026-09-30', 'expense', 60000, { category: '餐饮美食' })], false)
    await categories.initialize()
    expect((await metrics.read()).categoryDetail('food', '2026-09')).toMatchObject({ sixMonthAverageCents: 60000, yearProjectionCents: 720000 })
    expect((await metrics.read()).categoryDetail('food', '2026-10')).toMatchObject({ sixMonthAverageCents: 30000, yearProjectionCents: 360000 })
  })

  it('discards a timed-out regex across the whole run, including earlier batches', async () => {
    const rows = Array.from({ length: 90 }, (_, i) => entry('early' + i, '2026-10-01', 'expense', 1,
      { counterparty: 'a', category: '餐饮美食' }))
    await insert([...rows, entry('z-timeout', '2026-10-01', 'expense', 1, { counterparty: 'a'.repeat(400) + '!', category: '餐饮美食' })], false)
    await categories.rule({ field: 'counterparty', op: 'regex', value: '^(a+)+$', categoryId: 'shopping' }, '2026-10')
    expect((await categories.byIds(['early0', 'early89', 'z-timeout'])).map(view => view.categoryId)).toEqual(['food', 'food', 'food'])
  })

  it('never offers or accepts approval for a personal transfer label', async () => {
    await insert([entry('personal', '2026-10-01', 'expense', 100, { counterparty: 'Private Name', category: '转账' })], false)
    await categories.initialize()
    const inbox = dashboardInbox(db, categories, metrics)
    const item = (await inbox.list()).find(item => item.title === '付给个人的转账和扫码')!
    expect(item.transactions.map(row => row.counterparty)).toEqual(['Private Name'])
    expect(item.actions.map(action => action.id)).toEqual(['category:expense'])
    await expect(inbox.act('label_approval:personal', { action: 'approve_label', value: 'Private Name' })).rejects.toThrow()
    expect(await db.approvedLabel.count()).toBe(0)
  })

  it('keeps a positive credit balance and counts it on the assets side', async () => {
    const credit = await accounts.write({ name: 'Overpaid card', group: 'credit', mode: 'manual' })
    await accounts.snapshot(credit.id, { date: '2026-10-01', balanceCents: 1200 })
    const service = new MetricsService(db, { investments: investment() })
    const result = await service.overview('month', '2026-10')
    expect(result.netWorth).toMatchObject({ total: amount(1200), assets: amount(1200), liabilities: amount(0) })
    expect((await service.account(credit.id, '2026-10')).account.balance).toEqual(amount(1200))
  })

  it('exposes individual investment balances, changes and historical values through ports v3', async () => {
    await db.account.createMany({ data: [{ id: 'broker-a', name: 'A', kind: 'invest' }, { id: 'broker-b', name: 'B', kind: 'invest' }] })
    const service = new MetricsService(db, { source, investments: investment({
      async valueAt(date, id) {
        const a = date < '2026-10-01' ? 300 : 535
        const b = date < '2026-10-01' ? 200 : 465
        return amount(id === 'broker-a' ? a : id === 'broker-b' ? b : a + b)
      },
    }) })
    const group = (await service.accounts('2026-10')).groups.find(group => group.group === 'invest')!
    expect(group.accounts.map(row => row.balance.cents)).toEqual([535, 465])
    expect(group.total.cents).toBe(1000)
    const detail = await service.account('broker-b', '2026-10')
    expect(detail.change.cents).toBe(265)
    expect(detail.series.slice(-2).map(point => point.value.cents)).toEqual([200, 465])
  })
})

it('agrees with independent chronological replay on 256 seeded SQLite ledgers', async () => {
  const { scenario, replay, bridge } = await import('./reference.test-helper')
  await db.account.createMany({ data: [
    ...['auto', 'manual'].map(mode => ({ id: mode, name: mode, kind: 'bank', mode })),
    { id: 'in-transit', name: 'Transit', kind: 'clearing' }, { id: 'invest', name: 'Investment', kind: 'invest' },
  ] })
  const started = performance.now()
  for (let seed = 1; seed <= 256; seed++) {
    const s = scenario(seed)
    try {
      await db.$transaction(async tx => {
        await tx.posting.deleteMany()
        await tx.balanceSnapshot.deleteMany()
        await tx.transaction.deleteMany({ where: { OR: [{ parentId: { not: null } }, { mergedIntoId: { not: null } }] } })
        await tx.transaction.deleteMany()
        const rows = s.events.map(event => entry(event.id, event.date, event.kind, event.cents, {
          state: event.state ?? 'posted', parentId: event.parentId, mergedIntoId: event.mergedIntoId,
        }))
        await tx.transaction.createMany({ data: rows.filter(row => !row.parentId && !row.mergedIntoId) })
        await tx.transaction.createMany({ data: rows.filter(row => row.parentId || row.mergedIntoId) })
        await tx.posting.createMany({ data: s.legs.map(leg => ({
          accountId: leg.account, effectiveAt: leg.date, transactionId: leg.event, amountCents: BigInt(leg.cents), currency: 'CNY',
        })) })
        await tx.balanceSnapshot.createMany({ data: s.snapshots.map((snapshot, index) => ({
          id: String(index), accountId: snapshot.account, effectiveAt: snapshot.date.length === 10 ? snapshot.date + ' 23:59:59.999' : snapshot.date,
          balanceCents: BigInt(snapshot.cents), acknowledged: snapshot.acknowledged,
        })) })
      })
      const service = new MetricsService(db, { source, investments: investment({
        async linkedTransactionIds() { return s.linked },
        async clearing() { return s.clearing },
        async valueAt(date) { return amount(s.investments.filter(item => item.date <= date).reduce((sum, item) => sum + item.cents, 0)) },
        async returnBetween(from, to) {
          return amount(s.returns.filter(item => item.date >= from && item.date <= to).reduce((sum, item) => sum + item.cents, 0))
        },
      }) })
      for (const [from, to] of [['2025-12-31', '2026-01-31'], ['2026-01-31', '2026-02-28']]) {
        const month = to.slice(0, 7)
        const result = await service.overview('month', month)
        const { named, ...actual } = result.netWorth.bridge
        const expected = bridge(s, from, to)
        expect(named).toEqual([])
        expect(Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, value.cents]))).toEqual(expected)
        const balances = (await service.accounts(month)).groups.find(group => group.group === 'bank')!.accounts
        const ledger = replay(s, to)
        expect(Object.fromEntries(balances.map(account => [account.id, account.balance.cents]))).toEqual(ledger.balances)
        if (s.events.some(event => event.state === 'unresolved' && event.date.startsWith(month))) {
          expect(result.expense.value.reasons).toContain('unresolved_rows')
        }
      }
    } catch (error) {
      console.error('Independent ledger replay failed for seed', seed, JSON.stringify(s))
      throw error
    }
  }
  console.info('Independent ledger replay, 256 seeds and 512 month cutoffs, milliseconds', (performance.now() - started).toFixed(1))
}, 55000)

it.each([false, true])('uses one rolling savings window across New Year (empty month: %s)', async missing => {
  const months = ['2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08',
    '2025-09', '2025-10', '2025-11', '2025-12', '2026-01']
  await insert([
    ...months.flatMap(month => missing && month === '2025-08' ? [] : [
      entry(month + '-income', month + '-05', 'income', 10000),
      entry(month + '-expense', month + '-06', 'expense', month === '2025-06' ? 7500 : 2500),
    ]),
    entry('too-early', '2025-01-01', 'income', 10000),
    entry('after-month', '2026-02-01', 'income', 10000),
  ], false)
  const result = await metrics.overview('month', '2026-01')
  expect(result.savings.series).toEqual(months.map(month => ({
    month, rate: missing && month === '2025-08' ? null : month === '2025-06' ? 0.25 : 0.75,
  })))
  expect(result.savings.monthsMet).toBe(missing ? 10 : 11)
  expect(result.savings.averageRate).toBeCloseTo((0.75 * (missing ? 10 : 11) + 0.25) / (missing ? 11 : 12))

  const quarter = await metrics.overview('quarter', '2026-01')
  expect(quarter.savings.series).toHaveLength(12)
  expect(quarter.savings.series[0].month).toBe('2025-04')
  expect(quarter.savings.series.at(-1)).toEqual({ month: '2026-03', rate: null })
})
