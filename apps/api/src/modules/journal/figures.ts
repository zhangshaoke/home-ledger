import type { BridgePart, CategoryKind, LoanNote, PartialReason, PersonId, RepaidPart } from '@ledger/shared'
import type { BalanceSnapshot } from '../../generated/client'
import type { InvestmentSource } from '../../ports'
import { shiftDay } from '../investments/dates'
import { marketCents } from '../investments/numbers'
import { clearingOf, linkedOf, type Holdings } from '../investments/source'
import { priceAmount, priceAt, type HoldingFigures } from '../investments/valuation'
import { cents } from '../categories/transaction-view'
import { amount, groupOf, LedgerMetrics, within, type Account, type Counted, type Entry as Row, type Leg, type Range } from '../metrics/ledger'
import { followLoans, noLoans, type LoanState } from '../loans/books'
import { journal, type Books, type Entry, type Equity, type Line } from './journal'

/** Sums of lines up to a moment. */
class Running {
  private readonly times: string[] = []
  private readonly sums: bigint[] = []

  constructor(lines: { at: string; cents: bigint }[]) {
    let sum = 0n
    for (const { at, cents } of [...lines].sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) {
      this.times.push(at)
      this.sums.push(sum += cents)
    }
  }

  until(moment: string) {
    let low = 0
    let high = this.times.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.times[middle] <= moment) low = middle + 1
      else high = middle
    }
    return this.sums[low - 1] ?? 0n
  }
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}
const endOf = (day: string) => day + ' 23:59:59.999'
const keyOf = (line: Line) => `${line.book} ${line.id} ${line.currency}`

/** What holdings cost and bring, read from the entries. Only the price of a day comes from outside. */
export class JournalHoldings implements InvestmentSource {
  private readonly held

  constructor(entries: Entry[], private readonly books: Holdings) {
    const own = new Map<string, Entry[]>()
    for (const entry of entries) if (entry.kind === 'trade') push(own, entry.lines.find(line => line.book === 'holding')?.id ?? '', entry)
    const types = new Map(books.positions.flatMap(({ trades }) => trades.map(trade => [trade.id, trade.type])))
    this.held = books.positions.map(({ id, accountId, trades, security: { prices } }) => {
      const ids = new Set(trades.map(trade => trade.id))
      // A trade without money and shares has no line that names its holding.
      const list = [...own.get(id) ?? [], ...(own.get('') ?? []).filter(entry => ids.has(entry.origin.id))].sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0)
      return { id, accountId, prices, entries: list.map(entry => {
        const sum = (wanted: (line: Line) => boolean, value = (line: Line) => line.cents) => entry.lines.filter(wanted).reduce((total, line) => total + value(line), 0n)
        return { day: entry.day, type: types.get(entry.origin.id)!, unpriced: Boolean(entry.unpriced), shares: sum(line => line.book === 'holding', line => line.shares ?? 0n),
          cost: sum(line => line.book === 'holding'), gain: -sum(line => line.book === 'gain'),
          paid: -sum(line => line.book === 'transit' || line.book === 'equity' && (line.id === 'opening' || line.id === 'unlinked_trade')),
          unlinked: entry.lines.some(line => line.book === 'equity' && line.id === 'unlinked_trade') }
      }) }
    })
  }

  /** Of holdings alone. Where the money came from does not matter for them. */
  static of(positions: Holdings['positions']) {
    const books = { positions, links: new Map() as Holdings['links'], funds: [] }
    return new JournalHoldings(journal({ rows: [], legs: [], accounts: [], snapshots: [], loans: noLoans, today: '', ...books }), books)
  }

  private opened(date: string, accountId?: string) {
    return this.held.filter(item => (accountId === undefined || item.accountId === accountId) && item.entries.some(({ type, day }) => type === 'opening' && day <= date))
  }

  private value({ prices }: JournalHoldings['held'][number], day: string, shares: bigint) {
    if (shares === 0n) return 0n
    const price = priceAt(prices, day)
    return price ? marketCents(shares, price.price) : null
  }

  private valueOn(item: JournalHoldings['held'][number], date: string) {
    return this.value(item, date, item.entries.reduce((total, { day, shares }) => day <= date ? total + shares : total, 0n))
  }

  /** What the holding was worth when a period began, or when it was opened in it. */
  private before(item: JournalHoldings['held'][number], from: string, to: string) {
    const opening = item.entries.find(({ type, day }) => type === 'opening' && day >= from && day <= to)
    return opening ? this.value(item, opening.day, opening.shares) : this.valueOn(item, shiftDay(from, -1))
  }

  /** What the holding earned in a period: what it is worth more, without what was put in. */
  private earned(item: JournalHoldings['held'][number], from: string, to: string) {
    const entries = item.entries.filter(({ day }) => day >= from && day <= to)
    const values = [this.valueOn(item, to), this.before(item, from, to),
      ...entries.filter(({ type }) => type === 'adjustment').map(({ day, shares }) => this.value(item, day, shares))]
    if (values.includes(null)) return null
    const [closing, ...before] = values as bigint[]
    return closing - before.reduce((a, b) => a + b, 0n) - entries.reduce((sum, { type, paid }) => type === 'opening' ? sum : sum + paid, 0n)
  }

  /** The figures of each holding at the end of a period. */
  each(from: string, to: string) {
    return new Map(this.opened(to).map((item): [string, HoldingFigures] => {
      const entries = item.entries.filter(({ day }) => day <= to)
      const shares = entries.reduce((sum, entry) => sum + entry.shares, 0n)
      const value = this.valueOn(item, to)
      const cost = entries.at(-1)?.unpriced ? null : entries.reduce((sum, entry) => sum + entry.cost, 0n)
      const known = cost !== null && value !== null && entries.every(({ type, day, shares }) => type !== 'adjustment' || this.value(item, day, shares) !== null)
      const realized = known ? entries.reduce((sum, { gain }) => sum + gain, 0n) : null
      return [item.id, { shares, value, opening: this.before(item, from, to), earned: this.earned(item, from, to), cost, holding: known ? value - cost : null, realized,
        total: known ? value - cost + realized! : null, paid: entries.reduce((sum, { paid }) => sum + paid, 0n) }]
    }))
  }

  async valueAt(date: string, accountId?: string) { return priceAmount(this.opened(date, accountId).map(item => this.valueOn(item, date))) }

  async heldAt(date: string) {
    const counts = new Map<string, number>()
    for (const { accountId, entries } of this.opened(date)) {
      if (entries.reduce((sum, { day, shares }) => day <= date ? sum + shares : sum, 0n) !== 0n) counts.set(accountId, (counts.get(accountId) ?? 0) + 1)
    }
    return counts
  }

  async returnBetween(from: string, to: string) { return priceAmount(this.opened(to).map(item => this.earned(item, from, to))) }

  async adjustmentsBetween(from: string, to: string) {
    const pieces: (bigint | null)[] = this.books.funds.filter(({ date }) => date >= from && date <= to).map(({ cents }) => BigInt(cents))
    let unlinked = false
    for (const item of this.opened(to)) for (const entry of item.entries) {
      if (entry.day < from || entry.day > to) continue
      if (entry.type === 'opening' || entry.type === 'adjustment') pieces.push(this.value(item, entry.day, entry.shares))
      else if (entry.unlinked) {
        pieces.push(entry.paid)
        unlinked = true
      }
    }
    const result = priceAmount(pieces)
    return unlinked ? { ...result, partial: true, reasons: [...result.reasons, 'unlinked_trade' as const] } : result
  }

  async linkedTransactionIds() { return linkedOf(this.books.links) }
  async clearing() { return clearingOf(this.books) }
}

/** not_yet: the side of a transfer that is on its way on a day that has not come. */
type Name = Equity | 'not_yet'
/** Where a bridge of net worth stands that is neither income, spending, return, balance nor a transfer out of the books. */
export const named = ['timing', 'unknown_account', 'by_hand', 'not_yet'] as const satisfies BridgePart[]

/** Transfers to and from accounts that are not in the books, or that do not show them. */
/** What moved a debt. The old sums know no loan, so these are no part of the comparison. */
const ofLoans = ['loan_repaid', 'loan_start', 'loan_open'] as const satisfies BridgePart[]
const outOfBooks: Equity[] = ['left', 'loan_principal', 'by_hand_transfer']

/** An account that holds the value of a home. Without one the page says that it is not in the sum. */
const holdsHome = (account: Account) => !['loan', 'credit'].includes(groupOf(account)) && /房产|房子|房屋|住房|住宅|公寓|别墅|商铺/.test(account.name) && !/贷|租|公积金|押金/.test(account.name)

interface OpenEntry { origin: Entry['origin']; day: string; lacks: { currency: string; cents: bigint }[]; lines: Line[] }

/** The figures of the page, read from the journal. What is unknown, hidden or partial is said as before, above the journal. */
export class JournalLedger extends LedgerMetrics {
  readonly entries: Entry[]
  private readonly sums = new Map<string, Running>()
  private readonly lines = new Map<string, Line[]>()
  private readonly moves = new Map<string, Leg[]>()
  private readonly gaps = new Map<string, bigint>()
  private readonly categories: Record<'income' | 'expense', Counted[]> = { income: [], expense: [] }

  /** 未平: where an entry lacks something. Only a fault of the program puts something here. */
  readonly open: OpenEntry[] = []
  readonly loans: LoanState[]
  /** The loan of each payment. */
  readonly ofLoans: Map<string, string>
  /** Payments that could belong to a loan. */
  readonly unclear: Row[]

  constructor(books: Books, { unmatchedMonths = [], investments = true, loans = followLoans(books), entries = journal(books, loans), mark = true }:
    { unmatchedMonths?: string[]; investments?: boolean; loans?: ReturnType<typeof followLoans>; entries?: Entry[]; mark?: boolean } = {}) {
    super(books.rows, books.legs, books.accounts, books.snapshots, new Set(linkedOf(books.links)), clearingOf(books),
      investments ? new JournalHoldings(entries, books) : undefined, unmatchedMonths)
    this.entries = entries
    this.loans = loans.states
    this.ofLoans = loans.belongs
    this.unclear = loans.unclear
    const rows = new Map<string, Row>(books.rows.map(row => [row.id, row]))
    const transit: Line[] = []
    for (const entry of entries) {
      for (const line of entry.lines) {
        if (line.book === 'income' || line.book === 'expense') {
          const row = rows.get(entry.origin.id)!
          if (line.currency === 'CNY') this.categories[line.book].push({ ...row, categoryId: line.id || null, date: line.at, money: line.book === 'income' ? -line.cents : line.cents })
        } else if (line.book === 'transit') {
          // A payment of a later day has not happened yet. A trade and its money belong together.
          if (line.currency !== 'CNY') continue
          if (['trade', 'trade_cash', 'funds'].includes(entry.kind) || entry.day <= books.today) transit.push(line)
          else push(this.lines, 'equity not_yet CNY', line)
        // Nor has a transfer out of the books.
        } else push(this.lines, line.book === 'equity' && outOfBooks.includes(line.id) && entry.day > books.today ? `equity not_yet ${line.currency}` : keyOf(line), line)
        if (line.book === 'account' && (entry.origin.type === 'transaction' || entry.kind === 'loan_payment')) push(this.moves, line.id, { accountId: line.id, transactionId: entry.origin.id, date: line.at, cents: line.cents, currency: line.currency })
        if (line.book === 'account' && entry.kind === 'difference') this.gaps.set(entry.origin.id, line.cents)
      }
    }
    this.sums.set('transit', new Running(transit))
    if (!mark) return
    const lacking = new Map<string, OpenEntry>()
    for (const { origin, lines, day } of entries) for (const line of lines) if (line.book === 'equity' && line.id === 'open') {
      const item = lacking.get(origin.id) ?? { origin, day, lacks: [], lines: [] }
      item.lacks.push({ currency: line.currency, cents: line.cents })
      lacking.set(origin.id, item)
    }
    // All days of the payment, since nobody knows which side is wrong.
    if (lacking.size) for (const { origin, lines } of entries) lacking.get(origin.id)?.lines.push(...lines)
    this.open = [...lacking.values()]
    for (const { lines } of this.open) for (const line of lines) if (line.book === 'account') this.doubts.push({ accountId: line.id, date: line.at })
  }

  private until(key: string, moment: string) {
    let sums = this.sums.get(key)
    if (!sums) this.sums.set(key, sums = new Running(this.lines.get(key) ?? []))
    return sums.until(moment)
  }

  /** What the named places of the other side took in a period, as a part of the change of net worth. */
  other(range: Range, ids: readonly Name[]) {
    return -ids.reduce((total, id) => total + (this.lines.get(`equity ${id} CNY`) ?? [])
      .reduce((sum, line) => within(line.at, range) ? sum + line.cents : sum, 0n), 0n)
  }

  override reasons(range: Range): PartialReason[] {
    return [...super.reasons(range), ...this.open.some(({ lines }) => lines.some(line => within(line.at, range))) ? ['open_entry' as const] : []]
  }

  /** The parts of a bridge that the old sums call unexplained. */
  parts(range: Range) {
    return [...named, ...ofLoans, 'open' as const].map(key => ({ key, value: amount(cents(this.other(range, [key]))) })).filter(({ value }) => value.cents !== 0)
  }

  /** Whether the books begin to know a debt after the one day, up to the other. What is compared across such a day is no change. */
  loanStarts(after: string, until: string, person?: PersonId) {
    return this.loans.some(({ loan, course }) => course && course.start.day > after && course.start.day <= until && this.isOf(loan.id, person))
  }

  private isOf(id: string, person?: PersonId) { return !person || this.accounts.some(account => account.id === id && account.personId === person) }

  /** All loans at the end of a day, or one of them. */
  loanNote(date: string, { id, person }: { id?: string; person?: PersonId } = {}): LoanNote | null {
    const known = this.loans.flatMap(({ loan, course }) => course && course.start.day <= date && (!id || loan.id === id) && this.isOf(loan.id, person) ? [{ loan, course }] : [])
    if (!known.length) return null
    const notes = known.map(({ loan, course: { start, paid, stretches } }) => {
      const past = stretches.filter(({ to }) => to.day <= date)
      const day = past.at(-1)?.to.day ?? start.day
      return { left: -this.until(`account ${loan.id} CNY`, endOf(date)), day, estimated: paid.some(({ payment }) => payment.day > day && payment.day <= date),
        waiting: past.some(({ clear }) => !clear) && past.reduce((sum, { open }) => sum + open, 0n) !== 0n }
    })
    return { cents: cents(notes.reduce((sum, { left }) => sum + left, 0n)), date: notes.map(({ day }) => day).sort()[0], estimated: notes.some(({ estimated }) => estimated),
      waiting: notes.some(({ waiting }) => waiting), home: this.accounts.some(holdsHome) }
  }

  /** How much of the spending of a period went into the debt. null: nothing was paid. */
  repaidPart(range: Range): RepaidPart | null {
    let sum = 0n
    let estimated = false
    let unknown = false
    let any = false
    for (const { loan, course } of this.loans) {
      const own = course?.paid.filter(({ payment }) => payment.spending && within(payment.day, range)) ?? []
      const spent = own.reduce((total, { payment }) => total + payment.cents, 0n)
      if (!course || spent <= 0n) continue
      any = true
      const fell = -(this.lines.get('equity loan_repaid CNY') ?? []).reduce((total, line) => 'of' in line && line.of === loan.id && within(line.at, range) ? total + line.cents : total, 0n)
      for (const { payment } of own) {
        const stretch = course.stretches.find(({ from, to }) => payment.day > from.day && payment.day <= to.day)
        const whole = stretch && within(stretch.to.day, range) && course.paid.every(({ payment: { day } }) => day <= stretch.from.day || day > stretch.to.day || within(day, range))
        if (stretch && !stretch.clear || !whole && !loan.rates.length) unknown = true
        else if (!whole) estimated = true
      }
      // What was paid from elsewhere is no spending.
      sum += fell < 0n ? 0n : fell < spent ? fell : spent
    }
    return any ? { cents: unknown ? null : cents(sum), estimated } : null
  }

  override async accountSummary(account: Account, date: string) {
    const summary = await super.accountSummary(account, date)
    const loan = groupOf(account) === 'loan' && this.loanNote(date, { id: account.id })
    return loan ? { ...summary, loan } : summary
  }

  override counted(range: Range, kind: CategoryKind) {
    // A transfer has no category in the journal. Its rows are only listed.
    return kind === 'transfer' ? super.counted(range, kind) : this.categories[kind].filter(row => within(row.date, range))
  }

  protected override movements(account: Account) { return this.moves.get(account.id) ?? [] }
  protected override held(account: Account, date: string) { return this.until(`account ${account.id} ${account.currency}`, endOf(date)) }
  protected override gap(_account: Account, snapshot: BalanceSnapshot) { return this.gaps.get(snapshot.id) ?? 0n }
  protected override onTheWay(date: string) { return this.until('transit', endOf(date)) }
  override unrecorded(range: Range) { return amount(cents(this.other(range, outOfBooks))) }
}
