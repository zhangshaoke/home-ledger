import { NotFoundException } from '@nestjs/common'
import type { AccountsOverview, Amount, FigureSource, Kpi, Overview, Period, PersonId } from '@ledger/shared'
import type { BalanceSnapshot, Prisma, PrismaClient } from '../../generated/client'
import { accountLabel, peopleField, shownPeople } from '../../ingest/people'
import type { InvestmentSource, UpcomingSource } from '../../ports'
import { readHoldings, type Holdings } from '../investments/source'
import { JournalLedger } from '../journal/figures'
import { hideLoans, readLoans } from '../loans/books'
import { figureSource } from '../journal/source'
import { cents, transactionViews } from '../categories/transaction-view'
import { nodes } from '../categories/taxonomy'
import {
  amount, before, changeRate, combined, difference, divide, isTransit, LedgerMetrics, monthEnd, monthOffset, monthRange, readRows, safe, shanghaiToday, within, type Account, type Leg,
} from './ledger'

export * from './ledger'

const isAlipayFunds = (id: string) => /^alipay-invest(?::\d+)?$/.test(id)

function rangeFor(period: Period, month: string) {
  const width = { month: 1, quarter: 3, year: 12 }[period]
  const start = monthOffset(month, -((Number(month.slice(5)) - 1) % width))
  return { width, from: start + '-01', to: monthEnd(monthOffset(start, width - 1)) }
}

export interface MetricsPorts {
  investments?: InvestmentSource
  upcoming?: UpcomingSource
  /** Gets the figures that are being read already. */
  inboxCount?: (ledger: Promise<LedgerMetrics>) => Promise<number>
  unmatchedMonths?: () => Promise<string[]>
  source?: () => Promise<FigureSource>
}

/** The change between two days. On the day a loan appears in the books nobody lost its debt, so there is no change to show across it. */
const changeBetween = (ledger: LedgerMetrics, from: string, to: string, closing: Amount, opening: Amount, person?: PersonId) =>
  ledger instanceof JournalLedger && ledger.loanStarts(from, to, person) ? amount(null, 'loan_not_counted') : difference(closing, opening)

export class MetricsService {
  constructor(private readonly db: Prisma.TransactionClient | PrismaClient, private readonly ports: MetricsPorts = {}) {}

  /** The figures, from the journal unless the owner went back to the old sums. */
  async read() {
    return await (this.ports.source ?? figureSource)() === 'sums' ? this.sums() : this.journal()
  }

  private async journal() {
    const load = async (tx: Prisma.TransactionClient) => {
      const [rows, legs, accounts, snapshots] = await readRows(tx)
      return { rows, legs, accounts, snapshots, loans: await readLoans(tx), today: shanghaiToday(), ...this.ports.investments ? await readHoldings(tx) : { positions: [], links: new Map() as Holdings['links'], funds: [] } }
    }
    const [books, unmatchedMonths] = await Promise.all([
      '$transaction' in this.db ? this.db.$transaction(load, { timeout: 30_000 }) : load(this.db), this.ports.unmatchedMonths?.() ?? [],
    ])
    return new JournalLedger(books, { unmatchedMonths, investments: Boolean(this.ports.investments) })
  }

  private async sums() {
    const { investments } = this.ports
    const load = async (tx: Prisma.TransactionClient) => {
      const [rows, legs, accounts, snapshots] = await readRows(tx)
      return hideLoans({ rows, legs, accounts, snapshots, loans: await readLoans(tx) })
    }
    const [{ rows, legs, accounts, snapshots }, linked, clearing, unmatchedMonths] = await Promise.all([
      '$transaction' in this.db ? this.db.$transaction(load) : load(this.db),
      investments?.linkedTransactionIds() ?? [],
      investments?.clearing() ?? [],
      this.ports.unmatchedMonths?.() ?? [],
    ])
    return new LedgerMetrics(rows, legs, accounts, snapshots, new Set(linked), clearing, investments, unmatchedMonths)
  }

  async snapshotCheck(account: Account, snapshot: BalanceSnapshot) {
    const [postings, snapshots] = await Promise.all([
      this.db.$queryRaw<Leg[]>`
        SELECT p.accountId, p.transactionId, p.effectiveAt AS date, p.amountCents AS cents, p.currency
        FROM postings p JOIN transactions t ON t.id = p.transactionId
        WHERE p.accountId = ${account.id}
          AND t.state = 'posted' AND t.mergedIntoId IS NULL
      `,
      this.db.balanceSnapshot.findMany({ where: { accountId: account.id }, orderBy: { effectiveAt: 'asc' } }),
    ])
    return new LedgerMetrics([], postings, [account], snapshots, new Set(), []).snapshotCheck(account, snapshot)
  }

  async overview(period: Period, month: string): Promise<Overview> {
    const reading = this.read()
    const [ledger, lastImport, settings, inboxCount] = await Promise.all([
      reading,
      this.db.importBatch.findFirst({ where: { status: 'completed' }, orderBy: { completedAt: 'desc' }, select: { completedAt: true } }),
      this.db.dashboardSettings.findUnique({ where: { id: 1 } }),
      this.ports.inboxCount?.(reading) ?? 0,
    ])
    const range = rangeFor(period, month)
    const prior = rangeFor(period, monthOffset(range.from.slice(0, 7), -range.width))
    const ytd = { from: month.slice(0, 4) + '-01-01', to: range.to }
    const totals = ledger.totals(range)
    const previous = ledger.totals(prior)
    const months = ledger.months(month, 11)
    const history = months.map(month => ({ month, ...ledger.totals(monthRange(month)) }))
    const target = settings?.savingsTarget ?? 0.5
    const savingsEnd = range.to.slice(0, 7)
    const savingsSeries = Array.from({ length: 12 }, (_, index) => {
      const month = monthOffset(savingsEnd, index - 11)
      const item = history.find(item => item.month === month) ?? ledger.totals(monthRange(month))
      return { month, rate: divide(item.surplus.cents, item.income.cents) }
    })
    const rates = savingsSeries.flatMap(item => item.rate === null ? [] : [item.rate])
    const shown = ledger.rows.filter(row => !row.hidden && within(row.date, range))
    const [opening, closing, lastYear, returns, priorReturns, adjustments, unrecorded, groups, investmentSeries, series, upcoming, recent] = await Promise.all([
      ledger.netWorth(before(range.from)), ledger.netWorth(range.to), ledger.netWorth(before(ytd.from)),
      ledger.investmentReturn(range), ledger.investmentReturn(prior), ledger.adjustments(range), ledger.unrecorded(range),
      ledger.groups(range.to),
      Promise.all(months.slice(-12).map(async month => ({ month, value: await ledger.investmentReturn(monthRange(month)) }))),
      Promise.all(ledger.months(month).map(async month => ({ month, value: (await ledger.netWorth(monthEnd(month))).total }))),
      this.ports.upcoming?.next(shanghaiToday(), 14) ?? [],
      transactionViews(this.db, shown.slice(0, 10).map(row => row.id)),
    ])
    const books = ledger instanceof JournalLedger ? ledger : undefined
    const change = changeBetween(ledger, before(range.from), range.to, closing.total, opening.total)
    const named = books?.parts(range) ?? []
    const explained = [opening.total, totals.income, amount(-totals.expense.cents!, ...totals.expense.reasons), returns, adjustments, unrecorded, ...named.map(({ value }) => value)]
    const unexplained = explained.some(value => value.cents === null) ? amount(null, ...change.reasons, ...explained.flatMap(value => value.reasons))
      : difference(closing.total, combined(explained))
    const currentSpending = ledger.categoryTotals(range, 'expense')
    const previousSpending = ledger.categoryTotals(prior, 'expense')
    const top = [...currentSpending.groups].sort((a, b) => b[1].cents - a[1].cents).filter(([id, item]) => id && item.cents > 0).slice(0, 3)
    const allocation = top.map(([key, item]) => ({
      key, name: nodes.get(key)!.name, cents: item.cents,
      rate: divide(item.cents, totals.income.cents), changeRate: changeRate(item.cents, previousSpending.groups.get(key)?.cents ?? 0),
    }))
    const other = totals.expense.cents! - top.reduce((sum, [, item]) => sum + item.cents, 0)
    const previousOther = previous.expense.cents! - top.reduce((sum, [id]) => sum + (previousSpending.groups.get(id)?.cents ?? 0), 0)
    allocation.push(
      { key: 'other', name: '其他', cents: other, rate: divide(other, totals.income.cents), changeRate: changeRate(other, previousOther) },
      { key: 'saved', name: '结余', cents: totals.surplus.cents!, rate: divide(totals.surplus.cents, totals.income.cents), changeRate: changeRate(totals.surplus.cents, previous.surplus.cents) },
    )
    const kpi = (key: 'income' | 'expense' | 'surplus'): Kpi => ({
      value: totals[key], changeRate: changeRate(totals[key].cents, previous[key].cents),
      series: history.slice(-12).map(item => ({ month: item.month, value: item[key] })),
    })
    const { assets, liabilities, cash, investments, total } = closing
    return {
      period, month, from: range.from, to: range.to, lastImportAt: lastImport?.completedAt?.toISOString() ?? null, inboxCount,
      netWorth: {
        assets, liabilities, cash, investments, total, change, changeRate: closing.total.partial || opening.total.partial ? null : changeRate(closing.total.cents, opening.total.cents), yearChange: changeBetween(ledger, before(ytd.from), range.to, closing.total, lastYear.total), series, loan: books?.loanNote(range.to) ?? null,
        bridge: { opening: opening.total, closing: closing.total, income: totals.income, expense: totals.expense, investmentReturn: returns, adjustments, unrecorded, named, unexplained },
      },
      income: { ...kpi('income'), reimbursementCents: totals.reimbursement },
      expense: { ...kpi('expense'), count: totals.count, dailyAverageCents: ledger.average(totals.expense, range), repaid: books?.repaidPart(range) ?? null },
      surplus: { ...kpi('surplus'), yearToDate: ledger.totals(ytd).surplus },
      investmentReturn: { value: returns, changeRate: changeRate(returns.cents, priorReturns.cents), series: investmentSeries, marketValue: closing.investments },
      allocation,
      savings: {
        rate: divide(totals.surplus.cents, totals.income.cents), target,
        aboveTargetCents: totals.income.cents ? Math.round(totals.surplus.cents! - totals.income.cents * target) : null,
        averageRate: rates.length ? rates.reduce((sum, value) => sum + value, 0) / rates.length : null,
        monthsMet: rates.filter(rate => rate >= target).length,
        series: savingsSeries,
      },
      pace: ledger.pace(range, prior),
      upcoming,
      accountGroups: groups.map(({ group, name, total, accounts }) => ({
        group, name, total, detail: accounts.map(accountLabel).join('、'), share: divide(total.cents, closing.total.cents),
        accountCount: accounts.length,
        missingBalances: accounts.filter(account => group !== 'invest' && account.balanceSince === null).map(accountLabel),
      })),
      accountCount: groups.reduce((count, group) => count + group.accounts.length, 0),
      recent,
      transactionCount: shown.length,
    }
  }

  /** With a person only that person's accounts. Money on its way is nobody's, so it is only in the figures of the whole household. */
  async accounts(month: string, chosen?: PersonId): Promise<AccountsOverview> {
    const [ledger, people] = await Promise.all([this.read(), shownPeople(this.db)])
    const person = people.size ? chosen : undefined
    const date = monthEnd(month)
    const previous = monthEnd(monthOffset(month, -1))
    const [all, held, current, prior, history] = await Promise.all([
      ledger.groups(date, person), this.ports.investments?.heldAt(date), ledger.netWorth(date, person), ledger.netWorth(previous, person),
      Promise.all(ledger.months(month, 5).map(async month => ({ month, ...await ledger.netWorth(monthEnd(month), person) }))),
    ])
    const books = ledger instanceof JournalLedger ? ledger : undefined
    const starts = Boolean(books?.loanStarts(previous, date, person))
    const loan = books?.loanNote(date, { person }) ?? null
    const groups = held ? all.map(group => ({ ...group, accounts: group.accounts.map(account =>
      isAlipayFunds(account.id) ? { ...account, fundCount: held.get(account.id) ?? 0 } : account) })) : all
    const names = groups.flatMap(({ accounts }) => accounts.filter(account => account.toVerify).map(accountLabel))
    const kpi = (key: 'assets' | 'liabilities' | 'total') => ({
      value: current[key], changeRate: current[key].partial || prior[key].partial || key !== 'assets' && starts ? null : changeRate(current[key].cents, prior[key].cents),
      series: history.map(item => ({ month: item.month, value: item[key] })),
    })
    return { ...peopleField(people), loan, assets: kpi('assets'), liabilities: kpi('liabilities'), netWorth: { ...kpi('total'), change: changeBetween(ledger, previous, date, current.total, prior.total, person),
      accountsCents: current.total.cents === null ? null : safe(current.total.cents - current.onTheWay - current.unfilled),
      onTheWayCents: current.onTheWay, unfilledCents: current.unfilled },
      toVerify: { count: names.length, names, dueDate: date }, groups }
  }

  async account(id: string, month: string) {
    const ledger = await this.read()
    const account = ledger.accounts.find(account => account.id === id && !isTransit(account))
    if (!account) throw new NotFoundException('Account not found')
    const range = monthRange(month)
    const legs = (ledger.legs.get(id) ?? []).filter(leg => within(leg.date, range))
    const ids = [...new Set(legs.sort((a, b) => b.date.localeCompare(a.date)).map(leg => leg.transactionId))].filter(id => !ledger.hidden.has(id))
    // A move between two pockets of the account is neither in nor out.
    const net = new Map<string, bigint>()
    for (const leg of legs) net.set(leg.transactionId, (net.get(leg.transactionId) ?? 0n) + leg.cents)
    const flow = (direction: bigint) => combined(legs.filter(leg => net.get(leg.transactionId) !== 0n && leg.cents * direction > 0n).map(leg => leg.currency === account.currency
      ? amount(cents(leg.cents * direction)) : amount(null, 'foreign_liability')))
    const [summary, prior, series, entries] = await Promise.all([
      ledger.accountSummary(account, range.to), ledger.accountSummary(account, before(range.from)),
      Promise.all(ledger.months(month, 5).map(async month => ({ month, value: (await ledger.accountSummary(account, monthEnd(month))).balance }))),
      transactionViews(this.db, ids.slice(0, 100)),
    ])
    return { account: summary, month, inflow: flow(1n), outflow: flow(-1n), change: difference(summary.balance, prior.balance), series, entries, entryCount: ids.length }
  }
}
