import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { readBooks } from '../journal/compare'
import type { Entry } from '../journal/journal'
import { beancount, code, money, other, part } from './beancount'
import { expectSameExport, readBack } from './beancount.test-helper'

type Moment = Awaited<ReturnType<typeof readBooks>>
const account = (id: string, name = id, kind = 'bank', extra = {}) =>
  ({ id, name, kind, mode: 'auto', currency: 'CNY', dashboardGroup: null, personId: 1, ...extra }) as unknown as Moment['accounts'][number]
const row = (id: string, day: string, kind: string, cents: number, extra: Partial<Moment['rows'][number]> = {}): Moment['rows'][number] =>
  ({ id, counterparty: '合成' + id, description: '', date: day, kind, principal: 0, state: 'posted', reason: null, categoryId: null, parentId: null, cents: BigInt(cents), currency: 'CNY', source: 'cmb-debit', ...extra })
const leg = (transactionId: string, accountId: string, date: string, cents: number, currency = 'CNY') => ({ transactionId, accountId, date, cents: BigInt(cents), currency })
const balance = (id: string, accountId: string, at: string, cents: number) =>
  ({ id, accountId, effectiveAt: at.length === 10 ? at + ' 23:59:59.999' : at, balanceCents: BigInt(cents), cnyCents: null, acknowledged: false }) as Moment['snapshots'][number]
/** For the version that reads loans. */
const none = { loans: { list: [], choices: new Map<string, string | null>() } }
const books = (change: Partial<Moment>): Moment => ({ ...none, rows: [], legs: [], accounts: [], snapshots: [], positions: [], links: new Map(), funds: [], today: '2026-03-31', around: { sources: [], savingsTarget: 0.5, charges: [] }, ...change })
const trade = (id: string, type: string, date: string, shares: string, cents: number, fee = 0) =>
  ({ id, type, date, shares: BigInt(Math.round(Number(shares) * 10_000)), amountCents: BigInt(cents), feeCents: BigInt(fee), holdingId: '' })
const holding = (id: string, accountId: string, market: string, number: string, name: string, trades: ReturnType<typeof trade>[], prices: [string, number][] = []) =>
  ({ id, accountId, trades, security: { id: 's' + id, code: number, name, type: 'stock', market, prices: prices.map(([date, price]) => ({ date, price: BigInt(price) })) } }) as unknown as Moment['positions'][number]
const lines = (text: string) => text.split('\n')
/** Without the explanation at the top and the names of the places. */
const body = (change: Partial<Moment>) => beancount(books(change), 'test').split('\n\n').slice(3).join('\n\n').trim()

/** Much of what can go wrong in one book. */
const strange = books({
  accounts: [
    account('a1', '招商银行 1234'), account('a2', '招商银行-1234'), account('a3', '招商银行 1234', 'bank', { person: '小林' }), account('a4', '😀'), account('a5', '现金 "钱包" \\ A'),
    account('a6', 'hsbc', 'bank', { currency: 'HKD' }), account('card', '信用卡·测试', 'liability'), account('hand', '手动', 'bank', { mode: 'manual' }), account('wallet', '零钱', 'wallet'),
    account('in-transit', '在途', 'clearing'), account('broker', '证券账户', 'invest'), account('funds', '基金', 'invest'),
  ],
  rows: [
    row('quote', '2026-01-10 08:00:00', 'expense', 1_205, { counterparty: '店 "一" \\', description: '第一行\n第二行\r\n\t; 2026-01-01 open Assets:X 🍜' , categoryId: 'food-1' }),
    row('lone', '2026-01-10 09:00:00', 'expense', 1, { counterparty: '\ud83d', description: '\u2028\u0000\u001b[31m' }),
    row('pay', '2026-01-11', 'income', 900_000, { categoryId: 'work-1' }), row('back', '2026-01-12', 'refund', 205, { categoryId: 'food-1' }), row('fee', '2026-01-12', 'fee', 3),
    row('usd', '2026-01-13', 'expense', 700, { currency: 'USD' }), row('hkd', '2026-01-13', 'expense', 5_000, { currency: 'HKD' }),
    row('repay', '2026-01-14', 'transfer', 1_000), row('two', '2026-01-31', 'expense', 500), row('unknown', '2026-02-01', 'expense', 400, { reason: 'unknown_funding_account' }),
    row('cash', '2026-02-02', 'expense', 300), row('gone', '2026-02-03', 'transfer', 2_000, { reason: 'outside_account' }), row('lost', '2026-02-20', 'transfer', 2_500, { reason: 'unknown_transfer_counterpart' }),
    row('secret', '2026-02-04', 'expense', 8_800, { counterparty: '隐藏的店', description: '隐藏的说明', hidden: 1, categoryId: 'food' }),
    row('odd', '2026-02-05', 'transfer', 100),
  ],
  legs: [
    leg('quote', 'a1', '2026-01-10 08:00:00', -1_205), leg('lone', 'a1', '2026-01-10 09:00:00', -1), leg('pay', 'a1', '2026-01-11', 900_000), leg('back', 'a1', '2026-01-12', 205), leg('fee', 'a1', '2026-01-12', -3),
    leg('usd', 'card', '2026-01-13', -700, 'USD'), leg('hkd', 'a6', '2026-01-13', -5_000, 'HKD'), leg('repay', 'a1', '2026-01-14', -1_000), leg('repay', 'card', '2026-01-15', 1_000), leg('two', 'card', '2026-02-02', -500),
    leg('cash', 'hand', '2026-02-02', -300), leg('gone', 'a1', '2026-02-03', -2_000), leg('gone', 'in-transit', '2026-02-03', 2_000), leg('lost', 'a2', '2026-02-20', -2_500), leg('lost', 'in-transit', '2026-02-20', 2_500),
    leg('secret', 'a3', '2026-02-04', -8_800),
    // One cent is missing: a fault of the program, shown as 未平.
    leg('odd', 'a1', '2026-02-05', -100), leg('odd', 'wallet', '2026-02-05', 99),
  ],
  snapshots: [balance('b1', 'a1', '2026-01-10 08:30:00.000', 100_000), balance('b2', 'a1', '2026-01-20', 1_000_000), balance('b3', 'a6', '2026-01-31', 70_000), balance('b4', 'hand', '2026-02-10', 5_000), balance('b5', 'card', '2026-02-28', -4_500),
    // The value of investments comes from their prices, so this one counts nowhere.
    balance('b7', 'broker', '2026-02-28', 123_456),
    balance('b6', 'hand', '2026-02-10 10:00:00.000', 4_000)].sort((a, b) => a.effectiveAt < b.effectiveAt ? -1 : 1),
  positions: [
    holding('h1', 'broker', 'SH', '600000', '示例股份', [trade('o1', 'opening', '2026-01-05', '0', 0), trade('t1', 'buy', '2026-01-06', '300', 301_000, 501), trade('t2', 'sell', '2026-01-20', '100', 120_000, 620), trade('t3', 'dividend', '2026-02-01', '0', 3_000)]),
    holding('h2', 'broker', 'SZ', '600000', '同号 "另一只"', [trade('o2', 'opening', '2026-01-05', '33.3333', 10_000), trade('t4', 'reinvest', '2026-01-08', '0.0007', 0), trade('t5', 'sell', '2026-02-06', '33.334', 9_999)]),
    holding('h3', 'funds', 'fund', '000001', '示例基金', [trade('o3', 'opening', '2026-01-05', '100.01', 10_001), trade('t6', 'adjustment', '2026-01-09', '50', 0), trade('t7', 'adjustment', '2026-01-10', '-7.77', 0)], [['2026-01-01', 12_345]]),
    holding('h4', 'funds', 'fund', '000002', '没有价格', [trade('o4', 'opening', '2026-01-05', '10', 1_000), trade('t8', 'adjustment', '2026-01-09', '5', 0)]),
  ],
})

it('writes the accounts, each payment and each known balance', () => {
  expect(body({
    accounts: [account('bank', '招商银行 1234'), account('card', '信用卡 5678', 'liability')],
    rows: [row('1', '2026-01-10', 'expense', 1_205, { description: '午饭', categoryId: 'food-1' }), row('2', '2026-01-12', 'transfer', 90_000, { counterparty: '', description: '还款' })],
    legs: [leg('1', 'card', '2026-01-10', -1_205), leg('2', 'bank', '2026-01-12', -90_000), leg('2', 'card', '2026-01-12', 90_000)],
    snapshots: [balance('b', 'bank', '2026-01-11', 100_000)],
  })).toBe(`2026-01-09 * "" "期初余额"
  Assets:C银行账户:C招商银行-1234 1000.00 CNY
  Equity:C期初 -1000.00 CNY

2026-01-10 * "合成1" "午饭"
  Liabilities:C信用账户:C信用卡-5678 -12.05 CNY
  Expenses:C餐饮:C正餐 12.05 CNY
2026-01-12 balance Assets:C银行账户:C招商银行-1234 1000.00 ~ 0.00 CNY

2026-01-12 * "" "还款"
  Assets:C银行账户:C招商银行-1234 -900.00 CNY
  Liabilities:C信用账户:C信用卡-5678 900.00 CNY`)
})

it('writes a holding at its average cost as a total price', () => {
  expect(body({ accounts: [account('broker', '证券', 'invest')], positions: [holding('h', 'broker', 'SH', '600000', '示例股份',
    [trade('o', 'opening', '2026-01-05', '0', 0), trade('b', 'buy', '2026-01-06', '100', 100_000, 500), trade('c', 'buy', '2026-01-07', '100', 120_000), trade('s', 'sell', '2026-01-08', '50', 65_000, 33)])] })).toBe(`2026-01-06 * "" "买入 示例股份"
  Assets:C投资账户:C证券 100 SH.600000 @@ 1005.00 CNY
  Equity:C没有对应流水的交易 -1005.00 CNY

2026-01-07 * "" "买入 示例股份"
  Assets:C投资账户:C证券 100 SH.600000 @@ 1200.00 CNY
  Equity:C没有对应流水的交易 -1200.00 CNY

2026-01-08 * "" "卖出 示例股份"
  Assets:C投资账户:C证券 -50 SH.600000 @@ 551.25 CNY
  Equity:C没有对应流水的交易 649.67 CNY
  Income:C投资收益 -98.42 CNY
2026-01-09 balance Assets:C投资账户:C证券 150 ~ 0 SH.600000`)
})

it('keeps strange books together, in the same way each time', () => {
  expectSameExport(strange)
  const text = beancount(strange, 'test')
  expect(beancount({ ...strange, rows: [...strange.rows].reverse(), accounts: [...strange.accounts].reverse(), legs: [...strange.legs] }, 'test')).toBe(text)
  const { names, postings } = readBack(text)
  // Equal names, also those that only look equal in Beancount, get a place of their own.
  expect([...names].filter(([, name]) => name.startsWith('招商银行'))).toEqual([
    ['Assets:C银行账户:C招商银行-1234', '招商银行 1234'], ['Assets:C银行账户:C招商银行-1234-2', '招商银行-1234'], ['Assets:C银行账户:C招商银行-1234-小林', '招商银行 1234（小林）']])
  expect(names.get('Assets:C银行账户:C')).toBe('😀')
  // Money on its way is one place, and a fee has a name.
  expect([...names].filter(([, name]) => ['在途', '手续费'].includes(name))).toEqual([['Assets:C在途', '在途'], ['Expenses:C手续费', '手续费']])
  expect(names.get('Assets:C银行账户:C现金-钱包-A')).toBe('现金 "钱包" \\ A')
  expect([...new Set(postings.map(item => item.commodity))].sort()).toEqual(['CNY', 'FUND.000001', 'FUND.000002', 'HKD', 'SH.600000', 'SZ.600000', 'USD'])
  // Text of a statement stays text, whatever it looks like.
  expect(text).toContain('"店 \\"一\\" \\\\" "第一行 第二行 ; 2026-01-01 open Assets:X 🍜"')
  expect(text.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cs}\u2028]/u)
  expect(lines(text).filter(line => /^\d.* ! /.test(line))).toEqual(['2026-02-05 ! "合成odd" ""'])
  expect(text).toContain('  Equity:C未平 0.01 CNY')
  expect(text).toContain('    account: "手动"')
  expect(text.match(/cost-unknown: TRUE/g)).toHaveLength(1)
})

it('names no hidden payment and keeps its amount', () => {
  const text = beancount(strange, 'test')
  expect(text).not.toMatch(/隐藏的店|隐藏的说明/)
  expect(text).toContain('2026-02-04 * "" "已隐藏的流水"\n  Assets:C银行账户:C招商银行-1234-小林 -88.00 CNY\n  Expenses:C餐饮 88.00 CNY')
})

it('writes books without anything', () => {
  expect(readBack(beancount(books({}), 'test'))).toMatchObject({ faults: [], postings: [], checks: [] })
  expect(beancount(books({}), 'test')).toContain('Home Ledger test，2026-03-31')
})

describe('what a later version brings', () => {
  const later = (group: string, place: string, kind: string) => {
    const own = books({ accounts: [account('bank'), account('new', '新账户', 'bank', { dashboardGroup: group })] })
    const entry = { id: 'x', kind, origin: { type: 'loan', id: 'x' }, day: '2026-01-10', lines: [
      { book: 'account', id: 'new', cents: -500n, currency: 'CNY', at: '2026-01-10' }, { book: 'equity', id: place, of: 'new', cents: 500n, currency: 'CNY', at: '2026-01-10' }] } as unknown as Entry
    return beancount(own, 'test', [entry])
  }
  it('has a place for a loan, which is a debt', () => {
    expect(later('loan', 'loan_repaid', 'loan_payment')).toMatch(/"贷款还款"\n {2}Liabilities:C\S+:C新账户 -5\.00 CNY\n {2}Equity:C贷款已还本金 5\.00 CNY/)
  })
  it('puts what nobody named into a group that the tests of all books notice', () => {
    const text = later('sketch', 'sketch', 'sketch')
    expect(text).toContain(`"sketch"\n  Assets:C${other}:C新账户 -5.00 CNY\n  Equity:C${other} 5.00 CNY`)
    expect(readBack(text).faults).toEqual([])
    expect(() => expectSameExport(books({ accounts: [account('new', '新账户', 'bank', { dashboardGroup: 'sketch' })] }))).not.toThrow()
    expect([...readBack(text).names.values()]).toContain(other)
  })
})

it.each([['招商', 'C招商'], ['A股', 'A股'], ['1号', '1号'], ['hsbc', 'Chsbc'], ['a.b_c', 'Ca-b-c'], ['é', 'Cé'], ['', 'C'], ['--', 'C']])('a name %j becomes %j', (name, expected) => { expect(part(name)).toBe(expected) })
it.each([['CNY', 'CNY'], ['sh.600000', 'SH.600000'], ['0700', 'X0700'], ['币', 'X'], ['a b!', 'A-B']])('a code %j becomes %j', (name, expected) => { expect(code(name)).toBe(expected) })
it.each([[0n, '0.00'], [-5n, '-0.05'], [123_456n, '1234.56'], [-100n, '-1.00'], [9_007_199_254_740_993n, '90071992547409.93']])('%s cents are %s', (cents, expected) => { expect(money(cents)).toBe(expected) })

describe('the reader of these tests', () => {
  const text = beancount(strange, 'test')
  it.each<[string, string, string]>([
    ['a wrong amount', '-12.05 CNY', '-12.06 CNY'], ['a wrong balance', ' 10000.00 ~', ' 10000.01 ~'], ['a wrong number of shares', ' 200 ~ 0 SH', ' 201 ~ 0 SH'],
    ['an account that is not open', '  Expenses:C餐饮:C正餐 12.05', '  Expenses:C餐饮:C早餐 12.05'], ['a quote that ends too early', '店 \\"一', '店 "一'],
  ])('notices %s', (_, from, to) => {
    expect(text).toContain(from)
    expect(readBack(text.replace(from, to)).faults).not.toEqual([])
  })
})

/** Beancount itself, as a program of its own. CI installs it and sets BEAN_CHECK to its path. */
const program = process.env.BEAN_CHECK
;(program ? describe : describe.skip)('Beancount', () => {
  let folder: string
  beforeAll(async () => { folder = await mkdtemp(join(tmpdir(), 'ledger-beancount-')) })
  afterAll(async () => { await rm(folder, { recursive: true, force: true }) })
  const check = async (text: string) => {
    const file = join(folder, 'books.beancount')
    await writeFile(file, text)
    return new Promise<string>(done => execFile(program!, ['--no-cache', file], (error, out, faults) => done(error ? `${out}${faults}` || error.message : '')))
  }
  it('takes strange books without a complaint', async () => { expect(await check(beancount(strange, 'test'))).toBe('') }, 30_000)
  it('takes books without anything', async () => { expect(await check(beancount(books({}), 'test'))).toBe('') }, 30_000)
  it.each([['amount', '-12.05 CNY', '-12.06 CNY', 'does not balance'], ['balance', ' 10000.00 ~', ' 10000.01 ~', 'Balance failed'], ['number of shares', ' 200 ~ 0 SH', ' 201 ~ 0 SH', 'Balance failed']])('notices a wrong %s', async (_, from, to, message) => {
    expect(await check(beancount(strange, 'test').replace(from, to))).toContain(message)
  }, 30_000)
})
