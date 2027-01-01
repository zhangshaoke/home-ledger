import type { FigureSource } from '@ledger/shared'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import type { Prisma } from '../../generated/client'
import { CategoriesService } from '../categories/categories.service'
import { dashboardInbox } from '../categories/inbox'
import { InvestmentsService } from '../investments/service'
import { assignCounterparts } from '../matching/counterparts'
import { ledgerTools, type LedgerServices } from '../mcp/tools'
import { amount, MetricsService, type MetricsPorts } from '../metrics/metrics.service'
import { expectSameBooks } from './compare.test-helper'
import { chooseFigures } from './source'

let root: string
let db: Awaited<ReturnType<typeof connect>>
let path: string
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-duties-'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + join(root, 'seed.db') } })
}, 15_000)
/** The sums ask the clock for today. */
const clock = (day: string) => jest.spyOn(Date, 'now').mockReturnValue(Date.parse(day + 'T12:00:00+08:00'))
beforeEach(async () => {
  path = join(root, `db-${Math.random()}.sqlite`)
  await copyFile(join(root, 'seed.db'), path)
  db = await connect('file:' + path)
  clock('2026-04-10')
  await db.account.createMany({ data: [{ id: 'bank', name: 'Bank', kind: 'bank' }, { id: 'in-transit', name: 'Transit', kind: 'clearing' }, { id: 'broker', name: 'Broker', kind: 'invest' }] })
})
afterEach(async () => {
  // The last block has a payment that lacks a cent.
  try { if (!expect.getState().currentTestName!.includes('未平')) await expectSameBooks(db) } finally {
    jest.restoreAllMocks()
    await db.$disconnect()
  }
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

const now = () => new Date('2026-04-10T04:00:00Z')

type Row = Partial<Omit<Prisma.TransactionCreateManyInput, 'amountCents'>> & { legs?: [string, number, string?][] }
/** A payment of 合成 money. Its legs are on its day, unless they name another one. */
async function pay(id: string, day: string, kind: string, cents: number, { legs = [['bank', ['income', 'refund'].includes(kind) ? cents : -cents]], ...data }: Row = {}, to: Prisma.TransactionClient = db) {
  await to.transaction.create({ data: { id, effectiveAt: day, amountCents: BigInt(cents), kind, state: 'posted', currency: 'CNY', counterparty: id, description: '', ...data } })
  for (const [accountId, amountCents, on = day] of legs) await to.posting.create({ data: { accountId, transactionId: id, effectiveAt: on, currency: data.currency ?? 'CNY', amountCents: BigInt(amountCents) } })
}
const known = (accountId: string, day: string, cents: number, data: Partial<Prisma.BalanceSnapshotUncheckedCreateInput> = {}) =>
  db.balanceSnapshot.create({ data: { id: `${accountId} ${day}`, accountId, effectiveAt: day.length === 10 ? day + ' 23:59:59.999' : day, balanceCents: BigInt(cents), ...data } })
const choose = (transactionId: string, categoryId: string) => db.transactionAnnotation.create({ data: { transactionId, categoryId, userCategory: true } })
const transfer = (id: string, day: string, cents: number, other = 'in-transit', data: Row = {}) => pay(id, day, 'transfer', cents, { legs: [['bank', -cents], [other, cents]], ...data })
/** One share costs one yuan, until the price of a day says otherwise. */
async function holding(trades: [string, string, number, number, number?, string?][], prices: [string, number][] = [['2026-01-01', 1]]) {
  await db.security.create({ data: { id: 'fund', code: '900001', name: 'Fund', type: 'bond', market: 'fund' } })
  await db.dailyPrice.createMany({ data: prices.map(([date, price]) => ({ securityId: 'fund', date, price: BigInt(Math.round(price * 10_000)) })) })
  await db.holding.create({ data: { id: 'held', accountId: 'broker', securityId: 'fund', trades: { create: trades.map(([type, date, shares, cents, fee = 0, cashTransactionId = undefined]) =>
    ({ id: `${type} ${date}`, type, date, shares: BigInt(shares * 10_000), amountCents: BigInt(cents), feeCents: BigInt(fee), cashTransactionId })) } } })
}

describe.each<FigureSource>(['sums', 'journal'])('what the page does beside its sums, from the %s', source => {
  const named = source === 'journal'
  const service = (ports: MetricsPorts = {}, on: ConstructorParameters<typeof MetricsService>[0] = db) =>
    new MetricsService(on, { source: async () => source, investments: new InvestmentsService(db, now, async () => source), ...ports })
  const march = (ports?: MetricsPorts) => service(ports).overview('month', '2026-03')
  const worthAt = async (day: string, person?: 1 | 2) => (await service().read()).netWorth(day, person)
  const balanceAt = async (id: string, day: string) => {
    const ledger = await service().read()
    return ledger.accountSummary(ledger.accounts.find(account => account.id === id)!, day)
  }

  describe('unknown stays unknown, with each reason once', () => {
    const usd = { currency: 'USD', legs: [] }
    it.each<[string, () => Promise<unknown>, (view: Awaited<ReturnType<typeof march>>) => unknown, unknown, MetricsPorts?]>([
      ['unresolved_rows', async () => { for (const id of ['a', 'b']) await pay(id, '2026-03-05', 'expense', 100, { state: 'unresolved', legs: [] }) }, view => view.expense.value, amount(0, 'unresolved_rows')],
      ['unmatched_candidates', async () => { for (const id of ['a', 'b']) await pay(id, '2026-03-05', 'expense', 100, { reason: 'unmatched_refund' }) }, view => view.expense.value, amount(200, 'unmatched_candidates'), { unmatchedMonths: async () => ['2026-03'] }],
      ['foreign_liability', async () => { for (const id of ['a', 'b']) await pay(id, '2026-03-05', 'expense', 100, usd) }, view => view.expense.value, amount(0, 'foreign_liability')],
      ['foreign_unbilled', async () => {
        for (const id of ['a', 'b']) {
          await db.sourceRecord.create({ data: { id, source: 'cmb_credit', sourceAccount: 'cmb_daily:0000', contentHash: id, occurrence: 1 } })
          await pay(id, '2026-03-05', 'expense', 100, { ...usd, sourceRecordId: id })
        }
      }, view => view.expense.value, amount(0, 'foreign_unbilled')],
      ['unverified_account', async () => {
        for (const id of ['x', 'y']) await db.account.create({ data: { id, name: id, kind: 'bank' } })
        await pay('a', '2026-03-05', 'expense', 100, { legs: [['x', -100]] })
      }, view => view.netWorth.cash, amount(-100, 'unverified_account')],
      ['missing_price', () => holding([['opening', '2026-02-01', 10, 1000], ['adjustment', '2026-03-02', 1, 0]], []), view => view.investmentReturn.value, amount(null, 'missing_price')],
      ['investments_missing', async () => {}, view => view.investmentReturn.value, amount(null, 'investments_missing'), { investments: undefined }],
      ['unlinked_trade', () => holding([['opening', '2026-02-01', 10, 1000], ['buy', '2026-03-02', 1, 100], ['buy', '2026-03-03', 1, 100]]), view => view.netWorth.bridge.adjustments, amount(200, 'unlinked_trade')],
    ])('%s', async (_, prepare, read, expected, ...[ports]) => {
      await known('bank', '2026-02-28', 0)
      await prepare()
      expect(read(await march(ports))).toEqual(expected)
    })
  })

  it('a hidden payment counts in every sum, in no number of rows and in no list', async () => {
    await pay('shown', '2026-03-05', 'expense', 200)
    await pay('secret', '2026-03-06', 'expense', 300)
    await db.hiddenTransaction.create({ data: { transactionId: 'secret', hiddenAt: new Date() } })
    const view = await march()
    expect(view).toMatchObject({ expense: { value: amount(500), count: 1 }, transactionCount: 1, recent: [{ id: 'shown' }], pace: { highlight: { name: 'shown', cents: 200 } } })
    expect(view.pace.current.at(-1)).toEqual({ day: 31, cents: 500 })
    expect((await service().read()).categorySummary('2026-03', 'expense')).toMatchObject({ count: 1, uncategorized: { count: 1, cents: 500 } })
    expect((await service().account('bank', '2026-03'))).toMatchObject({ outflow: amount(500), entryCount: 1 })
  })

  it.each([['2026-04-04', 900, 0], ['2026-04-05', 0, -900], ['2026-04-06', 0, -900]])('a transfer nobody explains, sent on March 31, as of %s', async (today, onTheWay, left) => {
    await known('bank', '2026-02-28', 5000)
    await transfer('sent', '2026-03-31', 900)
    clock(today)
    const ledger = await service().read()
    // The end of the month has not come, so the page reads it as of today.
    for (const day of [today, '2026-04-30']) expect([day, (await ledger.netWorth(day)).onTheWay]).toEqual([day, onTheWay])
    expect((await ledger.netWorth('2026-03-31'))).toMatchObject({ onTheWay: 900, total: { cents: 5000 } })
    expect(ledger.unrecorded({ from: '2026-04-01', to: '2026-04-30' })).toEqual(amount(left))
    expect((await service().overview('month', '2026-04')).netWorth.bridge).toMatchObject({ unrecorded: { cents: left }, unexplained: { cents: 0 } })
  })

  it('repaid principal is no spending, and a paying account kept by hand does not show it', async () => {
    await known('bank', '2026-02-28', 5000)
    await pay('rate', '2026-03-05', 'expense', 1000)
    await choose('rate', 'transfer-3')
    expect(await march()).toMatchObject({ expense: { value: { cents: 0 }, count: 0 }, netWorth: { total: { cents: 4000 }, bridge: { unrecorded: { cents: -1000 }, unexplained: { cents: 0 } } } })
    await db.account.update({ where: { id: 'bank' }, data: { mode: 'manual' } })
    expect(await march()).toMatchObject({ expense: { value: { cents: 0 } }, netWorth: { total: { cents: 5000 }, bridge: { unrecorded: { cents: 0 }, unexplained: { cents: 0 } } } })
  })

  it('a deposit account without a first row opens with what it paid out', async () => {
    await db.account.create({ data: { id: 'deposit:合成银行', name: 'Deposit', kind: 'bank' } })
    await known('bank', '2026-03-31', 9000)
    await pay('back', '2026-02-10', 'transfer', 500, { legs: [['deposit:合成银行', -500], ['bank', 500]] })
    await transfer('again', '2026-03-10', 300, 'deposit:合成银行')
    for (const [day, cents] of [['2026-01-31', 500], ['2026-02-10', 0], ['2026-02-28', 0], ['2026-03-31', 300]] as const) expect([day, (await balanceAt('deposit:合成银行', day)).balance]).toEqual([day, amount(cents)])
    expect((await march()).netWorth.bridge.unexplained.cents).toBe(0)
  })

  it('a balance before the first known one is read backwards', async () => {
    await pay('spent', '2026-03-10', 'expense', 200)
    await known('bank', '2026-03-31', 1000)
    expect((await balanceAt('bank', '2026-02-28')).balance).toEqual(amount(1200))
    expect((await march()).netWorth.bridge).toMatchObject({ opening: { cents: 1200 }, adjustments: amount(0), unexplained: { cents: 0 } })
  })

  it('a balance with a time on a day of rows without one is ambiguous, until the owner accepts it', async () => {
    await known('bank', '2026-02-28', 1000)
    await pay('spent', '2026-03-10', 'expense', 200)
    const { id } = await known('bank', '2026-03-10 12:00:00.000', 1000)
    expect(await balanceAt('bank', '2026-03-31')).toMatchObject({ balance: amount(800, 'unverified_account'), toVerify: true })
    await db.balanceSnapshot.update({ where: { id }, data: { acknowledged: true } })
    expect(await balanceAt('bank', '2026-03-31')).toMatchObject({ balance: amount(800), toVerify: false })
  })

  it('an account kept by hand ignores its rows, which still are spending', async () => {
    await db.account.create({ data: { id: 'card', name: 'Card', kind: 'liability', mode: 'manual' } })
    await known('bank', '2026-02-28', 0)
    await known('card', '2026-02-28', -1000)
    await pay('spent', '2026-03-05', 'expense', 300, { legs: [['card', -300]] })
    expect((await balanceAt('card', '2026-03-31')).balance).toEqual(amount(-1000))
    const { expense, netWorth } = await march()
    expect([expense.value, netWorth.change.cents]).toEqual([amount(300), 0])
    expect(netWorth.bridge).toMatchObject(named ? { named: [{ key: 'by_hand', value: amount(300) }], unexplained: { cents: 0 } } : { named: [], unexplained: { cents: 300 } })
  })

  it('rows of an account without a balance are shown apart', async () => {
    await db.account.create({ data: { id: 'wallet', name: 'Wallet', kind: 'wallet' } })
    await known('bank', '2026-02-28', 5000)
    await pay('spent', '2026-03-05', 'expense', 200, { legs: [['wallet', -200]] })
    const { netWorth, groups } = await service().accounts('2026-03')
    expect(netWorth).toMatchObject({ value: amount(4800, 'unverified_account'), accountsCents: 5000, unfilledCents: -200, onTheWayCents: 0 })
    expect(groups.find(({ group }) => group === 'platform')!.total).toEqual(amount(null, 'unverified_account'))
  })

  it('a foreign balance counts with the value the owner typed, and asks again after the next row', async () => {
    await db.account.create({ data: { id: 'usd', name: 'USD card', kind: 'liability', currency: 'USD' } })
    const snapshot = await known('usd', '2026-02-28', -5000)
    const quote = async () => {
      const ledger = await service().read()
      return ledger.foreignQuote(ledger.accounts.find(account => account.id === 'usd')!, ledger.snapshots.get('usd')!.at(-1)!)
    }
    expect((await worthAt('2026-03-31')).liabilities).toEqual(amount(null, 'unverified_account', 'foreign_liability'))
    expect(await quote()).toMatchObject({ balanceCents: -5000n })
    await db.balanceSnapshot.update({ where: { id: snapshot.id }, data: { cnyCents: -36_000n } })
    expect((await worthAt('2026-03-31')).liabilities).toEqual(amount(-36_000))
    expect(await quote()).toBeNull()
    await pay('abroad', '2026-03-05', 'expense', 700, { currency: 'USD', legs: [['usd', -700]] })
    expect((await worthAt('2026-03-31')).liabilities).toEqual(amount(null, 'unverified_account', 'foreign_liability'))
    expect((await worthAt('2026-02-28')).liabilities).toEqual(amount(-36_000))
    expect(await quote()).toMatchObject({ balanceCents: -5700n })
  })

  it('the money of a purchase, a sale and a refunded part is neither income nor spending', async () => {
    await known('bank', '2026-02-28', 500_000)
    await pay('bought', '2026-03-05', 'expense', 101_200)
    await pay('returned', '2026-03-06', 'transfer', 200, { parentId: 'bought', legs: [['bank', 200]] })
    await pay('sold', '2026-03-20', 'income', 49_500)
    await holding([['opening', '2026-02-01', 100, 10_000], ['buy', '2026-03-09', 1000, 100_000, 1000, 'bought'], ['sell', '2026-03-18', 500, 50_000, 500, 'sold']], [['2026-01-01', 1], ['2026-03-01', 1.05], ['2026-03-31', 1.1]])
    const view = await march()
    // 600 shares at 1.10 are 660. Without the 100 before and the 515 paid in, 45 were earned.
    expect(view).toMatchObject({ income: { value: amount(0) }, expense: { value: amount(0), count: 0 }, investmentReturn: { value: amount(4500), marketValue: amount(66_000) } })
    expect(view.netWorth).toMatchObject({ total: { cents: 514_500 }, change: { cents: 4500 }, bridge: { adjustments: amount(0), unrecorded: amount(0), unexplained: { cents: 0 } } })
    // The shares cost 1110 for 1100 pieces, so 605.45 for the 600 that are left.
    expect(await new InvestmentsService(db, now, async () => source).overview('2026-03')).toMatchObject({
      marketValue: { value: amount(66_000), fundCents: 66_000, stockCents: 0, changeRate: 5.6 }, monthReturn: { value: amount(4500), rate: .45 },
      totalReturn: { value: amount(4500), investedCents: 61_500, holding: amount(5455), realized: amount(-955) },
      funds: [{ shares: '600', marketValue: amount(66_000), monthReturn: amount(4500), cost: amount(60_545), holdingReturn: amount(5455), realizedReturn: amount(-955) }], stocks: [],
    })
    for (const [day, cents] of [['2026-03-05', 101_200], ['2026-03-08', 101_000], ['2026-03-09', 0], ['2026-03-18', 49_500], ['2026-03-20', 0]] as const) expect([day, (await worthAt(day)).onTheWay]).toEqual([day, cents])
  })

  it('money on its way is in the sum of the household and of neither person', async () => {
    await db.account.create({ data: { id: 'other', name: 'Other', kind: 'bank', personId: 2 } })
    await known('bank', '2026-02-28', 5000)
    await known('other', '2026-02-28', 3000)
    await transfer('sent', '2026-03-30', 900)
    const day = '2026-03-31'
    expect([await worthAt(day), await worthAt(day, 1), await worthAt(day, 2)].map(({ total, onTheWay }) => [total, onTheWay])).toEqual([[amount(8000), 900], [amount(4100), 0], [amount(3000), 0]])
  })

  it('what is due comes from the balance, for cards only', async () => {
    const data = { kind: 'liability', repaymentDay: 10 }
    await db.account.createMany({ data: [{ id: 'card', name: 'Card', ...data }, { id: 'paid', name: 'Paid card', ...data }, { id: 'loan', name: 'Loan', kind: 'liability' }, { id: 'giro', name: 'Giro', kind: 'bank', repaymentDay: 10 }] })
    for (const [id, cents] of [['card', -500], ['paid', -100], ['loan', -90_000], ['giro', -700]] as const) await known(id, '2026-02-28', cents)
    await pay('spent', '2026-03-05', 'expense', 50, { legs: [['card', -50]] })
    await transfer('repaid', '2026-03-10', 100, 'paid')
    expect((await service().read()).repayments('2026-04-10')).toEqual([{ id: 'card', name: 'Card', repaymentDay: 10, cnyCents: -550, originalCurrency: null, originalCents: null }])
  })

  it('a reimbursement is income that is told apart', async () => {
    await pay('salary', '2026-03-05', 'income', 1000)
    await pay('back', '2026-03-06', 'income', 300)
    await choose('back', 'work-2')
    expect((await march()).income).toMatchObject({ value: amount(1300), reimbursementCents: 300 })
  })

  it('explain_balance names the start, the direction and the sums', async () => {
    await db.account.create({ data: { id: 'card', name: 'Card', kind: 'liability' } })
    await pay('spent', '2026-03-10', 'expense', 200)
    await pay('bought', '2026-03-11', 'expense', 50, { legs: [['card', -50]] })
    await transfer('repaid', '2026-03-12', 30, 'card')
    await known('bank', '2026-03-31', 1000)
    await known('card', '2026-02-28', -100)
    const tool = ledgerTools({ db, metrics: service() } as LedgerServices).find(({ name }) => name === 'explain_balance')!
    const ask = async (account: string, date: string) => JSON.parse((await tool.answer({ account, date })).text) as unknown
    expect(await ask('Bank', '2026-02-28')).toMatchObject({ anchor: { type: 'typed_in', date: '2026-03-31', balance: '10.00' }, direction: 'backwards', sum_of_movements: '-2.30', balance: '12.30',
      movements: [{ kind: 'purchases', count: 1, sum: '-2.00' }, { kind: 'transfers_out', count: 1, sum: '-0.30' }] })
    expect(await ask('Card', '2026-03-31')).toMatchObject({ anchor: { type: 'typed_in', date: '2026-02-28', balance: '-1.00' }, direction: 'forwards', sum_of_movements: '-0.20', balance: '-1.20',
      movements: [{ kind: 'purchases', count: 1, sum: '-0.50' }, { kind: 'repayments', count: 1, sum: '0.30' }] })
  })

  it.each([['without a balance', undefined, 'card'], ['before a balance that lacks it', -700, 'card'], ['before a balance that is explained without it', -1000, undefined]])('a repayment finds its card %s, and the journal is not asked', async (_, after, expected) => {
    await db.account.createMany({ data: [{ id: 'bank:合成银行:0001', name: '储蓄卡', kind: 'bank' }, { id: 'bank:招商银行:0000', name: '招商银行', kind: 'bank' }, { id: 'card', name: '招商银行信用卡', kind: 'liability' }] })
    await known('card', '2026-02-28', -1000)
    if (after) await known('card', '2026-03-31', after)
    await db.sourceRecord.create({ data: { id: 'r', source: 'cmb_debit', sourceAccount: 'x', contentHash: 'r', occurrence: 1 } })
    await pay('repaid', '2026-03-10', 'transfer', 300, { sourceRecordId: 'r', reason: 'unknown_transfer_counterpart', description: '信用卡自动还款', legs: [['bank:招商银行:0000', -300], ['in-transit', 300]] })
    const read = jest.spyOn(MetricsService.prototype, 'read')
    const found = await db.$transaction(tx => assignCounterparts(tx, new Set()))
    expect(read).not.toHaveBeenCalled()
    expect(found.get('repaid')).toBe(expected)
  })

  it('an import while the page reads counts wholly or not at all', async () => {
    await known('bank', '2026-02-28', 5000)
    const other = await connect('file:' + path)
    let imported = false
    /** Right after the payments are read, another process brings in one more. */
    const interrupted = new Proxy(db, { get: (target, key) => key === '$transaction'
      ? (run: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => target.$transaction(tx => run(new Proxy(tx, { get: (inner, name) => name !== '$queryRaw' || imported ? inner[name as never]
        : async (...query: [never]) => {
          const rows = await inner.$queryRaw(...query)
          if (!imported) {
            imported = true
            await pay('late', '2026-03-05', 'expense', 200, {}, other)
          }
          return rows
        } })), options)
      : target[key as never] })
    try {
      const { expense, netWorth } = await service({}, interrupted).overview('month', '2026-03')
      expect([imported, expense.value.cents, netWorth.total.cents, netWorth.bridge.unexplained.cents]).toEqual([true, 0, 5000, 0])
      expect((await march()).expense.value.cents).toBe(200)
    } finally { await other.$disconnect() }
  })

  describe('what was 未解释 has its name', () => {
    it.each<[string, () => Promise<unknown>, number]>([
      ['timing', () => pay('late', '2026-03-31', 'expense', 500, { legs: [['bank', -500, '2026-04-02']] }), 500],
      ['unknown_account', () => pay('nobody', '2026-03-05', 'expense', 400, { legs: [] }), 400],
    ])('%s', async (key, prepare, cents) => {
      await known('bank', '2026-02-28', 5000)
      await prepare()
      const { bridge } = (await march()).netWorth
      expect(bridge).toMatchObject(named ? { named: [{ key, value: amount(cents) }], unexplained: { cents: 0 } } : { named: [], unexplained: { cents } })
    })
    it.each<[string, () => Promise<unknown>]>([
      ['on its way', () => transfer('planned', '2026-04-20', 600)],
      ['to an account kept by hand', async () => {
        await db.account.create({ data: { id: 'cash', name: 'Cash', kind: 'bank', mode: 'manual' } })
        await known('cash', '2026-02-28', 0)
        await transfer('planned', '2026-04-20', 600, 'cash')
      }],
      ['of a loan', async () => {
        await pay('planned', '2026-04-20', 'expense', 600)
        await choose('planned', 'transfer-3')
      }],
    ])('not_yet, %s', async (_, prepare) => {
      await known('bank', '2026-02-28', 5000)
      await prepare()
      const { bridge } = (await service().overview('month', '2026-04')).netWorth
      expect(bridge).toMatchObject(named ? { named: [{ key: 'not_yet', value: amount(-600) }], unexplained: { cents: 0 } } : { named: [], unexplained: { cents: -600 } })
    })
  })
})

describe('a payment that does not balance, 未平', () => {
  const from = (source: FigureSource) => new MetricsService(db, { source: async () => source, investments: new InvestmentsService(db, now, async () => source) })
  const journal = () => from('journal')
  const march = () => journal().overview('month', '2026-03')
  const inbox = (source: FigureSource = 'journal') => dashboardInbox(db, new CategoriesService(db), from(source))
  const open = async () => (await inbox().list()).filter(item => item.type === 'open_entry')
  const accountsAt = async (day: string) => {
    const ledger = await journal().read()
    return Object.fromEntries(await Promise.all(ledger.shownAccounts().filter(({ kind }) => kind !== 'invest').map(async account => [account.id, await ledger.balanceAt(account, day)] as const)))
  }
  beforeEach(async () => {
    await db.account.createMany({ data: [{ id: 'card', name: 'Card', kind: 'liability' }, { id: 'other', name: 'Other', kind: 'bank' }] })
    for (const id of ['bank', 'card', 'other']) await known(id, '2026-02-28', 5000)
    await pay('fine', '2026-02-10', 'expense', 50)
    await pay('short', '2026-03-10', 'transfer', 900, { legs: [['bank', -900], ['card', 899]] })
  })

  it('stands in the bridge, makes only what it touches partial, and is named once', async () => {
    const view = await march()
    expect(view.netWorth.bridge).toMatchObject({ named: [{ key: 'open', value: amount(-1) }], unexplained: { cents: 0 } })
    for (const value of [view.netWorth.total, view.income.value, view.expense.value]) expect(value).toMatchObject({ partial: true, reasons: ['open_entry'] })
    const february = await journal().overview('month', '2026-02')
    for (const value of [february.netWorth.total, february.expense.value]) expect(value.partial).toBe(false)
    expect(await accountsAt('2026-03-31')).toEqual({ bank: amount(4100, 'open_entry'), card: amount(5899, 'open_entry'), other: amount(5000) })
    expect(await accountsAt('2026-03-09')).toMatchObject({ bank: amount(5000), card: amount(5000) })
    expect(await open()).toMatchObject([{ id: 'open_entry:short', title: 'short', detail: '两边相差 1 分', month: '2026-03', actions: [], transactions: [{ id: 'short' }] }])
  })

  it('no longer makes an account partial after its next known balance', async () => {
    await known('card', '2026-03-20', 5899)
    expect(await accountsAt('2026-03-31')).toMatchObject({ bank: amount(4100, 'open_entry'), card: amount(5899) })
    expect(await accountsAt('2026-03-15')).toMatchObject({ card: amount(5899, 'open_entry') })
  })

  it('tells nothing about a hidden payment but that there is one', async () => {
    await db.hiddenTransaction.create({ data: { transactionId: 'short', hiddenAt: new Date() } })
    const items = await open()
    expect(items).toMatchObject([{ id: 'open_entry:hidden-1', title: '一笔已隐藏的流水', detail: '两边相差 1 分', transactions: [] }])
    expect(JSON.stringify(items)).not.toContain('short')
  })

  it('cannot be answered, and the old sums do not know it', async () => {
    await expect(inbox().act('open_entry:short', { action: 'acknowledge' })).rejects.toThrow()
    expect((await inbox('sums').list()).filter(item => item.type === 'open_entry')).toEqual([])
    expect((await from('sums').overview('month', '2026-03')).netWorth.bridge).toMatchObject({ named: [], unexplained: { cents: -1 } })
  })
})

describe('the detail of a payment', () => {
  const folder = process.env.LEDGER_DATA_DIR
  beforeEach(() => { process.env.LEDGER_DATA_DIR = join(root, 'figures') })
  afterEach(async () => {
    if (folder === undefined) delete process.env.LEDGER_DATA_DIR
    else process.env.LEDGER_DATA_DIR = folder
    await rm(join(root, 'figures'), { recursive: true, force: true })
  })
  const flows = async () => Object.fromEntries((await new CategoriesService(db).transactions({})).entries.map(({ id, flow }) => [id, flow && `${flow.from.join('、')} → ${flow.to.join('、')}`]))

  it('shows from where to where the money went', async () => {
    await db.account.createMany({ data: [{ id: 'card', name: 'Card', kind: 'liability' }, { id: 'twin', name: 'Bank', kind: 'bank' }, { id: 'cash', name: 'Cash', kind: 'bank', mode: 'manual' }] })
    await pay('meal', '2026-03-01', 'expense', 100, { legs: [['card', -100]] })
    await choose('meal', 'food-1')
    await pay('new', '2026-03-02', 'expense', 100)
    await pay('fee', '2026-03-02', 'fee', 3)
    await pay('wage', '2026-03-03', 'income', 1000)
    await choose('wage', 'work-1')
    await pay('back', '2026-03-04', 'refund', 40, { parentId: 'meal', legs: [['card', 40]] })
    await pay('repaid', '2026-03-05', 'transfer', 60, { legs: [['bank', -60], ['card', 60, '2026-03-06']] })
    await pay('same name', '2026-03-05', 'transfer', 60, { legs: [['bank', -60], ['twin', 60]] })
    await pay('two cards', '2026-03-05', 'expense', 60, { legs: [['bank', -20], ['card', -40]] })
    await pay('pocket', '2026-03-05', 'transfer', 60, { legs: [['bank', -60], ['bank', 60]] })
    await pay('late', '2026-03-31', 'expense', 50, { legs: [['card', -50, '2026-04-02']] })
    await pay('by hand', '2026-03-06', 'expense', 50, { legs: [['cash', -50]] })
    await transfer('taken out', '2026-03-06', 50, 'cash')
    await pay('nobody', '2026-03-07', 'expense', 50, { legs: [] })
    await pay('loan', '2026-03-08', 'expense', 50)
    await choose('loan', 'transfer-3')
    await transfer('outside', '2026-03-09', 50, 'in-transit', { reason: 'outside_account' })
    await transfer('old', '2026-03-09', 50)
    await transfer('recent', '2026-04-08', 50)
    await pay('void', '2026-03-09', 'expense', 50, { state: 'voided', legs: [] })
    await pay('bought', '2026-03-10', 'expense', 100)
    await pay('sold', '2026-03-20', 'income', 50)
    await holding([['opening', '2026-02-01', 1, 100], ['buy', '2026-03-12', 1, 100, 0, 'bought'], ['sell', '2026-03-19', 0.5, 50, 0, 'sold']])
    expect(await flows()).toEqual({
      meal: 'Card → 正餐', new: 'Bank → 待分类', fee: 'Bank → 手续费', wage: '工资 → Bank', back: '正餐 → Card', repaid: 'Bank → Card', 'same name': 'Bank → Bank', 'two cards': 'Bank、Card → 待分类',
      pocket: undefined, late: 'Card → 待分类', 'by hand': 'Cash → 待分类', 'taken out': 'Bank → Cash', nobody: '账户不明 → 待分类', loan: 'Bank → 还贷款本金', outside: 'Bank → 账本以外', old: 'Bank → 账本以外',
      recent: 'Bank → 在途', void: undefined, bought: 'Bank → Broker', sold: 'Broker → Bank',
    })
    await chooseFigures('sums')
    expect(new Set(Object.values(await flows()))).toEqual(new Set([undefined]))
  })
})
