import { BadRequestException, NotFoundException } from '@nestjs/common'
import type {
  AccountGroupKey, AccountMode, AccountsOverview, AccountSummary, Amount, CategoryKind, Kpi, Overview, PartialReason, Period, PersonId,
} from '@ledger/shared'
import { Prisma, type Account as StoredAccount, type BalanceSnapshot, type PrismaClient } from '../../generated/client'
import type { InvestmentSource, UpcomingSource } from '../../ports'
import { categoryIdSql, categoryJoins, cents, kindSql, principalSql, transactionViews } from '../categories/transaction-view'
import { categories, nodes } from '../categories/taxonomy'
import { accountLabel, peopleField, shownPeople, withPeople } from '../../ingest/people'
import { isHidden } from '../hidden/hidden'
import { shiftDay } from '../investments/dates'
import { unconfirmedReason } from '../../ingest/daily'
import { accountContradicted, contradictedReason, exchangeContradicted } from '../../ingest/providers/booking'
import { fundTransitReason, isFundTransitDescription } from '../../ingest/ledger'
import { dailyPrefix } from '../../ingest/providers/index'

/** person: the name of whose it is, once there are two people. */
export type Account = StoredAccount & { person?: string }

export const groupNames: Record<AccountGroupKey, string> = { bank: '银行账户', platform: '支付平台', credit: '信用账户', invest: '投资账户' }
export const groupOf = (account: Account) => (account.dashboardGroup ?? ({
  liability: 'credit', wallet: 'platform', fund: 'platform', invest: 'invest',
}[account.kind] ?? 'bank')) as AccountGroupKey

export const shanghaiToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
export function validMonth(value: unknown = shanghaiToday().slice(0, 7)): string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value)) throw new BadRequestException('Invalid month')
  return value
}
const isAlipayFunds = (id: string) => /^alipay-invest(?::\d+)?$/.test(id)
export function monthOffset(month: string, count: number) {
  const date = new Date(month + '-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + count)
  return date.toISOString().slice(0, 7)
}
export const monthEnd = (month: string) => new Date(+new Date(monthOffset(month, 1) + '-01T00:00:00Z') - 86_400_000).toISOString().slice(0, 10)
const days = (from: string, to: string) => Math.round((+new Date(to) - +new Date(from)) / 86_400_000) + 1
const before = (date: string) => new Date(+new Date(date) - 86_400_000).toISOString().slice(0, 10)
const min = (a: string, b: string) => a < b ? a : b
const max = (a: string, b: string) => a > b ? a : b
const divide = (a: number | null, b: number | null) => a === null || !b ? null : a / b
const changeRate = (a: number | null, b: number | null) => a === null || b === null ? null : divide(a - b, Math.abs(b))
const safe = (value: number) => {
  if (!Number.isSafeInteger(value)) throw new RangeError('Amount exceeds safe integer cents')
  return value
}
export const amount = (cents: number | null, ...reasons: PartialReason[]): Amount =>
  ({ cents: cents === null ? null : safe(cents), partial: reasons.length > 0, reasons: [...new Set(reasons)] })
function combined(values: Amount[]) {
  const known = values.flatMap(value => value.cents === null ? [] : [BigInt(value.cents)])
  return amount(known.length === 0 && values.length > 0 ? null : cents(known.reduce((a, b) => a + b, 0n)), ...values.flatMap(value => value.reasons))
}
function difference(a: Amount, b: Amount) {
  return amount(a.cents === null || b.cents === null ? null : a.cents - b.cents, ...a.reasons, ...b.reasons)
}
export function snapshotTime(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(value)) throw new BadRequestException('Invalid snapshot date')
  const iso = value.length === 10 ? value + 'T23:59:59.999Z' : value + ':00.000Z'
  const parsed = new Date(iso)
  if (!Number.isFinite(+parsed) || parsed.toISOString() !== iso) throw new BadRequestException('Invalid snapshot date')
  return iso.slice(0, -1).replace('T', ' ')
}
const postingTime = (date: string) => date.length === 10 ? date + ' 23:59:59.999' : date.replace('T', ' ')
export function effectiveTime(date: string) {
  if (date.length === 16) return date.replace('T', ' ') + ':00.000'
  if (date.length === 19) return date.replace('T', ' ') + '.000'
  return postingTime(date)
}

/** A hidden row counts in every sum, but in no number of rows and no list. */
export type Entry = { id: string; counterparty: string; description: string; date: string; kind: string; principal: number; state: string; reason: string | null; categoryId: string | null; parentId: string | null; cents: bigint; currency: string; source: string | null; hidden?: number; daily?: number }
export type Leg = { accountId: string; transactionId: string; date: string; cents: bigint; currency: string }
export type Range = { from: string; to: string }
type SnapshotCheck = { computedCents: number | null; differenceCents: number | null; ambiguous: boolean }
/** money: what the row adds to its category. */
export type Counted = Entry & { money: bigint }
type Totals = { income: Amount; expense: Amount; surplus: Amount; reimbursement: number; count: number }
export const within = (date: string, range: Range) => date.slice(0, 10) >= range.from && date.slice(0, 10) <= range.to
export const monthRange = (month: string) => ({ from: month + '-01', to: monthEnd(month) })
/** A transfer whose other account is unknown counts as on its way for this many days. */
export const transitDays = 5
/** The same as outsideReason of the matching module, which reads this file. */
export const outside = 'outside_account'
export const isTransit = (account: Account) => account.id === 'in-transit' || account.kind === 'clearing'

function money(entry: Entry) {
  return entry.kind === 'refund' ? -abs(entry.cents) : abs(entry.cents)
}
const abs = (n: bigint) => n < 0n ? -n : n
const isSpend = (kind: string) => kind === 'expense' || kind === 'refund' || kind === 'fee'

function rangeFor(period: Period, month: string) {
  const width = { month: 1, quarter: 3, year: 12 }[period]
  const start = monthOffset(month, -((Number(month.slice(5)) - 1) % width))
  return { width, from: start + '-01', to: monthEnd(monthOffset(start, width - 1)) }
}

export interface MetricsPorts {
  investments?: InvestmentSource
  upcoming?: UpcomingSource
  inboxCount?: () => Promise<number>
  unmatchedMonths?: () => Promise<string[]>
}

/** The visible payments, the legs of the posted ones, the accounts and every known balance. */
export const readRows = (db: Prisma.TransactionClient) => Promise.all([
  db.$queryRaw<Entry[]>`
    SELECT t.id, t.counterparty, t.description, t.effectiveAt AS date, ${kindSql} AS kind, ${principalSql} AS principal, t.state, t.reason, t.parentId, t.amountCents AS cents, t.currency,
      ${categoryIdSql} AS categoryId, (SELECT source FROM source_records WHERE id = t.sourceRecordId) AS source,
      (SELECT substr(sourceAccount, 1, ${dailyPrefix.length}) = ${dailyPrefix} FROM source_records WHERE id = t.sourceRecordId) AS daily, ${isHidden} AS hidden
    FROM transactions t ${categoryJoins} WHERE t.mergedIntoId IS NULL ORDER BY t.effectiveAt DESC, t.id
  `,
  db.$queryRaw<Leg[]>`
    SELECT p.accountId, p.transactionId, p.effectiveAt AS date, p.amountCents AS cents, p.currency
    FROM postings p JOIN transactions t ON t.id = p.transactionId
    WHERE t.state = 'posted' AND t.mergedIntoId IS NULL
  `,
  db.account.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }] }).then(accounts => withPeople(db, accounts)),
  db.balanceSnapshot.findMany({ orderBy: { effectiveAt: 'asc' } }),
])

export class MetricsService {
  constructor(private readonly db: Prisma.TransactionClient | PrismaClient, private readonly ports: MetricsPorts = {}) {}

  async read() {
    const { investments } = this.ports
    const [[rows, postings, accounts, snapshots], linked, clearing, unmatchedMonths] = await Promise.all([
      '$transaction' in this.db ? this.db.$transaction(readRows) : readRows(this.db),
      investments?.linkedTransactionIds() ?? [],
      investments?.clearing() ?? [],
      this.ports.unmatchedMonths?.() ?? [],
    ])
    return new LedgerMetrics(rows, postings, accounts, snapshots, new Set(linked), clearing, investments, unmatchedMonths)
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
    const [ledger, lastImport, settings, inboxCount] = await Promise.all([
      this.read(),
      this.db.importBatch.findFirst({ where: { status: 'completed' }, orderBy: { completedAt: 'desc' }, select: { completedAt: true } }),
      this.db.dashboardSettings.findUnique({ where: { id: 1 } }),
      this.ports.inboxCount?.() ?? 0,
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
    const change = difference(closing.total, opening.total)
    const explained = [opening.total, totals.income, amount(-totals.expense.cents!, ...totals.expense.reasons), returns, adjustments, unrecorded]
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
        assets, liabilities, cash, investments, total, change, changeRate: closing.total.partial || opening.total.partial ? null : changeRate(closing.total.cents, opening.total.cents), yearChange: difference(closing.total, lastYear.total), series,
        bridge: { opening: opening.total, closing: closing.total, income: totals.income, expense: totals.expense, investmentReturn: returns, adjustments, unrecorded, unexplained },
      },
      income: { ...kpi('income'), reimbursementCents: totals.reimbursement },
      expense: { ...kpi('expense'), count: totals.count, dailyAverageCents: ledger.average(totals.expense, range) },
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
    const groups = held ? all.map(group => ({ ...group, accounts: group.accounts.map(account =>
      isAlipayFunds(account.id) ? { ...account, fundCount: held.get(account.id) ?? 0 } : account) })) : all
    const names = groups.flatMap(({ accounts }) => accounts.filter(account => account.toVerify).map(accountLabel))
    const kpi = (key: 'assets' | 'liabilities' | 'total') => ({
      value: current[key], changeRate: current[key].partial || prior[key].partial ? null : changeRate(current[key].cents, prior[key].cents),
      series: history.map(item => ({ month: item.month, value: item[key] })),
    })
    return { ...peopleField(people), assets: kpi('assets'), liabilities: kpi('liabilities'), netWorth: { ...kpi('total'), change: difference(current.total, prior.total),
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

export class LedgerMetrics {
  readonly legs = new Map<string, Leg[]>()
  readonly snapshots = new Map<string, BalanceSnapshot[]>()
  readonly hidden: Set<string>
  private readonly knownRange: Range
  private byId?: Map<string, Entry>
  /** Money between accounts. What nothing explains leaves again after a few days. */
  private readonly transit: { date: string; cents: bigint }[] = []
  private readonly left: { date: string; cents: bigint }[] = []
  private readonly values = new Map<string, Promise<Amount>>()
  private readonly worth = new Map<string, ReturnType<LedgerMetrics['computeNetWorth']>>()

  constructor(
    readonly rows: Entry[], postings: Leg[], readonly accounts: Account[], snapshots: BalanceSnapshot[],
    private readonly linked: Set<string>, private readonly clearing: { date: string; cents: number }[],
    private readonly investments?: InvestmentSource,
    private readonly unmatchedMonths: string[] = [],
  ) {
    this.hidden = new Set(rows.filter(row => row.hidden).map(row => row.id))
    for (const row of postings) {
      const list = this.legs.get(row.accountId) ?? []
      list.push({ ...row, date: effectiveTime(row.date) })
      this.legs.set(row.accountId, list)
    }
    for (const snapshot of snapshots) {
      const list = this.snapshots.get(snapshot.accountId) ?? []
      list.push(snapshot)
      this.snapshots.set(snapshot.accountId, list)
    }
    this.openDeposits()
    this.trackTransit()
    const dates = [...rows.map(row => row.date), ...postings.map(row => row.date), ...snapshots.map(row => row.effectiveAt), ...clearing.map(row => row.date)]
    this.knownRange = dates.reduce((range, date) => ({ from: min(range.from, date), to: max(range.to, date) }), { from: '9999', to: '' })
  }

  row(id: string) {
    this.byId ??= new Map(this.rows.map(row => [row.id, row]))
    return this.byId.get(id)
  }

  /** What a deposit account pays out without a purchase in the rows was there before the first row. */
  private openDeposits() {
    for (const account of this.accounts) {
      if (!account.id.startsWith('deposit:') || account.mode === 'manual') continue
      const legs = (this.legs.get(account.id) ?? []).filter(leg => leg.currency === 'CNY').sort((a, b) => a.date.localeCompare(b.date))
      const known = this.snapshots.get(account.id) ?? []
      const until = known[0]?.effectiveAt ?? '9999'
      if (!legs.length || legs[0].date > until) continue
      let running = 0n
      let lowest = 0n
      // Of one day only the end counts, rows without a time have no order.
      legs.forEach((leg, index) => {
        if (leg.date > until) return
        running += leg.cents
        if (legs[index + 1]?.date.slice(0, 10) !== leg.date.slice(0, 10) && running < lowest) lowest = running
      })
      if (running < lowest) lowest = running
      const opening = known.length && known[0].balanceCents - running > -lowest ? known[0].balanceCents - running : -lowest
      this.snapshots.set(account.id, [{ id: 'opening:' + account.id, accountId: account.id, effectiveAt: before(legs[0].date.slice(0, 10)) + ' 23:59:59.999',
        balanceCents: opening, cnyCents: null, acknowledged: true }, ...known])
    }
  }

  private trackTransit() {
    const rows = new Map(this.rows.map(row => [row.id, row]))
    const events = new Map<string, { date: string; cents: bigint }>()
    for (const account of this.accounts) {
      const between = isTransit(account) || groupOf(account) === 'invest'
      for (const leg of this.legs.get(account.id) ?? []) {
        if (leg.currency !== 'CNY' || this.linked.has(leg.transactionId)) continue
        const date = leg.date.slice(0, 10)
        const row = rows.get(leg.transactionId)
        // The owner enters what is left of a loan, so the balance of the loan account already shows the other side.
        if (row?.principal && account.mode !== 'manual') this.left.push({ date, cents: leg.cents })
        if (between) {
          this.transit.push({ date, cents: leg.cents })
          const event = events.get(leg.transactionId)
          events.set(leg.transactionId, { date: max(event?.date ?? '', date), cents: (event?.cents ?? 0n) + leg.cents })
        // The balance of a manual account shows a transfer only when the owner enters it.
        } else if (account.mode === 'manual' && row?.kind === 'transfer' && !row.principal) this.left.push({ date, cents: -leg.cents })
      }
    }
    for (const [id, { date, cents }] of events) {
      const row = rows.get(id)
      if (!cents || !row) continue
      if (row.reason === outside) {
        this.left.push({ date, cents: -cents })
        this.transit.push({ date, cents: -cents })
      } else if (row.source !== 'alipay' || row.reason !== fundTransitReason && !isFundTransitDescription(row.description)) {
        const end = shiftDay(date, transitDays)
        this.left.push({ date: end, cents: -cents })
        this.transit.push({ date: end, cents: -cents })
      }
    }
  }

  /** Transfers to and from accounts that are not in the books. A month that has not ended is read as of today. */
  unrecorded(range: Range) {
    const today = shanghaiToday()
    return amount(cents(this.left.reduce((sum, item) => item.date <= today && within(item.date, range) ? sum + item.cents : sum, 0n)))
  }

  /** The accounts that a person knows. */
  shownAccounts() { return this.accounts.filter(account => !isTransit(account)) }

  months(month: string, lookback?: number) {
    const cutoff = min(month, shanghaiToday().slice(0, 7))
    const start = lookback === undefined ? min(this.knownRange.from.slice(0, 7), cutoff) : monthOffset(cutoff, -lookback)
    const result: string[] = []
    for (let cursor = start; cursor <= cutoff; cursor = monthOffset(cursor, 1)) result.push(cursor)
    return result
  }

  eligible(row: Entry) {
    return row.state === 'posted' && !this.linked.has(row.id) && !(row.parentId && row.kind === 'fee' && this.linked.has(row.parentId))
  }

  reasons(range: Range): PartialReason[] {
    const reasons = new Set<PartialReason>()
    if (this.unmatchedMonths.some(month => month >= range.from.slice(0, 7) && month <= range.to.slice(0, 7))) reasons.add('unmatched_candidates')
    for (const row of this.rows) {
      if (!within(row.date, range)) continue
      if (row.state === 'unresolved' || ['unknown_funding_account', accountContradicted, contradictedReason, exchangeContradicted].includes(row.reason ?? '')) reasons.add('unresolved_rows')
      if (row.reason === 'ambiguous_no_id_repeat' || row.reason === 'unknown_transfer_counterpart' || row.reason?.startsWith('unmatched')) reasons.add('unmatched_candidates')
      if (this.eligible(row) && row.currency !== 'CNY') reasons.add(row.daily && row.reason !== unconfirmedReason ? 'foreign_unbilled' : 'foreign_liability')
    }
    return [...reasons]
  }

  totals(range: Range): Totals {
    let income = 0n
    let expense = 0n
    let reimbursement = 0n
    let count = 0
    for (const row of this.counted(range, 'income')) {
      income += row.money
      if (row.categoryId === 'work-2') reimbursement += row.money
    }
    for (const row of this.counted(range, 'expense')) {
      expense += row.money
      if (!row.hidden) count++
    }
    const reasons = this.reasons(range)
    return { income: amount(cents(income), ...reasons), expense: amount(cents(expense), ...reasons),
      surplus: amount(cents(income - expense), ...reasons), reimbursement: cents(reimbursement), count }
  }

  average(value: Amount, range: Range) {
    const elapsed = days(range.from, min(range.to, shanghaiToday()))
    return value.cents === null || elapsed <= 0 ? null : Math.round(value.cents / elapsed)
  }

  /** The rows behind the category totals. A refund is negative. */
  counted(range: Range, kind: CategoryKind): Counted[] {
    return this.rows.filter(row => within(row.date, range) && this.eligible(row) && row.currency === 'CNY'
      && (kind === 'expense' ? isSpend(row.kind) : row.kind === kind)).map(row => ({ ...row, money: money(row) }))
  }

  categoryTotals(range: Range, kind: CategoryKind, byChild = false) {
    const groups = new Map<string, { raw: bigint; cents: number; count: number }>()
    let raw = 0n
    let count = 0
    for (const row of this.counted(range, kind)) {
      const node = nodes.get(row.categoryId ?? '')
      const id = (byChild ? node?.id : node?.root.id) ?? ''
      const group = groups.get(id) ?? { raw: 0n, cents: 0, count: 0 }
      group.raw += row.money
      if (!row.hidden) group.count++
      groups.set(id, group)
      raw += row.money
      if (!row.hidden) count++
    }
    for (const group of groups.values()) group.cents = cents(group.raw)
    return { groups, count, total: amount(cents(raw), ...this.reasons(range)) }
  }

  categorySummary(month: string, kind: CategoryKind) {
    const range = monthRange(month)
    const current = this.categoryTotals(range, kind)
    const prior = this.categoryTotals(monthRange(monthOffset(month, -1)), kind)
    const children = this.categoryTotals(range, kind, true)
    const ranked = categories.filter(node => node.kind === kind).map(node => ({
      id: node.id, name: node.name, cents: current.groups.get(node.id)?.cents ?? 0,
      share: divide(current.groups.get(node.id)?.cents ?? 0, current.total.cents),
      changeRate: changeRate(current.groups.get(node.id)?.cents ?? 0, prior.groups.get(node.id)?.cents ?? 0),
    })).sort((a, b) => b.cents - a.cents)
    const biggest = ranked.find(row => row.cents > 0 && row.share !== null)
    const child = biggest && nodes.get(biggest.id)!.children.map(node => ({ name: node.name, cents: children.groups.get(node.id)?.cents ?? 0 }))
      .sort((a, b) => b.cents - a.cents).find(row => row.cents > 0)
    const increase = (row: typeof ranked[number]) => row.cents - (prior.groups.get(row.id)?.cents ?? 0)
    const growth = [...ranked].filter(row => row.changeRate !== null && increase(row) > 0).sort((a, b) => increase(b) - increase(a))[0]
    const fixed = categories.filter(node => node.fixed && node.kind === kind)
    const fixedCents = safe(fixed.reduce((total, node) => total + (current.groups.get(node.id)?.cents ?? 0), 0))
    return {
      month, kind, total: { value: current.total, changeRate: changeRate(current.total.cents, prior.total.cents),
        series: this.months(month, 5).map(month => ({ month, value: this.categoryTotals(monthRange(month), kind).total })) },
      count: current.count, dailyAverageCents: this.average(current.total, range),
      largest: biggest ? { id: biggest.id, name: biggest.name, cents: biggest.cents, share: biggest.share!, detail: child ? child.name : null } : null,
      fastestGrowing: growth ? { id: growth.id, name: growth.name, cents: growth.cents, changeRate: growth.changeRate!,
        increaseCents: increase(growth) } : null,
      fixed: { cents: fixedCents, share: divide(fixedCents, current.total.cents), names: fixed.map(node => node.name) },
      categories: ranked, uncategorized: { count: current.groups.get('')?.count ?? 0, cents: current.groups.get('')?.cents ?? 0 },
    }
  }

  categoryDetail(id: string, month: string) {
    const node = nodes.get(id)
    if (!node) throw new NotFoundException('Category not found')
    const { kind } = node
    const byChild = node.id !== node.root.id
    const result = (month: string) => this.categoryTotals(monthRange(month), kind, byChild)
    const current = result(month)
    const prior = result(monthOffset(month, -1))
    const currentChildren = byChild ? current : this.categoryTotals(monthRange(month), kind, true)
    const previousChildren = byChild ? prior : this.categoryTotals(monthRange(monthOffset(month, -1)), kind, true)
    const months = this.months(month, 5).filter(month => month >= this.knownRange.from.slice(0, 7))
      .map(month => ({ month, cents: result(month).groups.get(id)?.cents ?? 0 }))
    const average = months.length ? Math.round(months.reduce((sum, point) => sum + point.cents, 0) / months.length) : null
    const value = current.groups.get(id)?.cents ?? 0
    return { id, name: node.name, month, cents: value, share: divide(value, current.total.cents),
      changeCents: safe(value - (prior.groups.get(id)?.cents ?? 0)), sixMonthAverageCents: average,
      yearProjectionCents: average === null ? null : safe(average * 12), months,
      children: node.children.map(child => ({
        id: child.id, name: child.name, cents: currentChildren.groups.get(child.id)?.cents ?? 0,
        previousCents: previousChildren.groups.get(child.id)?.cents ?? 0, count: currentChildren.groups.get(child.id)?.count ?? 0,
      })),
    }
  }

  pace(range: Range, prior: Range): Overview['pace'] {
    const curve = (range: Range) => {
      const totals = new Map<number, bigint>()
      let biggest: Counted | undefined
      for (const row of this.counted(range, 'expense')) {
        const day = days(range.from, row.date.slice(0, 10))
        totals.set(day, (totals.get(day) ?? 0n) + row.money)
        if (!row.hidden && row.money > 0 && (!biggest || row.money > biggest.money)) biggest = row
      }
      let total = 0n
      const points = Array.from({ length: Math.max(0, days(range.from, min(range.to, shanghaiToday()))) }, (_, i) => {
        total += totals.get(i + 1) ?? 0n
        return { day: i + 1, cents: cents(total) }
      })
      return { points, biggest }
    }
    const current = curve(range)
    const row = current.biggest
    return { current: current.points, previous: curve(prior).points,
      highlight: row ? { day: days(range.from, row.date.slice(0, 10)), name: row.counterparty.trim() || row.description.trim() || nodes.get(row.categoryId ?? '')?.name || '未分类', cents: cents(row.money) } : null }
  }

  private preceding(account: Account, cutoff: string, inclusive: boolean) {
    const snapshots = this.snapshots.get(account.id) ?? []
    for (let index = snapshots.length - 1; index >= 0; index--) {
      const item = snapshots[index]
      if (item.effectiveAt < cutoff || inclusive && item.effectiveAt === cutoff) return item
    }
    return undefined
  }

  /** The rows that move the balance of an account. A manual account only follows what the owner enters. */
  protected movements(account: Account): Leg[] {
    return account.mode === 'manual' ? [] : this.legs.get(account.id) ?? []
  }

  private postingDelta(account: Account, from: string, to: string, currency: string) {
    return this.movements(account).reduce((sum, leg) => leg.date > from && leg.date <= to && leg.currency === currency ? sum + leg.cents : sum, 0n)
  }

  snapshotCheck(account: Account, snapshot: BalanceSnapshot): SnapshotCheck {
    const prior = this.preceding(account, snapshot.effectiveAt, false)
    const ambiguous = account.mode !== 'manual' && !snapshot.effectiveAt.endsWith('23:59:59.999') &&
      (this.legs.get(account.id) ?? []).some(leg => leg.date === snapshot.effectiveAt.slice(0, 10) + ' 23:59:59.999')
    if (!prior || ambiguous) return { computedCents: null, differenceCents: null, ambiguous }
    const computed = prior.balanceCents + this.postingDelta(account, prior.effectiveAt, snapshot.effectiveAt, account.currency)
    return { computedCents: cents(computed), differenceCents: cents(snapshot.balanceCents - computed), ambiguous }
  }

  /** The first balance, when imported rows can tell what the account held before it. */
  private derivedFrom(account: Account) {
    if (account.mode === 'manual' || account.currency !== 'CNY' || !this.legs.get(account.id)?.some(leg => leg.currency === 'CNY')) return undefined
    return this.snapshots.get(account.id)?.[0]
  }

  private uncertain(account: Account, snapshot: BalanceSnapshot) {
    return !snapshot.acknowledged && this.snapshotCheck(account, snapshot).ambiguous
  }

  /** What a balance is worked out from: the last known one before the end of the day, or the first one after it, read backwards. */
  private anchor(account: Account, date: string) {
    const cutoff = date + ' 23:59:59.999'
    const snapshot = this.preceding(account, cutoff, true)
    return { cutoff, snapshot, first: snapshot ? undefined : this.derivedFrom(account) }
  }

  /** The balance at the end of a day in the currency of the account, with everything it was worked out from. */
  explain(account: Account, date: string) {
    const { cutoff, snapshot, first } = this.anchor(account, date)
    const [from, to] = first ? [cutoff, first.effectiveAt] : [snapshot?.effectiveAt ?? '', cutoff]
    const legs = this.movements(account).filter(leg => leg.date > from && leg.date <= to)
    return { anchor: snapshot ?? first ?? null, backwards: Boolean(first), legs, balance: this.balance(account, date, false) }
  }

  /** What the page shows for an account at the end of a day, in the currency of the account. */
  balanceAt(account: Account, date: string) {
    return groupOf(account) === 'invest' ? this.investmentValue(date, account.id) : this.balance(account, date, false)
  }

  /** What an account holds in its own currency at a moment, by everything that is known. */
  protected held(account: Account, date: string) {
    const { cutoff, snapshot, first } = this.anchor(account, date)
    return first ? first.balanceCents - this.postingDelta(account, cutoff, first.effectiveAt, account.currency)
      : (snapshot?.balanceCents ?? 0n) + this.postingDelta(account, snapshot?.effectiveAt ?? '', cutoff, account.currency)
  }

  private balance(account: Account, date: string, inCny: boolean) {
    const { cutoff, snapshot, first } = this.anchor(account, date)
    if (first) return amount(cents(this.held(account, date)), ...(this.uncertain(account, first) ? ['unverified_account' as const] : []))
    const since = snapshot?.effectiveAt ?? ''
    const observed = (currency: string) => this.movements(account).some(leg => leg.currency === currency && leg.date > since && leg.date <= cutoff)
    const reasons: PartialReason[] = []
    if (!snapshot || this.uncertain(account, snapshot)) reasons.push('unverified_account')
    if (inCny && account.currency !== 'CNY') {
      const delta = this.postingDelta(account, since, cutoff, 'CNY')
      return !snapshot || snapshot.cnyCents === null || this.postingDelta(account, since, cutoff, account.currency) !== 0n
        ? amount(observed('CNY') ? cents(delta) : null, ...reasons, 'unverified_account', 'foreign_liability')
        : amount(cents(snapshot.cnyCents + delta), ...reasons)
    }
    return amount(snapshot || observed(account.currency) ? cents(this.held(account, date)) : null, ...reasons)
  }

  foreignQuote(account: Account, snapshot: BalanceSnapshot) {
    if (account.currency === 'CNY' || groupOf(account) === 'invest' || isTransit(account)) return null
    if (account.mode !== 'manual' && this.snapshots.get(account.id)?.at(-1)?.id === snapshot.id) {
      const postings = (this.legs.get(account.id) ?? []).filter(leg =>
        leg.date > snapshot.effectiveAt && leg.currency === account.currency && leg.cents !== 0n)
      const delta = postings.reduce((sum, leg) => sum + leg.cents, 0n)
      if (delta !== 0n) {
        const effectiveAt = postings.reduce((latest, leg) => max(latest, leg.date), snapshot.effectiveAt)
        const balanceCents = snapshot.balanceCents + delta
        return { key: `${snapshot.id}@${effectiveAt}@${balanceCents}`, effectiveAt, balanceCents }
      }
    }
    return snapshot.cnyCents === null ? { key: snapshot.id, effectiveAt: snapshot.effectiveAt, balanceCents: snapshot.balanceCents } : null
  }

  private investmentValue(date: string, accountId?: string) {
    const key = JSON.stringify([date, accountId])
    const existing = this.values.get(key)
    if (existing) return existing
    const value = this.investments?.valueAt(date, accountId) ?? Promise.resolve(amount(null, 'investments_missing'))
    this.values.set(key, value)
    return value
  }

  investmentReturn({ from, to }: Range) {
    return this.investments?.returnBetween(from, to) ?? Promise.resolve(amount(null, 'investments_missing'))
  }

  /** What a known balance adds to the one before it and the rows between them. */
  protected gap(account: Account, snapshot: BalanceSnapshot) {
    const prior = this.preceding(account, snapshot.effectiveAt, false)
    return snapshot.balanceCents - (prior?.balanceCents ?? 0n) - this.postingDelta(account, prior?.effectiveAt ?? '', snapshot.effectiveAt, account.currency)
  }

  async adjustments(range: Range) {
    const values: Amount[] = []
    for (const account of this.accounts) {
      if (isTransit(account) || groupOf(account) === 'invest') continue
      for (const snapshot of this.snapshots.get(account.id) ?? []) {
        if (!within(snapshot.effectiveAt, range)) continue
        const prior = this.preceding(account, snapshot.effectiveAt, false)
        if (!prior && this.derivedFrom(account)) continue
        if (account.currency === 'CNY') {
          values.push(amount(cents(this.gap(account, snapshot))))
          continue
        }
        const opening = prior ? prior.cnyCents : 0n
        const delta = this.postingDelta(account, prior?.effectiveAt ?? '', snapshot.effectiveAt, 'CNY')
        values.push(snapshot.cnyCents === null || opening === null
          ? amount(null, 'foreign_liability') : amount(cents(snapshot.cnyCents - opening - delta)))
      }
    }
    values.push(await (this.investments?.adjustmentsBetween(range.from, range.to) ?? Promise.resolve(amount(0))))
    return combined(values)
  }

  /** Money between accounts at the end of a day. */
  protected onTheWay(date: string) {
    const today = shanghaiToday()
    let total = 0n
    for (const item of this.transit) if (item.date <= date && item.date <= today) total += item.cents
    for (const item of this.clearing) if (item.date <= date) total += BigInt(item.cents)
    return total
  }

  /** Of the household, or of the accounts of one person. */
  netWorth(date: string, person?: PersonId) {
    const key = person ? `${date} ${person}` : date
    const existing = this.worth.get(key)
    if (existing) return existing
    const value = this.computeNetWorth(date, person)
    this.worth.set(key, value)
    return value
  }

  private async computeNetWorth(date: string, person?: PersonId) {
    const assets: Amount[] = []
    const liabilities: Amount[] = []
    const balances: { account: Account; cents: number | null; filled: boolean }[] = []
    const transit = person ? 0n : this.onTheWay(date)
    let unfilled = 0n
    for (const account of this.accounts) {
      const group = groupOf(account)
      if (isTransit(account) || group === 'invest' || person && account.personId !== person) continue
      const balance = this.balance(account, date, true)
      const filled = this.isFilled(account, date)
      if (!filled) unfilled += BigInt(balance.cents ?? 0)
      balances.push({ account, cents: balance.cents, filled })
      const destination = group === 'credit' && (balance.cents === null || balance.cents < 0) ? liabilities : assets
      destination.push(balance)
    }
    const investments = person ? combined(await Promise.all(this.accounts.filter(account => account.personId === person && groupOf(account) === 'invest')
      .map(account => this.investmentValue(date, account.id)))) : await this.investmentValue(date)
    const cash = combined(assets)
    const assetTotal = combined([...assets, ...(transit ? [amount(cents(transit))] : []), investments])
    const liabilityTotal = combined(liabilities)
    const known = combined([...assets, ...liabilities, ...(transit ? [amount(cents(transit))] : []), investments])
    const reasons = this.reasons({ from: '0001-01-01', to: date }).filter(reason => reason !== 'foreign_liability' && reason !== 'foreign_unbilled')
    return { assets: assetTotal, liabilities: liabilityTotal, cash, investments, total: amount(known.cents, ...known.reasons, ...reasons),
      onTheWay: cents(transit), unfilled: cents(unfilled), balances }
  }

  /** Whether a real balance tells what the account held on that date. Otherwise there is only a sum of imported rows. */
  private isFilled(account: Account, date: string) {
    return Boolean(this.preceding(account, date + ' 23:59:59.999', true) ?? this.derivedFrom(account))
  }

  async accountSummary(account: Account, date: string): Promise<AccountSummary> {
    const group = groupOf(account)
    const snapshot = this.preceding(account, date + ' 23:59:59.999', true)
    const balances = this.snapshots.get(account.id) ?? []
    const legs = this.legs.get(account.id) ?? []
    const last = legs.reduce((last, leg) => leg.date.slice(0, 10) <= date && !this.hidden.has(leg.transactionId) ? max(last, leg.date) : last, snapshot?.effectiveAt ?? '')
    const balance = await this.balanceAt(account, date)
    const toVerify = group !== 'invest' && (!snapshot && !this.derivedFrom(account) || balances.some(item =>
      item.effectiveAt.slice(0, 10) <= date && !item.acknowledged && this.hasGap(account, item)))
    return {
      id: account.id, name: account.name, personId: account.personId as PersonId, ...(account.person !== undefined && { person: account.person }), group, institution: account.institution, last4: account.last4,
      mode: account.mode as AccountMode, currency: account.currency, balance, updatedAt: last || null,
      repaymentDay: account.repaymentDay, toVerify: toVerify || account.currency !== 'CNY' && this.balance(account, date, true).partial,
      balanceSince: group === 'invest' ? null : balances[0]?.effectiveAt.slice(0, 10) ?? null,
    }
  }

  hasGap(account: Account, snapshot: BalanceSnapshot) {
    const check = this.snapshotCheck(account, snapshot)
    return check.ambiguous || (account.mode !== 'manual' && Boolean(check.differenceCents))
  }

  repayments(date: string) {
    return this.accounts.flatMap(account => {
      if (groupOf(account) !== 'credit' || account.repaymentDay === null) return []
      const foreign = account.currency !== 'CNY'
      const cny = this.balance(account, date, true)
      const original = foreign ? this.balance(account, date, false).cents : null
      if ((cny.cents ?? 0) >= 0 && (original ?? 0) >= 0) return []
      return [{
        id: account.id, name: accountLabel(account), repaymentDay: account.repaymentDay,
        cnyCents: cny.reasons.includes('foreign_liability') || (cny.cents ?? 0) >= 0 ? null : cny.cents,
        originalCurrency: foreign ? account.currency : null,
        originalCents: original !== null && original < 0 ? original : null,
      }]
    })
  }

  async groups(date: string, person?: PersonId) {
    const accounts = this.shownAccounts().filter(account => !person || account.personId === person)
    const summaries = await Promise.all(accounts.map(account => this.accountSummary(account, date)))
    return Promise.all((Object.keys(groupNames) as AccountGroupKey[]).map(async group => ({
      group, name: groupNames[group], accounts: summaries.filter(account => account.group === group),
      total: group === 'invest' ? (summaries.some(account => account.group === group)
        ? combined(summaries.filter(account => account.group === group).map(account => account.balance)) : person ? amount(0) : await this.investmentValue(date))
        : combined(accounts.filter(account => groupOf(account) === group).map(account => {
          const balance = this.balance(account, date, true)
          return this.isFilled(account, date) ? balance : amount(null, ...balance.reasons)
        })),
    })))
  }
}
