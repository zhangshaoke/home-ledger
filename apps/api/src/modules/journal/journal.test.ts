import { bridge, replay, scenario } from '../metrics/reference.test-helper'
import { noLoans } from '../loans/books'
import { compare, readBooks, sumsOf } from './compare'
import { JournalLedger } from './figures'
import { journal, lackOf, type Books, type Entry, type Line } from './journal'

type Moment = Awaited<ReturnType<typeof readBooks>>
const end = ' 23:59:59.999'
const around: Moment['around'] = { sources: [], savingsTarget: 0.5, charges: [] }
const account = (id: string, kind = 'bank', mode = 'auto', extra = {}) =>
  ({ id, name: id, kind, mode, currency: 'CNY', dashboardGroup: null, personId: 1, ...extra }) as unknown as Books['accounts'][number]
const row = (id: string, day: string, kind: string, cents: number, extra: Partial<Books['rows'][number]> = {}): Books['rows'][number] =>
  ({ id, counterparty: id, description: '', date: day, kind, principal: 0, state: 'posted', reason: null, categoryId: null, parentId: null, cents: BigInt(cents), currency: 'CNY', source: 'cmb-debit', ...extra })
const leg = (transactionId: string, accountId: string, day: string, cents: number, currency = 'CNY'): Books['legs'][number] => ({ accountId, transactionId, date: day, cents: BigInt(cents), currency })
const balance = (id: string, accountId: string, day: string, cents: number): Books['snapshots'][number] =>
  ({ id, accountId, effectiveAt: day.length === 10 ? day + end : day, balanceCents: BigInt(cents), acknowledged: false }) as Books['snapshots'][number]
/** One share costs 1 yuan, so the number of cents is the number of hundredths of a share. */
const trade = (id: string, type: string, day: string, shares: number, cents: number, fee = 0) =>
  ({ id, type, date: day, shares: BigInt(shares) * 100n, amountCents: BigInt(cents), feeCents: BigInt(fee), holdingId: 'fund' })
const holding = (trades: ReturnType<typeof trade>[], priced: string[]) => ({ id: 'fund', accountId: 'invest', trades,
  account: account('invest', 'invest'), security: { id: 's', code: '000001', name: 'Fund', type: 'fund', market: 'CN', prices: priced.map(date => ({ date, price: 10_000n })) } }) as unknown as Books['positions'][number]
const books = (change: Partial<Moment> = {}): Moment => ({ rows: [], legs: [], accounts: [account('bank'), account('card', 'liability'), account('cash', 'cash', 'manual'), account('in-transit', 'clearing'), account('invest', 'invest')],
  snapshots: [], positions: [], links: new Map(), funds: [], loans: noLoans, today: '2026-03-31', around, ...change })
/** One line as text: place, amount and day. */
const text = ({ book, id, cents, currency, at, ...line }: Line) => `${book}${id ? ':' + id : ''}${'of' in line && line.of ? '(' + line.of + ')' : ''} ${cents}${currency === 'CNY' ? '' : ' ' + currency} ${at.slice(0, 10)}`
/** As text: jest cannot hand a bigint to its other processes. */
const lacks = ({ lines }: Entry) => lackOf(lines).map(([currency, cents]) => `${cents} ${currency}`)
const shown = (change: Partial<Moment>) => journal(books(change)).map(entry => [entry.kind, ...entry.lines.map(text)])

/** The sums of the page ask the clock for today. */
const clock = (day: string) => jest.spyOn(Date, 'now').mockReturnValue(Date.parse(day + 'T12:00:00+08:00'))
beforeEach(() => { clock('2026-03-31') })
afterEach(() => { jest.restoreAllMocks() })

describe('the entries of each kind, written by hand', () => {
  const one = (kind: string, cents: number, legs: Books['legs'], extra = {}) => shown({ rows: [row('r', '2026-01-10', kind, cents, extra)], legs })
  it.each<[string, Parameters<typeof one>, string[][]]>([
    ['spending', ['expense', -500, [leg('r', 'bank', '2026-01-10', -500)], { categoryId: 'food' }], [['expense', 'account:bank -500 2026-01-10', 'expense:food 500 2026-01-10']]],
    ['income', ['income', 500, [leg('r', 'bank', '2026-01-10', 500)], { categoryId: 'salary' }], [['income', 'account:bank 500 2026-01-10', 'income:salary -500 2026-01-10']]],
    ['a refund lowers the spending', ['refund', 200, [leg('r', 'card', '2026-01-10', 200)], { categoryId: 'food' }], [['refund', 'account:card 200 2026-01-10', 'expense:food -200 2026-01-10']]],
    ['a fee', ['fee', 3, [leg('r', 'bank', '2026-01-10', -3)]], [['fee', 'account:bank -3 2026-01-10', 'expense 3 2026-01-10']]],
    ['spending abroad', ['expense', -700, [leg('r', 'card', '2026-01-10', -700, 'USD')], { currency: 'USD' }], [['expense', 'account:card -700 USD 2026-01-10', 'expense 700 USD 2026-01-10']]],
    ['a repayment of one day', ['transfer', 900, [leg('r', 'bank', '2026-01-10', -900), leg('r', 'card', '2026-01-10', 900)]], [['transfer', 'account:bank -900 2026-01-10', 'account:card 900 2026-01-10']]],
    ['an unknown own account', ['expense', -500, []], [['expense', 'equity:unknown_account -500 2026-01-10', 'expense 500 2026-01-10']]],
    ['cash spent on an account kept by hand', ['expense', -500, [leg('r', 'cash', '2026-01-10', -500)]], [['expense', 'equity:by_hand(cash) -500 2026-01-10', 'expense 500 2026-01-10']]],
    ['a loan', ['transfer', 900, [leg('r', 'bank', '2026-01-10', -900)], { principal: 1 }], [['loan_principal', 'account:bank -900 2026-01-10', 'equity:loan_principal 900 2026-01-10']]],
    ['a transfer out of the books', ['transfer', 900, [leg('r', 'bank', '2026-01-10', -900), leg('r', 'in-transit', '2026-01-10', 900)], { reason: 'outside_account' }],
      [['transfer', 'account:bank -900 2026-01-10', 'transit 900 2026-01-10'], ['left', 'transit -900 2026-01-10', 'equity:left 900 2026-01-10']]],
    ['a transfer whose other side never came leaves after 5 days', ['transfer', 900, [leg('r', 'bank', '2026-01-10', -900), leg('r', 'in-transit', '2026-01-10', 900)], { reason: 'unknown_transfer_counterpart' }],
      [['transfer', 'account:bank -900 2026-01-10', 'transit 900 2026-01-10'], ['left', 'transit -900 2026-01-15', 'equity:left 900 2026-01-15']]],
    ['a row that is not decided moves nothing', ['expense', -500, [leg('r', 'bank', '2026-01-10', -500)], { state: 'unresolved' }], []],
  ])('%s', (_, input, expected) => { expect(one(...input)).toEqual(expected) })

  it('a payment with two dates waits in between', () => {
    expect(shown({ rows: [row('r', '2026-01-31', 'expense', -500)], legs: [leg('r', 'card', '2026-02-02', -500)] })).toEqual([
      ['expense', 'expense 500 2026-01-31', 'equity:timing -500 2026-01-31'], ['expense', 'account:card -500 2026-02-02', 'equity:timing 500 2026-02-02']])
  })
  it('the first balance opens, a later one tells what the rows do not explain', () => {
    expect(shown({ rows: [row('r', '2026-01-10', 'expense', -500)], legs: [leg('r', 'bank', '2026-01-10', -500)], snapshots: [balance('a', 'bank', '2026-01-20', 1000), balance('b', 'bank', '2026-02-20', 900)] }).slice(1)).toEqual([
      ['opening', 'account:bank 1500 0000-00-00', 'equity:opening(bank) -1500 0000-00-00'], ['difference', 'account:bank -100 2026-02-20', 'equity:difference(bank) 100 2026-02-20']])
  })
  it('a holding is bought with a fee and sold at a gain', () => {
    const trades = [trade('o', 'opening', '2025-12-31', 0, 0), trade('b', 'buy', '2026-01-05', 100, 10000, 20), trade('s', 'sell', '2026-02-05', 50, 6000, 10)]
    expect(shown({ positions: [holding(trades, [])] }).slice(1)).toEqual([
      ['trade', 'holding:fund 10020 2026-01-05', 'equity:unlinked_trade(fund) -10020 2026-01-05'],
      ['trade', 'holding:fund -5010 2026-02-05', 'equity:unlinked_trade(fund) 5990 2026-02-05', 'gain:fund -980 2026-02-05']])
  })
})

it('names exactly one origin in every entry, and no entry twice', () => {
  const entries = journal(seeded(7))
  expect(new Set(entries.map(entry => entry.id)).size).toBe(entries.length)
  for (const entry of entries) expect([entry.id.startsWith(`${entry.origin.type}:${entry.origin.id}:`), lacks(entry)]).toEqual([true, []])
})

/** The books of the reference model. Its trade is a real holding at a price of one, with the payment linked. */
function seeded(seed: number): Moment {
  const s = scenario(seed)
  const cash = s.events.find(event => event.id === 'trade')!
  const fee = s.events.find(event => event.id === 'trade:fee')!.cents
  const day = s.clearing[1].date
  const buy = cash.kind === 'expense'
  // The reference starts with 2000 in investments.
  const trades = [trade('open', 'opening', '2025-12-31', 2000, 2000), trade('t', buy ? 'buy' : 'sell', day, Math.abs(cash.cents), Math.abs(cash.cents), fee)]
  return books({
    accounts: [account('auto'), account('manual', 'bank', 'manual'), account('in-transit', 'clearing'), account('invest', 'invest')],
    rows: s.events.filter(event => !event.mergedIntoId).map(({ id, date, kind, cents, state, parentId }) => row(id, date, kind, cents, { state: state ?? 'posted', parentId: parentId ?? null })),
    // Like the query: no legs of a copy or of a payment that is not decided.
    legs: s.legs.filter(item => !['purchase-copy', 'disputed'].includes(item.event)).map(item => leg(item.event, item.account, item.date, item.cents)),
    snapshots: s.snapshots.map((item, index) => balance(String(index), item.account, item.date, item.cents)).sort((a, b) => a.effectiveAt < b.effectiveAt ? -1 : a.effectiveAt > b.effectiveAt ? 1 : 0),
    positions: [holding(trades, ['2025-12-31'])],
    links: new Map([['t', { trade: trades[1], eventIds: s.linked, legs: new Map([[cash.date, BigInt(-s.clearing[0].cents)]]) }]]) as unknown as Books['links'],
  })
}

const seeds = Array.from({ length: 256 }, (_, index) => index + 1)
const periods = [['2025-12-31', '2026-01-31'], ['2026-01-31', '2026-02-28']]
const next = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
const count = ({ differences }: { differences: object }) => Object.values(differences).reduce((sum: number, value: number) => sum + value, 0)

it('agrees with the independent chronological replay on 256 seeded books', async () => {
  for (const seed of seeds) {
    const s = scenario(seed)
    const input = seeded(seed)
    const ledger = new JournalLedger(input)
    for (const [from, to] of periods) {
      const expected = bridge(s, from, to)
      const range = { from: next(from), to }
      const { income, expense } = ledger.totals(range)
      const actual = { opening: (await ledger.netWorth(from)).total, closing: (await ledger.netWorth(to)).total, income, expense,
        investmentReturn: await ledger.investmentReturn(range), adjustments: await ledger.adjustments(range), unrecorded: ledger.unrecorded(range) }
      expect([seed, { ...Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, value.cents])), unexplained: Number(ledger.other(range, ['timing', 'unknown_account', 'by_hand'])) }]).toEqual([seed, expected])
      const { balances } = replay(s, to)
      const accounts = (await ledger.groups(to)).flatMap(group => group.accounts)
      expect([seed, Object.fromEntries(accounts.filter(({ id }) => id in balances).map(({ id, balance }) => [id, balance.cents]))]).toEqual([seed, balances])
    }
  }
})

it('finds no difference from the figures of the page on the seeded books', async () => {
  for (const seed of seeds) expect([seed, (await compare(seeded(seed))).examples]).toEqual([seed, []])
})

it('does not depend on the order in which the rows came in', () => {
  let state = 5
  const shuffled = <T>(list: T[]) => list.map(item => [state = (Math.imul(state, 1664525) + 1013904223) >>> 0, item] as const).sort(([a], [b]) => a - b).map(([, item]) => item)
  const sorted = (entries: Entry[]) => entries.map(({ id, kind, day, lines }) => JSON.stringify([id, kind, day, lines.map(text).sort()])).sort()
  for (const seed of seeds.slice(0, 64)) {
    const input = seeded(seed)
    // Balances come sorted by time from the database.
    expect(sorted(journal({ ...input, rows: shuffled(input.rows), legs: shuffled(input.legs), accounts: shuffled(input.accounts) }))).toEqual(sorted(journal(input)))
  }
})

it('shows what an entry lacks as 未平 and counts it', async () => {
  const input = books({ rows: [row('good', '2026-01-09', 'expense', -100), row('bad', '2026-01-10', 'transfer', 900)],
    legs: [leg('good', 'bank', '2026-01-09', -100), leg('bad', 'bank', '2026-01-10', -900), leg('bad', 'card', '2026-01-10', 899)] })
  const entry = journal(input).find(({ origin }) => origin.id === 'bad')!
  expect(entry.lines.map(text)).toEqual(['account:bank -900 2026-01-10', 'account:card 899 2026-01-10', 'equity:open 1 2026-01-10'])
  expect(lacks(entry)).toEqual(['-1 CNY'])
  const { differences, examples } = await compare(input)
  expect(differences.entry).toBe(1)
  expect(examples).toContain('entry transfer transaction:bad:1:  -> -1 CNY')
  // Two currencies never make up for each other.
  const mixed = books({ rows: [row('r', '2026-01-10', 'transfer', 900)], legs: [leg('r', 'bank', '2026-01-10', -900), leg('r', 'card', '2026-01-10', 900, 'USD')] })
  expect(lacks(journal(mixed)[0])).toEqual(['-900 CNY', '900 USD'])
})

it('the written expected difference is the only one: two dates in two months', async () => {
  const input = books({ rows: [row('open', '2025-12-31', 'income', 5000), row('r', '2026-01-31', 'expense', -500)], legs: [leg('open', 'bank', '2025-12-31', 5000), leg('r', 'bank', '2026-02-02', -500)] })
  const { differences, expected } = await compare(input)
  expect([differences, expected]).toEqual([{}, 2])
  expect(Number(new JournalLedger(input).other({ from: '2026-01-01', to: '2026-01-31' }, ['timing']))).toBe(500)
  expect(Number(new JournalLedger(input).other({ from: '2026-02-01', to: '2026-02-28' }, ['timing']))).toBe(-500)
})

it('moves nothing on a day that has not come yet', async () => {
  clock('2026-03-20')
  const input = books({ today: '2026-03-20', rows: [row('waits', '2026-03-18', 'transfer', 900), row('later', '2026-03-25', 'transfer', 70, { reason: 'outside_account' })],
    legs: [leg('waits', 'bank', '2026-03-18', -900), leg('waits', 'in-transit', '2026-03-18', 900), leg('later', 'bank', '2026-03-25', -70), leg('later', 'in-transit', '2026-03-25', 70)] })
  const entries = journal(input)
  expect(entries.map(({ kind }) => kind)).toEqual(['transfer', 'transfer'])
  expect((await new JournalLedger(input).netWorth('2026-03-31')).onTheWay).toEqual((await sumsOf(input).netWorth('2026-03-31')).onTheWay)
  const { examples, expected } = await compare(input)
  expect([examples, expected]).toEqual([[], 1])
})

it.each<[string, Partial<Books['rows'][number]>, Books['legs']]>([
  ['a transfer to an account kept by hand', {}, [leg('later', 'bank', '2026-03-25', -70), leg('later', 'cash', '2026-03-25', 70)]],
  ['principal', { principal: 1 }, [leg('later', 'bank', '2026-03-25', -70)]],
])('names %s of a day that has not come yet', async (_, extra, legs) => {
  clock('2026-03-20')
  const input = books({ today: '2026-03-20', rows: [row('later', '2026-03-25', 'transfer', 70, extra)], legs })
  const { examples, expected } = await compare(input)
  expect([examples, expected]).toEqual([[], 1])
  const march = { from: '2026-03-01', to: '2026-03-31' }
  expect([Number(new JournalLedger(input).other(march, ['not_yet'])), new JournalLedger(input).unrecorded(march).cents]).toEqual([-70, 0])
  // On its day it is a transfer out of the books.
  clock('2026-03-25')
  const arrived = { ...input, today: '2026-03-25' }
  expect((await compare(arrived)).expected).toBe(0)
  expect(new JournalLedger(arrived).unrecorded(march).cents).toBe(-70)
})

it('rounds the cost of a part sale like the page', async () => {
  const input = books({ positions: [holding([trade('o', 'opening', '2025-12-31', 0, 0), trade('b', 'buy', '2026-01-05', 3, 100), trade('s', 'sell', '2026-02-05', 1, 40)], ['2025-12-31'])] })
  expect(journal(input).at(-1)!.lines.map(text)[0]).toBe('holding:fund -33 2026-02-05')
  expect((await compare(input)).examples).toEqual([])
})

describe('a journal with a fault is noticed', () => {
  /** Every kind of entry at least once. */
  const full = () => {
    const input = seeded(4)
    return { ...input, accounts: [...input.accounts, account('card', 'liability')],
      rows: [...input.rows, row('left', '2026-01-10', 'transfer', 70), row('loan', '2026-01-11', 'transfer', 80, { principal: 1 }), row('late', '2026-01-31', 'expense', -90), row('repay', '2026-02-10', 'transfer', 60), row('nobody', '2026-02-11', 'expense', -40)],
      legs: [...input.legs, leg('left', 'auto', '2026-01-10', -70), leg('left', 'in-transit', '2026-01-10', 70), leg('loan', 'auto', '2026-01-11', -80), leg('late', 'card', '2026-02-03', -90), leg('repay', 'auto', '2026-02-10', -60), leg('repay', 'card', '2026-02-10', 60)] }
  }
  const moving = (entries: Entry[]) => entries.flatMap((entry, index) => entry.lines.some(line => line.cents !== 0n || line.shares) ? [index] : [])

  it('starts without one', async () => {
    const entries = journal(full())
    expect((await compare(full(), entries)).examples).toEqual([])
    expect([...new Set(entries.map(({ kind }) => kind))].sort()).toEqual(['difference', 'expense', 'fee', 'income', 'left', 'loan_principal', 'opening', 'refund', 'trade', 'trade_cash', 'transfer'])
  })
  it('when any one entry is missing', async () => {
    const input = full()
    const entries = journal(input)
    for (const index of moving(entries)) expect([entries[index].id, count(await compare(input, entries.filter((_, i) => i !== index))) > 0]).toEqual([entries[index].id, true])
  })
  it('when any one entry is there twice', async () => {
    const input = full()
    const entries = journal(input)
    for (const index of moving(entries)) expect([entries[index].id, count(await compare(input, [...entries, { ...entries[index], id: 'again' }])) > 0]).toEqual([entries[index].id, true])
  })
  it('when any one line is a cent off', async () => {
    const input = full()
    const entries = journal(input)
    for (const index of moving(entries)) for (const at of entries[index].lines.keys()) {
      const broken = entries.map((entry, i) => i === index ? { ...entry, lines: entry.lines.map((line, j) => j === at ? { ...line, cents: line.cents + 1n } : line) } : entry)
      expect([entries[index].id, at, (await compare(input, broken)).differences.entry]).toEqual([entries[index].id, at, 1])
    }
  })
  it.each<[string, (line: Line, entry: Entry) => Line]>([
    ['the wrong account', line => line.book === 'account' && line.id === 'auto' ? { ...line, id: 'card' } : line],
    ['principal as spending', line => line.book === 'equity' && line.id === 'loan_principal' ? { book: 'expense', id: '', cents: line.cents, currency: line.currency, at: line.at } : line],
    ['the wrong category', line => line.book === 'expense' ? { ...line, id: 'food' } : line],
    ['money that never leaves the way', (line, entry) => entry.kind === 'left' ? { ...line, at: '2026-12-31' + end } : line],
    ['a month late', line => line.book === 'income' || line.book === 'expense' ? { ...line, at: line.at.replace('2026-01', '2026-02') } : line],
    ['the sign turned round', line => ({ ...line, cents: -line.cents })],
  ])('with every entry balanced, but %s', async (_, change) => {
    const input = full()
    const broken = journal(input).map(entry => ({ ...entry, lines: entry.lines.map(line => change(line, entry)) }))
    for (const entry of broken) expect(lacks(entry)).toEqual([])
    const result = await compare(input, broken)
    expect(result.differences.entry).toBeUndefined()
    expect(count(result)).toBeGreaterThan(0)
  })
})

it('compares 20,000 rows within two seconds', async () => {
  const rows = Array.from({ length: 20_000 }, (_, index) => row('r' + index, `2026-0${index % 3 + 1}-${String(index % 28 + 1).padStart(2, '0')}`, 'expense', -1 - index))
  const input = books({ rows, legs: rows.map(({ id, date, cents }) => leg(id, 'bank', date, Number(cents))) })
  const start = performance.now()
  expect((await compare(input)).examples).toEqual([])
  expect(performance.now() - start).toBeLessThan(2000)
  expect(sumsOf(input).rows).toHaveLength(20_000)
})
