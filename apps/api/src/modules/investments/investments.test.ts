import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { execFileSync } from 'node:child_process'
import { mkdtemp, copyFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkSchema, connect } from '../../database'
import { Eastmoney, MarketFailure } from '../../market/eastmoney'
import { createPriceJobs } from '../../market/job'
import { expectSameBooks } from '../journal/compare.test-helper'
import { InvestmentsModule, InvestmentsService, createTradeLinkInbox, tradeLinkStage } from './index'
import { marketCents, parseScaled } from './numbers'
import type { FigureSource, SecurityType, TradeInput } from '@ledger/shared'

let root: string
let directory: string
let db: Awaited<ReturnType<typeof connect>>
let investments: InvestmentsService
const openingDate = '2026-01-05'
const now = () => new Date('2026-03-03T13:45:00Z')

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-investments-'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + join(root, 'seed.db') } })
})

beforeEach(async () => {
  directory = await mkdtemp(join(root, 'case-'))
  const path = join(directory, 'test.db')
  await copyFile(join(root, 'seed.db'), path)
  db = await connect('file:' + path)
  await checkSchema(db)
  await db.account.createMany({ data: [
    { id: 'broker', kind: 'invest', name: 'Synthetic broker' },
    { id: 'bank', kind: 'bank', name: 'Synthetic bank' },
    { id: 'in-transit', kind: 'clearing', name: 'Synthetic transit' },
  ] })
  investments = new InvestmentsService(db, now)
})

afterEach(async () => {
  try {
    // One of these books holds a transfer that is one cent short.
    if (db) await expectSameBooks(db, ['fails mismatched links atomically, suspends merged conflicts and restores links on unmerge'])
    const page = (source: FigureSource, month: string) => new InvestmentsService(db, now, async () => source).overview(month)
    for (const month of ['2026-01', '2026-02', '2026-03']) expect([month, await page('journal', month)]).toEqual([month, await page('sums', month)])
  } finally {
    await db?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }) })

function open(code = '600001', type: SecurityType = 'stock', openingShares = '100', openingCostCents = 10_000) {
  return investments.createHolding({ accountId: 'broker', code, name: 'Synthetic ' + code, type, openingDate, openingShares, openingCostCents })
}

it('serves the v2 HTTP response shapes through the Nest module', async () => {
  const app = await NestFactory.create(InvestmentsModule.register(investments), { logger: false })
  try {
    await app.listen(0, '127.0.0.1')
    const origin = await app.getUrl()
    const request = (path: string, method = 'GET', body?: unknown) => fetch(origin + '/api' + path, {
      method, ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })
    const created = await request('/holdings', 'POST', {
      accountId: 'broker', code: '600001', name: 'Synthetic stock', type: 'stock', openingDate,
      openingShares: '100', openingCostCents: 10_000,
    })
    expect(created.status).toBe(201)
    const holding = await created.json()
    expect(holding).toMatchObject({ shares: '100', marketValue: { cents: null, partial: true } })
    const path = '/holdings/' + holding.id
    const updated = await request(path, 'PUT', { date: '2026-02-01', shares: '101.125' })
    expect(await updated.json()).toMatchObject({ shares: '101.125' })
    const added = await request(path + '/trades', 'POST', {
      type: 'sell', date: '2026-02-02', shares: '1.125', amountCents: 110, feeCents: 1,
    })
    const sale = await added.json()
    expect(sale).toMatchObject({ type: 'sell', shares: '1.125', amountCents: 110 })
    const removed = await request('/trades/' + sale.id, 'DELETE')
    expect(await removed.json()).toEqual({ ok: true })
    const listed = await request(path + '/trades')
    expect((await listed.json()).map((entry: { type: string }) => entry.type)).toEqual(['opening', 'adjustment'])
    const summary = await request('/investments?month=2026-02')
    expect(await summary.json()).toMatchObject({ month: '2026-02', stocks: [{ shares: '101.125' }] })
    expect((await request('/investments?month=2026-99')).status).toBe(400)
  } finally {
    await app.close()
  }
})

async function price(code: string, date: string, text: string) {
  const security = await db.security.findFirstOrThrow({ where: { code } })
  await db.dailyPrice.create({ data: { securityId: security.id, date, price: parseScaled(text) } })
}

function trade(holdingId: string, values: Partial<TradeInput> & Pick<TradeInput, 'type' | 'date'>) {
  return investments.addTrade(holdingId, { shares: '0', amountCents: 0, feeCents: 0, ...values })
}

async function cash(id: string, date: string, cents: bigint, fee = 0n) {
  await db.transaction.create({ data: {
    id, kind: 'transfer', state: 'posted', effectiveAt: date, amountCents: cents,
    currency: 'CNY', counterparty: '', description: '',
    postings: { create: [
      { accountId: 'bank', currency: 'CNY', effectiveAt: date, amountCents: cents },
      { accountId: 'in-transit', currency: 'CNY', effectiveAt: date, amountCents: -cents },
    ] },
  } })
  if (fee) await db.transaction.create({ data: {
    id: id + ':fee', parentId: id, kind: 'fee', state: 'posted', effectiveAt: date, amountCents: -fee,
    currency: 'CNY', counterparty: '', description: '',
    postings: { create: { accountId: 'bank', currency: 'CNY', effectiveAt: date, amountCents: -fee } },
  } })
}

it('reproduces the design totals, allocation and per-holding returns', async () => {
  const fixtures = [
    ['000101', 'broad_index', '1624', '1605.80', 14_840_000],
    ['000102', 'bond', '1280', '1276.88', 11_900_000],
    ['000103', 'qdii', '618', '602.32', 5_400_000],
    ['000104', 'mixed', '346', '348.26', 3_100_000],
    ['600001', 'stock', '240', '238.60', 2_200_000],
    ['600002', 'stock', '160', '164', 1_395_000],
  ] as const
  for (const [code, type, close, previous, cost] of fixtures) {
    await open(code, type, '100', cost)
    await price(code, '2026-01-30', previous)
    await price(code, '2026-02-27', close)
    await price(code, '2026-03-02', '9999')
  }
  const result = await investments.overview('2026-02')
  expect(result.marketValue).toMatchObject({ value: { cents: 42_680_000, partial: false }, fundCents: 38_680_000, stockCents: 4_000_000 })
  expect(result.priceDate).toBe('2026-02-27')
  expect(result.monthReturn).toMatchObject({ value: { cents: 321_400 }, fundCents: 347_400, stockCents: -26_000 })
  expect(result.totalReturn).toMatchObject({ value: { cents: 3_845_000 }, investedCents: 38_835_000 })
  const percent = (share: number | null) => (share! * 100).toFixed(1)
  expect(result.allocation.map(item => percent(item.share))).toEqual(['38.1', '30.0', '14.5', '8.1', '9.4'])
  expect([percent(result.equityShare), percent(result.bondShare)]).toEqual(['70.0', '30.0'])
  expect(result.marketValue.series.map(item => item.value.cents)).toEqual([42_358_600, 42_680_000])
})

it('uses opening market value for monthly return and cost for cumulative return', async () => {
  await open('600001', 'stock', '100', 8_000)
  await price('600001', openingDate, '1')
  await price('600001', '2026-01-30', '1.1')
  const result = await investments.overview('2026-01')
  expect(result.monthReturn.value.cents).toBe(1_000)
  expect(result.totalReturn.value.cents).toBe(3_000)
  expect((await investments.adjustmentsBetween('2026-01-01', '2026-01-31')).cents).toBe(10_000)
})

it('charges trade fees to return and respects buy and sell month boundaries', async () => {
  const { id } = await open()
  await price('600001', openingDate, '1')
  await trade(id, { type: 'buy', date: '2026-01-31', shares: '20', amountCents: 2_000, feeCents: 100 })
  await trade(id, { type: 'sell', date: '2026-02-01', shares: '20', amountCents: 2_000, feeCents: 50 })
  expect((await investments.valueAt('2026-01-31')).cents).toBe(12_000)
  expect((await investments.valueAt('2026-02-01')).cents).toBe(10_000)
  expect((await investments.returnBetween('2026-01-01', '2026-01-31')).cents).toBe(-100)
  expect((await investments.returnBetween('2026-02-01', '2026-02-28')).cents).toBe(-50)
  expect(await investments.adjustmentsBetween('2026-01-31', '2026-01-31'))
    .toEqual({ cents: 2100, partial: true, reasons: ['unlinked_trade'] })
})

it('counts the cash and reinvested dividends and excludes a dated manual adjustment', async () => {
  const { id } = await open()
  await price('600001', openingDate, '1')
  await price('600001', '2026-02-01', '0.9')
  await trade(id, { type: 'dividend', date: '2026-02-01', amountCents: 1_000 })
  expect((await investments.returnBetween('2026-02-01', '2026-02-01')).cents).toBe(0)
  await price('600001', '2026-02-02', '1')
  await trade(id, { type: 'reinvest', date: '2026-02-02', shares: '10', amountCents: 1_000 })
  expect((await investments.returnBetween('2026-02-01', '2026-02-02')).cents).toBe(2_000)
  expect((await investments.returnBetween('2026-02-02', '2026-02-02')).cents).toBe(2_000)
  expect((await investments.updateShares(id, { date: '2026-02-03', shares: '130' })).shares).toBe('130')
  expect((await investments.adjustmentsBetween('2026-02-03', '2026-02-03')).cents).toBe(2_000)
  expect((await investments.returnBetween('2026-02-03', '2026-02-03')).cents).toBe(0)
})

it('turns 100 into 110 on a reinvested dividend with no external contribution', async () => {
  const { id } = await open()
  await price('600001', openingDate, '1')
  await trade(id, { type: 'reinvest', date: '2026-02-01', shares: '10', amountCents: 1_000 })
  expect((await investments.returnBetween('2026-02-01', '2026-02-28')).cents).toBe(1_000)
  expect(await investments.adjustmentsBetween('2026-02-01', '2026-02-28')).toEqual({ cents: 0, partial: false, reasons: [] })
})

describe('return since purchase', () => {
  const yuan = (value: number | null) => value === null ? null : Math.round(value * 100)
  /** The rows of a month as [cost, held, realised] in yuan. They have to add up to the total of the page. */
  async function rows(month = '2026-03') {
    const { funds, stocks, totalReturn } = await investments.overview(month)
    const all = [...funds, ...stocks]
    const add = (key: 'holdingReturn' | 'realizedReturn') => all.reduce((sum, row) => sum + (row[key].cents ?? 0), 0)
    expect(totalReturn.holding.cents ?? 0).toBe(add('holdingReturn'))
    expect(totalReturn.realized.cents ?? 0).toBe(add('realizedReturn'))
    expect(totalReturn.value.cents ?? 0).toBe(add('holdingReturn') + add('realizedReturn'))
    return { all, total: totalReturn.value, row: (code: string) => all.find(row => row.code === code)! }
  }
  async function expectRow(total: number | null, cost: number | null, held: number | null, realized: number | null) {
    const { all: [row], ...result } = await rows()
    expect({ total: result.total.cents, cost: row.cost.cents, held: row.holdingReturn.cents, realized: row.realizedReturn.cents })
      .toEqual({ total: yuan(total), cost: yuan(cost), held: yuan(held), realized: yuan(realized) })
    return row
  }

  it('counts an opening with its cost, also on its first day', async () => {
    await open()
    await price('600001', openingDate, '1.5')
    const { row } = await rows('2026-01')
    expect(row('600001')).toMatchObject({ holdingReturn: { cents: 5_000, partial: false }, holdingReturnRate: 0.5, cost: { cents: 10_000 },
      realizedReturn: { cents: 0 }, monthReturn: { cents: 0 }, monthReturnFrom: openingDate, monthReturnWaiting: true })
    await price('600001', '2026-01-06', '1.4')
    expect((await rows('2026-01')).row('600001')).toMatchObject({ holdingReturn: { cents: 4_000 }, monthReturn: { cents: -1_000 }, monthReturnFrom: openingDate, monthReturnWaiting: false })
    // A price that did not move is a return of zero, and a later month has nothing to explain.
    await price('600001', '2026-02-02', '1.4')
    expect((await rows('2026-02')).row('600001')).toMatchObject({ monthReturn: { cents: 0 }, monthReturnFrom: null, monthReturnWaiting: false })
  })

  it('takes the average cost of the sold shares away and puts fees where they belong', async () => {
    const { id } = await open()
    await price('600001', openingDate, '1')
    await trade(id, { type: 'buy', date: '2026-02-02', shares: '100', amountCents: 19_900, feeCents: 100 })
    await price('600001', '2026-02-02', '2')
    await expectRow(100, 300, 100, 0)
    // 50 of 200 shares cost 75.00, and bring 110.00 less a fee of 1.00.
    await trade(id, { type: 'sell', date: '2026-02-03', shares: '50', amountCents: 11_000, feeCents: 100 })
    const row = await expectRow(109, 225, 75, 34)
    expect(row.holdingReturnRate).toBeCloseTo(1 / 3)
  })

  it('keeps the realised return when all is sold, and starts with a new cost when bought again', async () => {
    const { id } = await open()
    await price('600001', openingDate, '1')
    await trade(id, { type: 'sell', date: '2026-01-20', shares: '100', amountCents: 13_000, feeCents: 50 })
    const sold = await expectRow(29.5, 0, 0, 29.5)
    expect(sold).toMatchObject({ shares: '0', holdingReturnRate: null, monthReturnFrom: null, monthReturnWaiting: false })
    await trade(id, { type: 'buy', date: '2026-03-02', shares: '10', amountCents: 2_000 })
    await price('600001', '2026-03-02', '2')
    expect(await expectRow(29.5, 20, 0, 29.5)).toMatchObject({ monthReturnFrom: '2026-03-02', monthReturnWaiting: true })
    await price('600001', '2026-03-03', '2.5')
    expect(await expectRow(34.5, 20, 5, 29.5)).toMatchObject({ monthReturn: { cents: 500 }, monthReturnWaiting: false })
  })

  it('rounds the cost of odd parts without losing a cent', async () => {
    const { id } = await open('600001', 'stock', '3', 1_000)
    await price('600001', openingDate, '3.33')
    await trade(id, { type: 'sell', date: '2026-02-01', shares: '1', amountCents: 400 })
    await expectRow(0.66, 6.67, -0.01, 0.67)
    await trade(id, { type: 'sell', date: '2026-02-02', shares: '1', amountCents: 400 })
    await trade(id, { type: 'sell', date: '2026-02-03', shares: '1', amountCents: 400 })
    await expectRow(2, 0, 0, 2)
  })

  it('realises a cash dividend, while a reinvested one and new free shares raise the value at the same cost', async () => {
    const { id } = await open()
    await price('600001', openingDate, '1')
    await trade(id, { type: 'dividend', date: '2026-02-01', amountCents: 1_000, feeCents: 100 })
    await expectRow(9, 100, 0, 9)
    await trade(id, { type: 'reinvest', date: '2026-02-02', shares: '10', amountCents: 1_000 })
    await expectRow(19, 100, 10, 9)
  })

  it('treats a correction of the shares as neither gain nor loss', async () => {
    const { id } = await open()
    await price('600001', openingDate, '2')
    await expectRow(100, 100, 100, 0)
    await investments.updateShares(id, { date: '2026-02-01', shares: '150' })
    await expectRow(100, 200, 100, 0)
    await investments.updateShares(id, { date: '2026-02-02', shares: '75' })
    await expectRow(100, 100, 50, 50)
    await investments.updateShares(id, { date: '2026-02-03', shares: '0' })
    await expectRow(100, 0, 0, 100)
  })

  it('takes purchases first when a day has a purchase and a sale, also when the sale was entered first', async () => {
    const { id } = await open()
    await price('600001', openingDate, '1')
    await trade(id, { type: 'sell', date: '2026-02-01', shares: '100', amountCents: 15_000 })
    await trade(id, { type: 'buy', date: '2026-02-01', shares: '100', amountCents: 20_000 })
    await expectRow(-50, 150, -50, 0)
  })

  it('says unknown and not zero when a price or a cost is missing, and still adds up', async () => {
    const { id } = await open()
    await open('600002')
    await price('600002', openingDate, '1.2')
    await trade(id, { type: 'sell', date: '2026-02-01', shares: '50', amountCents: 9_000 })
    const missing = { cents: null, partial: true, reasons: ['missing_price'] }
    const before = await rows()
    expect(before.row('600001')).toMatchObject({ cost: { cents: 5_000 }, holdingReturn: missing, holdingReturnRate: null, realizedReturn: missing })
    expect(before.total).toEqual({ ...missing, cents: 2_000 })
    // Added shares without a price for their day have no known cost.
    await investments.updateShares(id, { date: '2026-02-02', shares: '60' })
    await price('600001', '2026-03-02', '1')
    expect((await rows()).row('600001')).toMatchObject({ marketValue: { cents: 6_000 }, cost: missing, holdingReturn: missing, realizedReturn: missing })
  })

  it('follows a fund that invests abroad and has its price days later', async () => {
    await open('000103', 'qdii', '100', 12_000)
    await price('000103', '2026-01-02', '1.3')
    const early = (await rows('2026-01')).row('000103')
    expect(early).toMatchObject({ holdingReturn: { cents: 1_000 }, monthReturn: { cents: 0 }, monthReturnFrom: openingDate, monthReturnWaiting: true })
    await price('000103', '2026-01-07', '1.1')
    expect((await rows('2026-01')).row('000103')).toMatchObject({ holdingReturn: { cents: -1_000 }, monthReturn: { cents: -2_000 }, monthReturnWaiting: false })
  })

  it('waits for the first price of all, and shows the fee of a purchase that already counts', async () => {
    await open()
    expect((await rows('2026-01')).row('600001')).toMatchObject({ monthReturnWaiting: true, holdingReturn: { cents: null } })
    const { id } = await open('600002')
    await price('600002', openingDate, '1')
    await trade(id, { type: 'buy', date: openingDate, shares: '10', amountCents: 1_000, feeCents: 5 })
    expect((await rows('2026-01')).row('600002')).toMatchObject({ monthReturn: { cents: -5 }, monthReturnWaiting: false })
  })

  it('adds many holdings up to the total in every month', async () => {
    let seed = 7
    const random = (limit: number) => { seed = seed * 48_271 % 2_147_483_647; return seed % limit }
    for (const code of ['600001', '600002', '600003']) {
      const { id } = await open(code, 'stock', String(50 + random(100)), 5_000 + random(9_000))
      for (let day = 5; day < 57; day += 3) {
        const date = new Date(Date.UTC(2026, 0, day)).toISOString().slice(0, 10)
        await price(code, date, (0.5 + random(200) / 100).toFixed(2))
        const type = (['buy', 'sell', 'dividend', 'reinvest', 'adjustment'] as const)[random(5)]
        const shares = type === 'dividend' ? '0' : type === 'adjustment' ? String(random(30) - 15 || 1) : `${1 + random(40)}.${random(10)}`
        const amountCents = type === 'adjustment' ? 0 : 200 + random(5_000)
        await trade(id, { type, date, shares, amountCents, feeCents: ['buy', 'sell', 'dividend'].includes(type) ? random(100) : 0 })
          .catch(error => expect(String(error)).toContain('negative'))
      }
    }
    for (const month of ['2026-01', '2026-02', '2026-03']) {
      const { all, total } = await rows(month)
      expect(total.partial).toBe(false)
      for (const row of all) expect(row.holdingReturn.cents).toBe(row.marketValue.cents! - row.cost.cents!)
    }
  })
})

it('rejects backdated history that goes negative, unsafe precision and deletion of opening', async () => {
  const { id } = await open()
  const buy = await trade(id, { type: 'buy', date: '2026-01-30', shares: '20' })
  await trade(id, { type: 'sell', date: '2026-02-01', shares: '120' })
  await expect(investments.deleteTrade(buy.id)).rejects.toThrow('negative')
  await expect(investments.deleteTrade((await investments.listTrades(id))[0].id)).rejects.toThrow('opening')
  await expect(investments.updateShares(id, { date: '2026-01-20', shares: '99' })).rejects.toThrow('negative')
  await expect(investments.updateShares(id, { date: '2026-01-20', shares: '100.00001' })).rejects.toThrow('decimal')
  await expect(trade(id, { type: 'buy', date: '2025-12-31', shares: '1' })).rejects.toThrow('precedes')
  expect(await investments.listTrades(id)).toHaveLength(3)
})

it('rounds half-up per holding, keeps large products exact and reports missing prices as partial', async () => {
  expect(marketCents(parseScaled('900719925474.0991'), parseScaled('1.0005'))).toBe(90071992547410n + 45035996274n)
  await open('600001', 'stock', '0.5')
  await open('600002', 'stock', '0.5')
  await price('600001', '2026-01-07', '0.01')
  await price('600002', '2026-01-07', '0.01')
  expect(await investments.valueAt('2026-01-06')).toEqual({ cents: null, partial: true, reasons: ['missing_price'] })
  expect((await investments.valueAt('2026-01-07')).cents).toBe(2)
  await open('600003', 'stock')
  expect(await investments.valueAt('2026-01-07')).toEqual({ cents: 2, partial: true, reasons: ['missing_price'] })
  expect(await investments.returnBetween('2026-01-01', '2026-01-07')).toEqual({ cents: null, partial: true, reasons: ['missing_price'] })
})

it.each(['buy', 'sell', 'dividend'] as const)('clears a %s against the ordinary cash leg across month end, with fees', async type => {
  for (const date of ['2026-01-30', '2026-01-31', '2026-02-01']) {
    const { id } = await open('6000' + date.slice(-2))
    const principal = type === 'buy' ? -1000n : 1000n
    await cash(date, date, principal, 100n)
    await trade(id, { type, date: '2026-01-31', shares: type === 'dividend' ? '0' : '10',
      amountCents: 1000, feeCents: 100, cashTransactionId: date })
    expect(await investments.clearing()).toEqual(expect.arrayContaining([
      { date, cents: Number(100n - principal) },
      { date: '2026-01-31', cents: Number(principal - 100n) },
    ]))
    expect(await investments.linkedTransactionIds()).toEqual(expect.arrayContaining([date, date + ':fee']))
  }
  expect((await investments.adjustmentsBetween('2026-01-31', '2026-01-31')).partial).toBe(false)
})

it('fails mismatched links atomically, suspends merged conflicts and restores links on unmerge', async () => {
  const { id } = await open()
  const { id: other } = await open('600002')
  await cash('a', '2026-02-01', -1_000n)
  await cash('b', '2026-02-01', -1_000n)
  const buy = { type: 'buy', date: '2026-01-31', shares: '10', amountCents: 1_000 } as const
  await expect(trade(id, { ...buy, amountCents: 1_001, cashTransactionId: 'a' })).rejects.toThrow('cash legs')
  await trade(id, { ...buy, cashTransactionId: 'a' })
  await expect(trade(other, { ...buy, cashTransactionId: 'a' })).rejects.toThrow('already linked')
  await trade(other, { ...buy, cashTransactionId: 'b' })
  const inbox = createTradeLinkInbox(db, { byIds: async () => [] })
  expect(await inbox.list()).toEqual([])
  await db.transaction.update({ where: { id: 'b' }, data: { mergedIntoId: 'a' } })
  expect(await db.$transaction(tx => tradeLinkStage.run(tx, ['b']))).toEqual(['b', 'a'])
  expect(await investments.linkedTransactionIds()).toEqual([])
  expect(await investments.clearing()).toEqual([])
  expect(await inbox.list()).toHaveLength(2)
  await db.transaction.update({ where: { id: 'b' }, data: { mergedIntoId: null } })
  expect(await investments.linkedTransactionIds()).toEqual(['a', 'b'])
  await db.posting.updateMany({ where: { transactionId: 'b', accountId: 'bank' }, data: { amountCents: -999n } })
  expect(await investments.linkedTransactionIds()).toEqual(['a'])
  const [issue] = await inbox.list()
  await inbox.act(issue.id, { action: 'unlink' })
  expect((await investments.listTrades(other))[1].cashTransactionId).toBeNull()
  expect(await inbox.list()).toEqual([])
})

function stockBody(code: string, klines: string[], currency = 'CNY') {
  return JSON.stringify({ rc: 0, data: { code, market: 1, currency, klines } })
}

it.each([
  ['wrong_currency', 'var fS_name = "合成QDII美元现汇";var fS_code = "000101";'],
  ['wrong_code', 'var fS_name = "合成QDII人民币";var fS_code = "000102";'],
  ['unit_nav_unavailable', 'var fS_name = "合成货币";var fS_code = "000101";var ishb = true;var Data_millionCopiesIncome = [];'],
])('rejects unusable fund data with %s', async (reason, body) => {
  const provider = new Eastmoney(async () => new Response(body), 0)
  await expect(provider.history({ code: '000101', type: 'qdii', from: openingDate, to: '2026-03-03' }))
    .rejects.toMatchObject({ reason })
})

it.each([
  ['timeout', () => { throw new DOMException('synthetic secret', 'TimeoutError') }],
  ['empty_body', (): string => ''],
  ['changed_format', (): string => '{"changed":true}'],
  ['wrong_code', (): string => stockBody('600002', ['2026-03-03,1.00,1.00'])],
  ['wrong_currency', (): string => stockBody('600001', ['2026-03-03,1.00,1.00'], 'USD')],
  ['no_session_prices', (): string => stockBody('600001', [])],
  ['wrong_date', (): string => stockBody('600001', ['2026-03-04,1.00,1.00'])],
  ['implausible_value', (): string => stockBody('600001', ['2026-03-03,1.00,99999999'])],
] as const)('preserves old prices and logs only the reason %s', async (reason, body) => {
  await open()
  await price('600001', '2026-02-27', '1')
  const fetcher = jest.fn(async () => new Response(body()))
  const log = jest.fn()
  const [job] = createPriceJobs(db, new Eastmoney(fetcher, 0), now, log)
  await job.run()
  expect(fetcher).toHaveBeenCalledTimes(reason === 'timeout' ? 2 : 1)
  expect(log.mock.calls).toEqual([[reason]])
  expect(await db.dailyPrice.count()).toBe(1)
  expect((await investments.overview()).stocks[0]).toMatchObject({ price: '1', priceDate: '2026-02-27' })
})

it('backfills synthetic Eastmoney close and fund NAV recordings once, including late QDII NAV', async () => {
  await open()
  await open('000101', 'qdii')
  const calls: URL[] = []
  let late = false
  const fetcher: typeof fetch = async input => {
    calls.push(new URL(String(input)))
    const close = new Date('2026-03-03T00:00:00+08:00').getTime()
    const opening = new Date(openingDate + 'T00:00:00+08:00').getTime()
    return new Response(String(input).includes('kline') ? stockBody('600001', [
      openingDate + ',0.95,1.00', '2026-03-03,1.11,1.23',
    ]) : 'var fS_name = "合成QDII人民币";var fS_code = "000101";var Data_netWorthTrend = [' +
      '{"x":' + opening + ',"y":1.0250,"equityReturn":0,"unitMoney":""}' +
      (late ? ',{"x":' + close + ',"y":1.1251,"equityReturn":0,"unitMoney":""}' : '') + '];')
  }
  const log = jest.fn()
  const [job, retry] = createPriceJobs(db, new Eastmoney(fetcher, 0), now, log)
  expect([job.cron, retry.cron]).toEqual(['30 21 * * 1-5', '0 9 * * 2-6'])
  await Promise.all([job.run(), retry.run()])
  expect(calls).toHaveLength(2)
  expect(calls.find(url => url.hostname === 'push2his.eastmoney.com')?.searchParams.get('fqt')).toBe('0')
  expect(log).toHaveBeenCalledWith('no_close_for_session')
  expect(await db.dailyPrice.count()).toBe(3)
  late = true
  await retry.run()
  const recorded = await db.dailyPrice.findMany({ orderBy: [{ date: 'asc' }, { price: 'asc' }] })
  expect(recorded.map(item => item.price)).toEqual([10000n, 10250n, 11251n, 12300n])
  await job.run()
  expect(await db.dailyPrice.findMany({ orderBy: [{ date: 'asc' }, { price: 'asc' }] })).toEqual(recorded)
})

function fundScript(code: string, name: string, rows: [string, string][]) {
  const trend = rows.map(([date, price]) =>
    '{"x":' + +new Date(date + 'T00:00:00+08:00') + ',"y":' + price + '}').join(',')
  return 'var fS_name = "' + name + '";var fS_code = "' + code + '";var Data_netWorthTrend = [' + trend + '];'
}

it.each(['A人民币', '人民币A', 'A(人民币)', '人民币(QDII)A', 'A(人民币份额)'])('accepts the CNY class %s of a USD bond fund', async className => {
  const provider = new Eastmoney(async () => new Response(fundScript('000101', '合成美元债(QDII)' + className, [[openingDate, '1.2345']])), 0)
  await expect(provider.history({ code: '000101', type: 'qdii', from: openingDate, to: openingDate }))
    .resolves.toEqual([{ date: openingDate, price: 12345n }])
})

it.each(['A(美元)', '美元A', '美元份额', 'A现钞', 'A现汇', '欧元C', 'A(港元)'])('refuses the foreign class %s of a USD bond fund', async className => {
  const provider = new Eastmoney(async () => new Response(fundScript('000101', '合成美元债(QDII)' + className, [[openingDate, '1.2345']])), 0)
  await expect(provider.history({ code: '000101', type: 'qdii', from: openingDate, to: openingDate }))
    .rejects.toMatchObject({ reason: 'wrong_currency' })
})

it.each(['合成美元债(QDII)A', '合成美元收益A'])('exposes an unclear fund share-class currency to the page', async name => {
  await open('000101', 'qdii')
  let className = name
  const provider = new Eastmoney(async () => new Response(fundScript('000101', className, [[openingDate, '1.2345']])), 0)
  const [job] = createPriceJobs(db, provider, now, jest.fn())
  await job.run()
  expect(await db.dailyPrice.count()).toBe(0)
  expect((await investments.overview()).funds[0]).toMatchObject({
    price: null, priceDate: null, priceIssue: { date: '2026-03-03', reason: 'unclear_currency' },
  })
  className += '人民币'
  await job.run()
  expect((await investments.overview()).funds[0]).toMatchObject({ price: '1.2345', priceIssue: null })
})

it('normalizes only float noise, logs the skipped latest row and keeps the last verified price date', async () => {
  await open('000101', 'qdii')
  const provider = new Eastmoney(async () => new Response(fundScript('000101', '合成美元收益A人民币', [
    [openingDate, '0.95009999999999994'], ['2026-02-27', '3.8628999999999998'], ['2026-03-03', '2.12345'],
  ])), 0)
  const log = jest.fn()
  await createPriceJobs(db, provider, now, log)[0].run()
  expect((await db.dailyPrice.findMany({ orderBy: { date: 'asc' } })).map(quote => quote.price)).toEqual([9501n, 38629n])
  expect(log).toHaveBeenCalledWith('implausible_value', '2026-03-03')
  expect((await investments.overview()).funds[0]).toMatchObject({ price: '3.8629', priceDate: '2026-02-27' })
})

it('refuses a fund history when most rows are invalid, including precision exactly at the noise limit', async () => {
  const provider = new Eastmoney(async () => new Response(fundScript('000101', '合成基金A人民币', [
    [openingDate, '1.00000001'], ['2026-02-27', '1.123456'], ['2026-03-03', '1.00000000999999999'],
  ])), 0)
  const issue = jest.fn()
  await expect(provider.history({ code: '000101', type: 'qdii', from: openingDate, to: '2026-03-03' }, issue))
    .rejects.toMatchObject({ reason: 'mostly_invalid_rows' })
  expect(issue.mock.calls).toEqual([['implausible_value', openingDate], ['implausible_value', '2026-02-27']])
})

it('rejects openings, share edits and trades dated after today in Shanghai', async () => {
  investments = new InvestmentsService(db, () => new Date('2026-03-02T16:00:00Z'))
  const { id } = await investments.createHolding({
    accountId: 'broker', code: '600001', name: 'Synthetic', type: 'stock',
    openingDate: '2026-03-03', openingShares: '100', openingCostCents: 1_000,
  })
  await expect(investments.createHolding({
    accountId: 'broker', code: '600002', name: 'Synthetic', type: 'stock',
    openingDate: '2026-03-04', openingShares: '100', openingCostCents: 1_000,
  })).rejects.toThrow('future')
  await expect(trade(id, { type: 'buy', date: '2026-03-04', shares: '1' })).rejects.toThrow('future')
  await expect(investments.updateShares(id, { date: '2026-03-04', shares: '101' })).rejects.toThrow('future')
  await expect(trade(id, { type: 'buy', date: '2026-03-03', shares: '1' })).resolves.toMatchObject({ date: '2026-03-03' })
})

it('preserves value and gives zero return for a 2:1 split entered as zero-cost reinvestment', async () => {
  const { id } = await open()
  await price('600001', openingDate, '10')
  await price('600001', '2026-02-02', '5')
  await trade(id, { type: 'reinvest', date: '2026-02-02', shares: '100', amountCents: 0 })
  expect(await investments.returnBetween('2026-02-01', '2026-02-28')).toMatchObject({ cents: 0, partial: false })
  expect((await investments.overview('2026-02')).stocks[0]).toMatchObject({ shares: '200', marketValue: { cents: 100_000 } })
})

it('values one account, isolates missing prices, and returns exact zero for an empty account', async () => {
  await db.account.createMany({ data: [
    { id: 'second-broker', kind: 'invest', name: 'Second broker' },
    { id: 'empty-broker', kind: 'invest', name: 'Empty broker' },
  ] })
  await open()
  await investments.createHolding({
    accountId: 'second-broker', code: '600002', name: 'Synthetic', type: 'stock',
    openingDate, openingShares: '3', openingCostCents: 600,
  })
  await price('600001', openingDate, '1')
  expect(await investments.valueAt(openingDate, 'broker')).toEqual({ cents: 10_000, partial: false, reasons: [] })
  expect(await investments.valueAt(openingDate, 'empty-broker')).toEqual({ cents: 0, partial: false, reasons: [] })
  expect(await investments.valueAt(openingDate, 'second-broker')).toEqual({ cents: null, partial: true, reasons: ['missing_price'] })
  expect(await investments.valueAt(openingDate)).toEqual({ cents: 10_000, partial: true, reasons: ['missing_price'] })
  await price('600002', openingDate, '2')
  const [first, second, total] = await Promise.all([
    investments.valueAt(openingDate, 'broker'), investments.valueAt(openingDate, 'second-broker'), investments.valueAt(openingDate),
  ])
  expect(total).toEqual({ cents: first.cents! + second.cents!, partial: false, reasons: [] })
})

it('fetches the first price for a holding opened today and backs off failed codes', async () => {
  let time = new Date('2026-03-03T03:00:00Z')
  const clock = () => time
  const { id: todayHolding } = await investments.createHolding({
    accountId: 'broker', code: '600001', name: 'Today', type: 'stock',
    openingDate: '2026-03-03', openingShares: '100', openingCostCents: 10000,
  })
  await open('600002')
  const history = jest.fn(async ({ code }: { code: string }) => {
    if (code === '600002') throw new MarketFailure('network_error')
    return [{ date: '2026-03-02', price: 12000n }]
  })
  const [scheduled, retry, initial] = createPriceJobs(db, { history }, clock, jest.fn())
  expect(initial.cron).toBe('* * * * *')
  expect((await investments.overview()).stocks.find(holding => holding.id === todayHolding)?.price).toBeNull()
  await Promise.all([initial.run(), initial.run()])
  expect(history).toHaveBeenCalledTimes(2)
  expect(history).toHaveBeenCalledWith(expect.objectContaining({ code: '600001', to: '2026-03-02' }), expect.any(Function))
  expect((await investments.overview()).stocks.find(holding => holding.id === todayHolding)?.price).toBe('1.2')
  time = new Date(+time + 60_000)
  await initial.run()
  expect(history).toHaveBeenCalledTimes(2)
  time = new Date(+time + 240_000)
  await initial.run()
  expect(history).toHaveBeenCalledTimes(3)
  time = new Date(+time + 300_000)
  await initial.run()
  expect(history).toHaveBeenCalledTimes(3)
  await Promise.all([scheduled.run(), retry.run()])
  expect(history).toHaveBeenCalledTimes(5)
})

it('queues the full update behind a running first-price fetch without overlapping requests', async () => {
  await open()
  let finish!: () => void
  let started!: () => void
  const start = new Promise<void>(resolve => { started = resolve })
  const gate = new Promise<void>(resolve => { finish = resolve })
  const history = jest.fn(async () => {
    started()
    await gate
    return [{ date: openingDate, price: 10000n }]
  })
  const [scheduled, retry, initial] = createPriceJobs(db, { history }, now, jest.fn())
  const first = initial.run()
  await start
  const full = scheduled.run()
  const sameFull = retry.run()
  expect(history).toHaveBeenCalledTimes(1)
  finish()
  await Promise.all([first, full, sameFull])
  expect(history).toHaveBeenCalledTimes(2)
  expect(await db.dailyPrice.count()).toBe(1)
})
