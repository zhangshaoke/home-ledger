import { execFileSync } from 'node:child_process'
import Database from 'better-sqlite3'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { csv } from '../ingest/fixtures.test-helper'
import { Imports, type parseInWorker } from '../ingest/imports'
import { createIntake } from '../ingest/intake'
import { prepareLedger } from '../ingest/startup'
import { transactionViews } from '../modules/categories/transaction-view'
import { MetricsService } from '../modules/metrics/metrics.service'
import { InvestmentsService } from '../modules/investments'
import { type FundRow, planFund } from '../modules/investments/funds'
import { shiftDay } from '../modules/investments/dates'
import { parseScaled } from '../modules/investments/numbers'
import { createFundJob, matchFund } from './funds'
import { type FakeFund, fakeMarket } from './market.test-helper'
import { lastScheduledClose, weekday } from './schedule'

jest.setTimeout(60_000)

const night = new Date('2026-06-10T14:00:00Z')
const prefix = '蚂蚁财富-'
type Entry = { id: string; at: string; amount: string; text: string; type?: string }
const buy = (id: string, at: string, amount: string, name = '合成甲混合A'): Entry => ({ id, at, amount, text: `${prefix}${name}-买入` })
const sell = (id: string, at: string, amount: string, name = '合成甲混合A'): Entry => ({ id, at, amount, text: `${name}-卖出至余额宝` })
const dividend = (id: string, at: string, amount: string, name = '合成甲混合A'): Entry => ({ id, at, amount, text: `${prefix}${name}-现金分红至余额宝` })
const refund = (id: string, at: string, amount: string): Entry => ({ id: id + '_1', at, amount, text: '退款-合成', type: '退款' })
const line = ({ id, at, amount, text, type = '投资理财' }: Entry) =>
  [at.length === 10 ? at + ' 10:00:00' : at, type, '合成基金销售', '', text, '不计收支', amount, '余额宝', type === '退款' ? '退款成功' : '交易成功', id, '', '']
// The first row keeps funds of later days outside the first week of the statement.
const early: Entry = { id: 'early', at: '2026-01-05', amount: '1.00', text: '余额宝-2026.01.05-收益发放' }
const pad = (id: string) => id.padStart(28, '0')
const statement = (entries: Entry[], exportAt = '2026-06-10 12:00:00') => csv(entries.map(entry =>
  line({ ...entry, id: entry.type ? pad(entry.id.slice(0, -2)) + '_1' : pad(entry.id) })), { alipay: true, exportAt })

let root: string
let template: string
let market: Awaited<ReturnType<typeof fakeMarket>>
const open: Awaited<ReturnType<typeof connect>>[] = []
const flat = (nav = 2): FakeFund['nav'] => () => nav
const rising: FakeFund['nav'] = date => +(1 + (Date.parse(date) - Date.parse('2025-12-01')) / 86_400_000 / 1000).toFixed(4)

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-funds-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
beforeEach(async () => {
  market = await fakeMarket('2025-12-01', '2026-06-10', ['2026-03-10'])
  market.funds.set('900001', { name: '合成甲混合A', type: '混合型-偏股', fee: '0.15', nav: flat() })
})
afterEach(async () => {
  market.close()
  for (const db of open.splice(0)) await db.$disconnect()
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(...files: Entry[][]) { return ledgerFrom(template, files) }

async function ledgerFrom(prepared: string, files: Entry[][] = []) {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(prepared, file)
  const db = await connect('file:' + file)
  open.push(db)
  const intake = createIntake(db, data)
  const { pipeline } = intake
  const built = jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }
  const importer = new Imports(db, data, built.parseInWorker, pipeline)
  let count = 0
  const upload = async (entries: Entry[], exportAt?: string) => expect(await importer.upload(`${count++}.csv`, statement(entries, exportAt)))
    .toMatchObject({ status: 'completed', error: null })
  for (const entries of files) await upload(entries)
  const clock = { now: night }
  const log = jest.fn()
  const newJob = () => createFundJob(db, market.source, () => clock.now, log)
  const investments = new InvestmentsService(db, () => clock.now)
  const metrics = () => new MetricsService(db, { investments }).read()
  return {
    db, upload, clock, log, newJob, job: newJob(), investments, metrics, pipeline, intake,
    trades: async (code = '900001') => (await db.holdingTrade.findMany({
      where: { holdingId: 'fund:' + code }, orderBy: [{ date: 'asc' }, { cashTransactionId: 'asc' }, { type: 'asc' }],
    })).map(trade => [trade.type, trade.date, Number(trade.shares) / 10_000, Number(trade.amountCents), Number(trade.feeCents)]),
    held: async (code = '900001') => (await investments.overview('2026-06')).funds.find(fund => fund.code === code)?.shares,
    transit: async (date = '2026-06-10') => {
      const { total, cash, liabilities, investments } = await (await metrics()).netWorth(date)
      return total.cents! - (cash.cents ?? 0) - (liabilities.cents ?? 0) - (investments.cents ?? 0)
    },
    /** Every day, the change of net worth is explained by its parts. */
    explained: async (from = '2026-01-06', to = '2026-06-10') => {
      const state = await metrics()
      for (let day = from; day <= to; day = shiftDay(day, 1)) {
        const range = { from: day, to: day }
        const { income, expense } = state.totals(range)
        const parts = [income.cents!, -expense.cents!, (await state.investmentReturn(range)).cents!, (await state.adjustments(range)).cents!]
        const change = (await state.netWorth(day)).total.cents! - (await state.netWorth(shiftDay(day, -1))).total.cents!
        expect([day, change]).toEqual([day, parts.reduce((a, b) => a + b, 0) + state.unrecorded(range).cents!])
        // The page of the accounts adds up to net worth.
        const { total, onTheWay, unfilled } = await state.netWorth(day)
        const shown = (await state.groups(day)).reduce((sum, group) => sum + (group.total.cents ?? 0), 0)
        expect([day, shown + onTheWay + unfilled]).toEqual([day, total.cents])
      }
    },
    dump: async () => ({
      holdings: await db.holding.findMany({ orderBy: { id: 'asc' } }).then(rows => rows.map(({ id, mayMissShares }) => ({ id, mayMissShares }))),
      trades: await db.holdingTrade.findMany({ orderBy: { id: 'asc' } }),
    }),
  }
}

it('uses the value of the purchase day before 15:00 and of the next trading day otherwise, with the fee', async () => {
  market.funds.set('900001', { name: '合成甲混合A', type: '混合型-偏股', fee: '0.15', nav: rising })
  market.funds.set('900002', { name: '合成乙债券C', type: '债券型-长债', fee: '0.00', nav: flat(1.25) })
  const l = await ledger([early,
    buy('1', '2026-03-05 14:59:59', '100.15'), buy('2', '2026-03-05 15:00:00', '100.15'),
    buy('3', '2026-03-07 10:00:00', '100.15'), buy('4', '2026-03-09 16:00:00', '100.15'), buy('5', '2026-03-10 09:00:00', '100.15'),
    buy('6', '2026-03-05', '100.00', '合成乙债券C'),
  ])
  expect((await l.investments.overview('2026-06')).fundInTransit).toEqual({ funds: 0, purchases: 0, waiting: 6, kept: [] })
  expect(await l.transit()).toBe(60_075)
  await l.job.run()
  const buys = (await l.trades()).filter(([type]) => type === 'buy')
  // Friday the 6th, Monday the 9th after a weekend, Wednesday the 11th after a holiday.
  expect(buys.map(trade => trade[1])).toEqual(['2026-03-05', '2026-03-06', '2026-03-09', '2026-03-11', '2026-03-11'])
  expect(buys.map(trade => trade.slice(3))).toEqual(Array(5).fill([10_000, 15]))
  expect(buys[0][2]).toBe(Math.round(100 / rising('2026-03-05') * 100) / 100)
  expect((await l.trades('900002')).at(-1)).toEqual(['buy', '2026-03-05', 80, 10_000, 0])
  expect(await l.transit()).toBe(0)
  expect(await l.transit('2026-03-10')).toBe(20_030)
  await l.explained()
  const page = await l.investments.overview('2026-06')
  expect(page.fundInTransit).toEqual({ funds: 0, purchases: 0, waiting: 0, kept: [] })
  expect(page.funds).toMatchObject([
    { code: '900001', type: 'mixed', accountName: '支付宝基金', estimated: true, mayMissShares: false },
    { code: '900002', type: 'bond', shares: '80', marketValue: { cents: 10_000 } },
  ])
  expect((await l.metrics()).accounts.filter(account => account.name === '支付宝基金')).toHaveLength(1)
  const [row] = await transactionViews(l.db, [(await l.db.transaction.findFirstOrThrow({ where: { description: { endsWith: '买入' } } })).id])
  expect(row).toMatchObject({ reason: null, postings: expect.arrayContaining([expect.objectContaining({ accountId: 'alipay-invest' })]) })
  // Only the list and the two codes were requested.
  expect([...new Set(market.requests)].sort()).toEqual(['/js/fundcode_search.js', '/pingzhongdata/900001.js', '/pingzhongdata/900002.js'])
})

it('waits for a value that is not published and keeps the money in transit', async () => {
  market.funds.get('900001')!.until = '2026-06-09'
  const l = await ledger([early, buy('1', '2026-06-01', '100.15'), buy('2', '2026-06-10', '200.30')])
  l.clock.now = new Date('2026-06-10T04:00:00Z')
  await l.job.run()
  const fetched = market.requests.length
  await l.job.run()
  expect(market.requests).toHaveLength(fetched)
  expect(await l.transit()).toBe(20_030)
  expect((await l.investments.overview('2026-06')).fundInTransit.waiting).toBe(1)
  l.clock.now = night
  await l.job.run()
  expect(market.requests).toHaveLength(fetched + 1)
  await l.job.run()
  expect(market.requests).toHaveLength(fetched + 1)
  market.funds.get('900001')!.until = undefined
  l.clock.now = new Date(+night + 6 * 60_000)
  await l.job.run()
  expect(await l.held()).toBe('150')
  expect(await l.transit()).toBe(0)
  await l.explained('2026-06-01')
})

it('sells part of a holding, and all of it when almost nothing would remain', async () => {
  market.funds.set('900001', { name: '合成甲混合A', type: '混合型-偏股', fee: '0.15', nav: rising })
  const l = await ledger([early, buy('1', '2026-03-05', '1001.50'), sell('2', '2026-04-15', '300.00')])
  await l.job.run()
  const known = Math.round(1000 / rising('2026-03-05') * 100) / 100
  const sold = Math.round(300 / rising('2026-04-13') * 100) / 100
  expect((await l.trades()).at(-1)).toEqual(['sell', '2026-04-13', sold, 30_000, 0])
  expect(Number(await l.held())).toBeCloseTo(known - sold, 2)
  // The rest is paid out with a redemption fee of 1 percent.
  await l.upload([sell('3', '2026-05-20', ((known - sold) * rising('2026-05-18') * 0.99).toFixed(2))])
  expect(await l.held()).toBe('0')
  expect(await l.transit()).toBe(0)
  await l.explained()
  expect((await l.investments.overview('2026-06')).funds[0]).toMatchObject({ estimated: false, mayMissShares: false })
})

it('gives no trade for a refunded purchase and follows a partial refund', async () => {
  const l = await ledger([early, buy('1', '2026-03-05', '100.15'), refund('1', '2026-03-06', '100.15'),
    buy('2', '2026-03-05', '300.45'), refund('2', '2026-03-06', '100.15'), buy('3', '2026-03-05', '100.15')])
  await l.job.run()
  expect((await l.trades()).slice(1).map(trade => trade[3]).sort()).toEqual([10_000, 20_000])
  expect(await l.held()).toBe('150')
  expect(await l.transit()).toBe(0)
  await l.explained()
  await l.upload([buy('3', '2026-03-05', '100.15'), refund('3', '2026-04-01', '100.15')], '2026-06-10 13:00:00')
  expect(await l.held()).toBe('100')
  expect(await l.transit()).toBe(0)
  await l.explained()
})

it('adds the shares that agreeing dividends prove, and none when they contradict each other', async () => {
  const fund = { name: '合成甲混合A', type: '债券型-长债', fee: '0.00', nav: flat(), dividends: { '2026-02-02': 0.02, '2026-03-02': 0.03, '2026-05-06': 0.02 } }
  market.funds.set('900001', fund)
  // 500 shares were there before. 100 more are bought on 5 January and 6 April.
  const rows = [buy('1', '2026-01-05', '200.00'), dividend('2', '2026-02-03', '12.00'), dividend('3', '2026-03-03', '18.00'),
    buy('4', '2026-04-06', '200.00'), dividend('5', '2026-05-07', '14.00')]
  const l = await ledger(rows)
  await l.job.run()
  expect((await l.trades())[0]).toEqual(['opening', '2026-01-04', 500, 100_000, 0])
  expect((await l.trades()).filter(([type]) => type === 'dividend')).toEqual([
    ['dividend', '2026-02-02', 0, 1200, 0], ['dividend', '2026-03-02', 0, 1800, 0], ['dividend', '2026-05-06', 0, 1400, 0]])
  expect(await l.held()).toBe('700')
  expect((await l.investments.overview('2026-02')).monthReturn.value.cents).toBe(1200)
  expect((await l.investments.overview('2026-06')).funds[0].mayMissShares).toBe(false)
  expect(await l.transit()).toBe(0)
  await l.explained()

  const none = await ledger([buy('1', '2026-01-05', '200.00'), dividend('2', '2026-02-03', '2.00')])
  await none.job.run()
  expect(await none.held()).toBe('100')
  expect((await none.investments.overview('2026-06')).funds[0].mayMissShares).toBe(false)

  const contradiction = await ledger([buy('1', '2026-01-05', '200.00'), dividend('2', '2026-02-03', '12.00'), dividend('3', '2026-03-03', '30.00')])
  await contradiction.job.run()
  expect(await contradiction.held()).toBe('100')
  expect((await contradiction.investments.overview('2026-06')).funds[0].mayMissShares).toBe(true)
  await contradiction.explained('2026-01-07')
})

it('adds the missing shares when more was sold than bought, and hints at a fund without proof', async () => {
  const l = await ledger([buy('1', '2026-01-05', '200.30'), sell('2', '2026-04-15', '800.00')])
  await l.job.run()
  expect((await l.trades())[0]).toEqual(['opening', '2026-01-04', 300, 60_000, 0])
  expect(await l.held()).toBe('0')
  expect(await l.transit()).toBe(0)
  await l.explained('2026-01-07')
  const plain = await ledger([buy('1', '2026-01-05', '200.30')])
  await plain.job.run()
  expect((await plain.investments.overview('2026-06')).funds[0]).toMatchObject({ shares: '100', mayMissShares: true })
})

it('follows a share split without a gain or loss', async () => {
  market.funds.set('900001', { name: '合成甲混合A', type: '指数型-股票', nav: date => date < '2026-04-01' ? 3 : 1.5, splits: { '2026-04-01': 2 } })
  const l = await ledger([early, buy('1', '2026-03-05', '300.00')])
  await l.job.run()
  expect(await l.held()).toBe('200')
  expect((await l.investments.overview('2026-06')).totalReturn.value.cents).toBe(0)
  await l.explained()
})

it('explains a sale of an unknown or ambiguous fund by an asset from before the books', async () => {
  market.funds.set('900007', { name: '合成同名', type: '股票型', nav: flat() })
  market.state.extraList.push(['900008', 'X', '合成同名', '股票型', 'X'])
  const l = await ledger([early, sell('1', '2026-03-05', '500.00', '合成旧名'), dividend('2', '2026-02-05', '3.00', '合成旧名'),
    buy('3', '2026-03-05', '100.00', '合成同名'), buy('4', '2026-03-06', '50.00', '合成同名'), sell('5', '2026-04-05', '180.00', '合成同名')])
  for (const run of [false, true]) {
    if (run) await l.job.run()
    expect(await l.transit('2026-03-06')).toBe(3000 + 15_000)
    expect(await l.transit()).toBe(0)
    await l.explained()
  }
  expect(await l.db.holding.count()).toBe(0)
  expect(await l.db.account.count({ where: { kind: 'invest' } })).toBe(0)
  expect((await l.investments.overview('2026-06')).fundInTransit).toEqual({ funds: 1, purchases: 2, waiting: 0, kept: [] })
  expect(await l.db.fundLookup.findMany({ orderBy: { status: 'asc' }, select: { status: true } })).toEqual([{ status: 'ambiguous' }, { status: 'unknown' }])
  const { length } = market.requests
  await l.job.run()
  expect(market.requests).toHaveLength(length)
  expect(matchFund('合成（丙）A', [{ code: '900003', name: '合成(丙)A', type: '' }])).toMatchObject({ code: '900003' })
})

it('treats a fund without a unit value as one it cannot assign', async () => {
  market.funds.set('900005', { name: '合成货币', type: '货币型-普通货币', nav: flat(1),
    raw: 'var ishb=true;var fS_name = "合成货币";var fS_code = "900005";var fund_Rate="0.00";' })
  const l = await ledger([early, buy('1', '2026-03-05', '100.00', '合成货币')])
  await l.job.run()
  expect(await l.db.holding.count()).toBe(0)
  expect((await l.investments.overview('2026-06')).fundInTransit).toMatchObject({ funds: 1, purchases: 1, waiting: 0 })
})

it('keeps the number the owner entered, before and after other imports in any order', async () => {
  const older = [early, buy('1', '2026-02-05', '200.30')]
  const middle = [buy('2', '2026-03-05', '200.30')]
  const later = [buy('3', '2026-05-07', '200.30')]
  const results = []
  for (const [before, after] of [[[middle], [later, older]], [[middle, older], [later]], [[older, middle, later], []], [[later], [middle, older]]]) {
    const l = await ledger(...before)
    await l.job.run()
    const id = 'fund:900001'
    const view = await l.investments.updateShares(id, { date: '2026-04-15', shares: '777.77' }).catch(() => null)
    if (before[0] === later) {
      // The fund is unknown before its first row. The owner may still know better.
      expect(view?.shares).toBe('777.77')
    } else expect(view).toMatchObject({ shares: '777.77', estimated: false, mayMissShares: false })
    for (const file of after) { await l.upload(file); await l.job.run() }
    expect((await l.investments.overview('2026-04')).funds[0]).toMatchObject({ shares: '777.77', estimated: false })
    expect((await l.investments.overview('2026-06')).funds[0]).toMatchObject({ shares: '877.77', estimated: true })
    expect(await l.transit()).toBe(0)
    expect((await l.investments.overview('2026-04')).monthReturn.value.cents).toBe(0)
    if (before[0] !== later) await l.explained('2026-03-06')
    results.push((await l.dump()).trades.map(({ id, targetShares, ...trade }) => targetShares === null ? { id, ...trade } : trade)
      .sort((a, b) => a.date.localeCompare(b.date) || Number(a.shares - b.shares)))
  }
  for (const result of results) expect(result).toEqual(results[0])
})

it('adds a trade that becomes known later to a number entered on the same day', async () => {
  market.funds.get('900001')!.until = '2026-06-09'
  const l = await ledger([early, buy('1', '2026-06-01', '200.30'), buy('2', '2026-06-10', '200.30')])
  await l.job.run()
  await l.investments.updateShares('fund:900001', { date: '2026-06-10', shares: '90' })
  await l.investments.updateShares('fund:900001', { date: '2026-06-10', shares: '95' })
  expect(await l.held()).toBe('95')
  market.funds.get('900001')!.until = undefined
  l.clock.now = new Date(+night + 7 * 3_600_000)
  await l.job.run()
  expect(await l.held()).toBe('195')
  // A sale of all that is left ends at zero instead of adding shares from before.
  const id = 'fund:900001'
  const [correction] = (await l.investments.listTrades(id)).filter(trade => trade.type === 'adjustment')
  const automatic = (await l.investments.listTrades(id)).find(trade => trade.type === 'buy')!
  expect([correction.automatic, automatic.automatic]).toEqual([false, true])
  await expect(l.investments.deleteTrade(automatic.id)).rejects.toThrow('statement')
  await l.investments.deleteTrade(correction.id)
  expect(await l.held()).toBe('200')
})

it('creates nothing for a fund the owner keeps by hand and does not count it twice', async () => {
  const l = await ledger([early, buy('1', '2026-03-05', '200.30'), buy('2', '2026-05-07', '100.15')])
  await l.db.account.create({ data: { id: 'mine', kind: 'invest', name: '合成账户' } })
  await l.investments.createHolding({ accountId: 'mine', code: '900001', name: '我的基金', type: 'broad_index', openingDate: '2026-04-01', openingShares: '100', openingCostCents: 20_000 })
  await l.job.run()
  await createFundJobPrices(l)
  expect(await l.db.holding.count()).toBe(1)
  expect((await l.investments.overview('2026-06')).fundInTransit).toEqual({ funds: 0, purchases: 0, waiting: 0, kept: ['我的基金'] })
  expect([await l.transit('2026-03-31'), await l.transit('2026-04-01'), await l.transit()]).toEqual([20_030, 0, 10_015])
  await l.explained()
  await l.investments.updateShares((await l.db.holding.findFirstOrThrow()).id, { date: '2026-05-20', shares: '150' })
  expect(await l.transit()).toBe(0)
  await l.explained()
})

async function createFundJobPrices(l: Awaited<ReturnType<typeof ledger>>) {
  const { id } = await l.db.security.findFirstOrThrow()
  const { quotes } = await market.source.fund({ code: '900001', type: 'mixed', from: '2025-12-01', to: '2026-06-10' })
  await l.db.dailyPrice.createMany({ data: quotes.map(quote => ({ securityId: id, ...quote })) })
}

it('lets a trade of the owner take the place of the automatic one', async () => {
  const l = await ledger([early, buy('1', '2026-03-05', '200.30'), buy('2', '2026-05-07', '100.15')])
  await l.job.run()
  const row = await l.db.transaction.findFirstOrThrow({ where: { amountCents: 20_030n } })
  await l.investments.addTrade('fund:900001', { type: 'buy', date: '2026-03-06', shares: '99.5', amountCents: 20_000, feeCents: 30, cashTransactionId: row.id })
  await l.job.run()
  expect(await l.held()).toBe('149.5')
  expect(await l.db.holdingTrade.count({ where: { cashTransactionId: row.id } })).toBe(1)
  expect(await l.transit()).toBe(0)
  await l.explained()
})

it('gives the same result for overlapping exports in every order', async () => {
  market.funds.set('900001', { name: '合成甲混合A', type: '混合型-偏股', fee: '0.15', nav: rising, dividends: { '2026-04-20': 0.05 } })
  const a = [buy('1', '2026-01-05', '500.75'), buy('2', '2026-02-05', '500.75')]
  const b = [buy('2', '2026-02-05', '500.75'), buy('3', '2026-03-05 18:00:00', '500.75'), dividend('4', '2026-04-21', '100.00')]
  const c = [buy('3', '2026-03-05 18:00:00', '500.75'), dividend('4', '2026-04-21', '100.00'), sell('5', '2026-05-20', '1000.00')]
  const results = []
  for (const order of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
    const l = await ledger()
    for (const file of order) { await l.upload(file); await l.job.run() }
    results.push(await l.dump())
    if (order[0] === c) await l.explained('2026-01-07')
    const before = await l.dump()
    await l.upload([...c].reverse())
    await l.newJob().run()
    expect(await l.dump()).toEqual(before)
  }
  for (const result of results) expect(result).toEqual(results[0])
  expect(results[0].trades).toHaveLength(6)
})

it('backs off while the site is down and finishes later without doubling anything', async () => {
  const l = await ledger([early, buy('1', '2026-03-05', '200.30')])
  market.state.down = true
  await l.job.run()
  const { length } = market.requests
  await l.job.run()
  expect(market.requests).toHaveLength(length)
  expect(await l.transit()).toBe(20_030)
  market.state.down = false
  l.clock.now = new Date(+night + 6 * 60_000)
  // The list is there and the values are not.
  const fund = market.funds.get('900001')!
  market.funds.set('900001', { ...fund, raw: 'changed' })
  await l.job.run()
  expect(await l.held()).toBeUndefined()
  market.funds.set('900001', fund)
  l.clock.now = new Date(+night + 12 * 60_000)
  await l.job.run()
  expect(await l.held()).toBe('100')
  expect(l.log.mock.calls.flat().every(reason => /^[a-z_]+$/.test(reason))).toBe(true)
})

it('repeats the whole work after a crash at any step', async () => {
  const expected = await ledger([early, buy('1', '2026-03-05', '200.30'), buy('2', '2026-04-07', '200.30')])
  await expected.job.run()
  for (const [table, when] of [['fund_lookups', 'INSERT'], ['daily_prices', 'INSERT'], ['securities', 'UPDATE'], ['holding_trades', 'INSERT']]) {
    const l = await ledger([early, buy('1', '2026-03-05', '200.30'), buy('2', '2026-04-07', '200.30')])
    await l.db.$executeRawUnsafe(`CREATE TRIGGER fault BEFORE ${when} ON ${table} BEGIN SELECT RAISE(ABORT, 'synthetic crash'); END`)
    await expect(l.job.run()).rejects.toThrow()
    expect(await l.db.holding.count()).toBe(0)
    expect(await l.transit()).toBe(40_060)
    await l.db.$executeRawUnsafe('DROP TRIGGER fault')
    await l.newJob().run()
    expect(await l.dump()).toEqual(await expected.dump())
  }
})

it('follows a cash row that is voided or changed later', async () => {
  const l = await ledger([early, buy('1', '2026-03-05', '200.30'), buy('2', '2026-04-07', '200.30')])
  await l.job.run()
  const row = await l.db.transaction.findFirstOrThrow({ where: { effectiveAt: { startsWith: '2026-04-07' } } })
  await l.db.$transaction(async tx => {
    await tx.posting.deleteMany({ where: { transactionId: row.id } })
    await tx.transaction.update({ where: { id: row.id }, data: { state: 'voided' } })
    await l.pipeline.run(tx, [row.id])
  })
  expect(await l.held()).toBe('100')
  await l.db.transaction.updateMany({ where: { description: { endsWith: '买入' } }, data: { state: 'voided' } })
  await l.job.run()
  expect(await l.db.holding.count()).toBe(0)
})

it('plans a sale only when the days before the payout are known', () => {
  const prices = ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08', '2026-05-11'].filter(date => ![0, 6].includes(weekday(date)))
    .map(date => ({ securityId: 's', date, price: parseScaled('1') }))
  const fund = { code: '900001', navFrom: '2026-01-01', navTo: '2026-05-11', purchaseFee: 0, prices, events: [] }
  const rows: FundRow[] = [{ id: 'b', kind: 'buy', name: '', at: '2026-05-04 10:00:00', cash: -100_00 }, { id: 's', kind: 'sell', name: '', at: '2026-05-12 10:00:00', cash: 50_00 }]
  const plan = (now: string) => planFund(rows, fund, [], { statementStart: '2026-01-01', now: new Date(now) })
  expect(plan('2026-05-12T04:00:00Z')).toMatchObject({ waiting: ['s'], due: false })
  expect(plan('2026-05-12T14:00:00Z')).toMatchObject({ waiting: ['s'], due: true })
  prices.push({ securityId: 's', date: '2026-05-12', price: parseScaled('1') })
  expect(plan('2026-05-12T14:00:00Z').trades.at(-1)).toMatchObject({ type: 'sell', date: '2026-05-08' })
  expect(lastScheduledClose(night)).toBe('2026-06-10')
})

// The dump was written by commit 4fd07d3 from invented statements. One purchase is also in the bank's statement, one was refunded.
it('creates the holdings of a ledger from the previous version without a new import', async () => {
  const file = join(root, 'previous.db')
  const previous = new Database(file)
  previous.exec(await readFile(resolve('src/market/funds-upgrade.test-helper.sql'), 'utf8'))
  previous.close()
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + file } })
  market.funds.set('900001', { name: '合成甲混合A', type: '混合型-偏股', nav: flat(), dividends: { '2026-02-02': 0.02, '2026-03-02': 0.03 } })
  market.funds.set('900002', { name: '合成乙混合A', type: '混合型-偏股', fee: '0.15', nav: flat() })
  const l = await ledgerFrom(file)
  await prepareLedger(l.db, l.intake)
  const cash = async () => (await (await l.metrics()).netWorth('2026-06-10')).cash.cents
  const before = await cash()
  expect(await l.transit()).toBe(20_000 + 10_015)
  await l.job.run()
  expect((await l.trades())[0]).toEqual(['opening', '2026-01-04', 500, 100_000, 0])
  expect([await l.held(), await l.held('900002')]).toEqual(['600', '50'])
  expect(await cash()).toBe(before)
  expect(await l.transit()).toBe(0)
  await l.explained('2026-01-06')
  const state = await l.dump()
  await prepareLedger(l.db, l.intake)
  await l.newJob().run()
  expect(await l.dump()).toEqual(state)
})

it('handles 300 purchases of five funds quickly', async () => {
  const names = Array.from({ length: 5 }, (_, i) => `合成基金${i}`)
  for (const [i, name] of names.entries()) market.funds.set('90010' + i, { name, type: '指数型-股票', fee: '0.12', nav: rising })
  const entries = Array.from({ length: 300 }, (_, i) => buy(String(i), shiftDay('2026-01-05', Math.floor(i / 2)) + ' 10:00:00', '100.00', names[i % 5]))
  const l = await ledger(entries)
  const times: Record<string, number> = {}
  const timed = async (name: string, run: () => Promise<unknown>) => {
    const start = performance.now()
    await run()
    times[name] = Math.round(performance.now() - start)
  }
  await timed('first job', () => l.job.run())
  await timed('repeated job', () => l.job.run())
  await timed('investments page', () => l.investments.overview('2026-06'))
  await timed('overview', () => new MetricsService(l.db, { investments: l.investments }).overview('month', '2026-06'))
  await timed('import', () => l.upload([buy('x', '2026-06-04', '10.00', names[0])]))
  console.info('300 purchases of 5 funds (ms)', times)
  expect(await l.transit()).toBe(0)
  expect(times['first job']).toBeLessThan(10_000)
  expect(times['investments page']).toBeLessThan(1000)
  expect(times.overview).toBeLessThan(1500)
})
