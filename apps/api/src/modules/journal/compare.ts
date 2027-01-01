import type { Amount, PersonId } from '@ledger/shared'
import { setImmediate as breathe } from 'node:timers/promises'
import type { Prisma, PrismaClient } from '../../generated/client'
import { factsOf, readAround } from '../advice/facts'
import { judge } from '../advice/findings'
import { investmentsOf, clearingOf, linkedOf, readHoldings } from '../investments/source'
import { hideLoans, readLoans } from '../loans/books'
import { figuresOf, holdingView } from '../investments/valuation'
import { groupOf, isTransit, LedgerMetrics, monthRange, readRows, shanghaiToday } from '../metrics/ledger'
import { JournalHoldings, JournalLedger, named } from './figures'
import { journal, lackOf, type Books, type Entry } from './journal'

/** All of one moment, so that an import in between cannot look like a difference. */
export async function readBooks(db: PrismaClient | Prisma.TransactionClient) {
  const load = async (tx: Prisma.TransactionClient) => {
    const [rows, legs, accounts, snapshots] = await readRows(tx)
    const today = shanghaiToday()
    return { rows, legs, accounts, snapshots, today, ...await readHoldings(tx), loans: await readLoans(tx), around: await readAround(tx, today) }
  }
  return '$transaction' in db ? db.$transaction(load, { timeout: 30_000 }) : load(db)
}

type Moment = Books & { around: Awaited<ReturnType<typeof readAround>> }

/** The figures of 1.0, without the journal. */
export const sumsOf = (books: Books) => new LedgerMetrics(books.rows, books.legs, books.accounts, books.snapshots, new Set(linkedOf(books.links)), clearingOf(books), investmentsOf(books))

export const figureKinds = ['entry', 'balance', 'income', 'spending', 'category', 'pace', 'on_the_way', 'net_worth', 'person', 'bridge', 'holding', 'explanation', 'due', 'finding'] as const
export type FigureKind = typeof figureKinds[number]
export interface Comparison {
  figures: number
  /** How many figures of a kind differ. */
  differences: Partial<Record<FigureKind, number>>
  /** Where the journal knows the name of what was "unexplained" before. See compare(). */
  expected: number
  /** The first differences, for the tests. They hold amounts, so they are neither stored nor logged. */
  examples: string[]
}

/**
 * Calculates every figure twice and counts where the two disagree.
 * Expected differences, and the only ones:
 * 1. The "unexplained" of a month gets a name when it is one of `named`: a payment whose two dates lie in two months (timing),
 *    a payment whose own account is unknown, rows that are no transfer on an account kept by hand,
 *    and a transfer of a later day of this month, which left its account but is not on its way yet. To the cent.
 * Loans are left out on both sides, because the old sums know none. An account that became a loan is compared as what it was before.
 */
export async function compare(given: Moment, entries?: Entry[]): Promise<Comparison> {
  const books = hideLoans(given)
  entries ??= journal(books)
  const result: Comparison = { figures: 0, differences: {}, expected: 0, examples: [] }
  const check = (kind: FigureKind, where: string, before: unknown, after: unknown) => {
    if (before !== null && after !== null && typeof before === 'object' && typeof after === 'object') {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) check(kind, `${where}.${key}`, (before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key])
      return
    }
    result.figures++
    if (before === after) return
    result.differences[kind] = (result.differences[kind] ?? 0) + 1
    if (result.examples.length < 20) result.examples.push(`${kind} ${where}: ${String(before)} -> ${String(after)}`)
  }
  for (const entry of entries) check('entry', `${entry.kind} ${entry.id}`, '', lackOf(entry.lines).map(([currency, cents]) => `${cents} ${currency}`).join())

  const old = sumsOf(books)
  // An entry that lacks something is one difference, not one in every figure that it touches.
  const now = new JournalLedger(books, { entries, mark: false })
  const holdings = new JournalHoldings(entries, books)
  const people = [...new Set(books.accounts.flatMap(({ person, personId }) => person === undefined ? [] : personId as PersonId))]
  const months = old.months(books.today.slice(0, 7))
  const spans = [...months.map(month => ({ name: month, ...monthRange(month) })), { name: 'today', from: books.today.slice(0, 7) + '-01', to: books.today }]
  for (const range of spans) {
    const { name, to } = range
    // The page answers in between.
    await breathe()
    const [a, b] = [old.totals(range), now.totals(range)]
    const rate = ({ surplus, income }: typeof a) => income.cents ? surplus.cents! / income.cents : null
    check('income', name, [a.income, a.reimbursement, a.surplus, rate(a)], [b.income, b.reimbursement, b.surplus, rate(b)])
    check('spending', name, [a.expense, a.count, old.average(a.expense, range)], [b.expense, b.count, now.average(b.expense, range)])
    for (const kind of ['income', 'expense'] as const) for (const child of [false, true]) {
      const groups = (ledger: LedgerMetrics) => Object.fromEntries([...ledger.categoryTotals(range, kind, child).groups].map(([id, { cents, count }]) => [id, { cents, count }]))
      check('category', `${name} ${kind}`, groups(old), groups(now))
    }
    check('pace', name, old.pace(range, monthRange(previous(range.from))), now.pace(range, monthRange(previous(range.from))))
    const [worth, other] = [await old.netWorth(to), await now.netWorth(to)]
    check('on_the_way', name, worth.onTheWay, other.onTheWay)
    check('net_worth', name, totals(worth), totals(other))
    const balances = (groups: Awaited<ReturnType<LedgerMetrics['groups']>>) => Object.fromEntries(groups.map(({ group, total, accounts }) => [group, { total, ...Object.fromEntries(accounts.map(account => [account.id, account])) }]))
    check('balance', name, balances(await old.groups(to)), balances(await now.groups(to)))
    for (const person of people) check('person', `${name} ${person}`, totals(await old.netWorth(to, person)), totals(await now.netWorth(to, person)))
    await bridge(range)
    check('holding', name, Object.fromEntries(books.positions.filter(({ trades }) => trades.some(trade => trade.type === 'opening' && trade.date <= to)).map(position => [position.id, figuresOf(position, range.from, to)])),
      Object.fromEntries(holdings.each(range.from, to)))
    for (const account of old.accounts) {
      if (isTransit(account) || groupOf(account) === 'invest') continue
      const text = (ledger: LedgerMetrics) => {
        const { anchor, backwards, legs, balance } = ledger.explain(account, to)
        return { anchor: anchor?.id, backwards, balance, rows: legs.length, sum: legs.reduce((sum, leg) => leg.currency === account.currency ? sum + leg.cents : sum, 0n) }
      }
      check('explanation', `${name} ${account.id}`, text(old), text(now))
    }
  }
  for (const account of old.accounts) for (const snapshot of old.snapshots.get(account.id) ?? []) {
    check('explanation', snapshot.id, old.snapshotCheck(account, snapshot), now.snapshotCheck(account, snapshot))
  }
  check('due', 'today', old.repayments(books.today), now.repayments(books.today))
  const findings = async (ledger: LedgerMetrics, figures?: JournalHoldings) => {
    const holdingsAt = async (date: string) => {
      const all = figures?.each(date, date)
      return books.positions.filter(({ trades }) => trades.some(trade => trade.type === 'opening' && trade.date <= date)).map(position => holdingView(position, date, date, all?.get(position.id)))
    }
    const { facts, history } = await factsOf(ledger, books.around, { holdingsAt }, books.today)
    return { ...judge(facts), history }
  }
  check('finding', 'today', await findings(old), await findings(now, holdings))
  return result

  async function bridge(range: { name: string; from: string; to: string }) {
    const parts = async (ledger: LedgerMetrics) => ({ adjustments: await ledger.adjustments(range), unrecorded: ledger.unrecorded(range), returns: await ledger.investmentReturn(range) })
    const [a, b] = [await parts(old), await parts(now)]
    check('bridge', range.name, a, b)
    const { income, expense } = old.totals(range)
    const [opening, closing] = [(await old.netWorth(dayBefore(range.from))).total, (await old.netWorth(range.to)).total]
    const all = [opening, closing, income, expense, a.adjustments, a.unrecorded, a.returns]
    // Without a yuan value for every balance nobody can say what is missing.
    if (all.some(({ cents, reasons }) => cents === null || reasons.some(reason => ['foreign_liability', 'foreign_unbilled', 'missing_price'].includes(reason)))) return
    const sum = (...values: Amount[]) => values.reduce((total, { cents }) => total + cents!, 0)
    const unexplained = sum(closing, expense) - sum(opening, income, a.adjustments, a.unrecorded, a.returns)
    check('bridge', range.name + ' unexplained', unexplained, Number(now.other(range, named)))
    if (unexplained) result.expected++
  }
}

const dayBefore = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)
const previous = (day: string) => dayBefore(day).slice(0, 7)
const totals = ({ assets, liabilities, cash, investments, total, unfilled }: Awaited<ReturnType<LedgerMetrics['netWorth']>>) => ({ assets, liabilities, cash, investments, total, unfilled })
