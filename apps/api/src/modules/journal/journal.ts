import type { BalanceSnapshot } from '../../generated/client'
import { fundTransitReason, isFundTransitDescription } from '../../ingest/ledger'
import { shiftDay } from '../investments/dates'
import type { Holdings } from '../investments/source'
import { followLoans, type Loans, type LoanState } from '../loans/books'
import { marked, netBought, signedShares } from '../investments/valuation'
import { depositPrefix } from '../matching/counterparts'
import { effectiveTime, groupOf, isTransit, outside, transitDays, type Account, type Entry as Row, type Leg } from '../metrics/ledger'

/** Everything the journal is worked out from. Nothing else may change a figure, and nothing here is changed by it. */
export interface Books extends Holdings {
  rows: Row[]
  legs: Leg[]
  accounts: Account[]
  snapshots: BalanceSnapshot[]
  loans: Loans
  today: string
}

/** The other side of what neither an account nor a category explains. Each of them has a name, so that nothing is hidden. */
export type Equity =
  /** What was there before the books begin. */
  | 'opening'
  /** What a known balance says beside the rows. */
  | 'difference'
  /** Went to or came from an account that is not in the books. */
  | 'left'
  /** A payment whose own account is unknown. */
  | 'unknown_account'
  /** Rows of an account that only follows the balances the owner enters. */
  | 'by_hand' | 'by_hand_transfer'
  /** One payment with two dates, from the first to the second. */
  | 'timing'
  | 'loan_principal'
  /** What a loan fell. A payment that is no spending stands against it, so spending and this line say the whole change. */
  | 'loan_repaid' | 'loan_start' | 'loan_open'
  /** Shares the owner corrected, and trades whose money is in no row. */
  | 'shares' | 'unlinked_trade'
  /** Fund money that no trade explains. */
  | 'funds'
  /** 未平: what an entry lacks. Only a fault of the program puts something here. */
  | 'open'

export type Place =
  | { book: 'account'; id: string } | { book: 'transit'; id: '' }
  | { book: 'holding' | 'gain'; id: string }
  /** id: the category, or nothing */
  | { book: 'income' | 'expense'; id: string }
  | { book: 'equity'; id: Equity; of?: string }

/** Plus is into the place, minus is out of it. at sorts like the times of the statements. */
export type Line = Place & { cents: bigint; currency: string; at: string; shares?: bigint }

export interface Entry {
  id: string
  kind: 'income' | 'expense' | 'refund' | 'fee' | 'transfer' | 'loan_principal' | 'left' | 'trade_cash' | 'trade' | 'funds' | 'opening' | 'difference'
    | 'loan_start' | 'loan_payment' | 'loan_correction'
  /** What it was worked out from, exactly one. */
  origin: { type: 'transaction' | 'trade' | 'balance' | 'loan'; id: string }
  day: string
  lines: Line[]
  /** The cost of the holding is unknown from here on, because shares were added on a day without a price. */
  unpriced?: boolean
}
type Draft = Omit<Entry, 'id' | 'day'>

/** Before every time in the books. */
export const begin = '0000-00-00'
const abs = (value: bigint) => value < 0n ? -value : value
const dayOf = (at: string) => at.slice(0, 10)
const endOf = (day: string) => day + ' 23:59:59.999'

/** What is missing for zero, by currency. The line that shows a lack does not count. */
export function lackOf(lines: Line[]) {
  const sums = new Map<string, bigint>()
  for (const line of lines) if (line.book !== 'equity' || line.id !== 'open') sums.set(line.currency, (sums.get(line.currency) ?? 0n) + line.cents)
  return [...sums].filter(([, cents]) => cents !== 0n)
}

class Writer {
  readonly entries: Entry[] = []
  private readonly used = new Map<string, number>()

  /** One entry for each day. A payment with two dates waits between them, and what it lacks stands on its last day. */
  post(draft: Draft) {
    const lines = draft.lines.filter(line => line.cents !== 0n || line.shares)
    if (!lines.length && draft.kind !== 'trade') return
    const days = [...new Set(lines.map(line => dayOf(line.at)))].sort()
    const last = days.at(-1) ?? dayOf(draft.lines[0].at)
    for (const [currency, cents] of lackOf(lines)) lines.push({ book: 'equity', id: 'open', cents: -cents, currency, at: endOf(last) })
    for (const day of days.length ? days : [last]) {
      const own = lines.filter(line => dayOf(line.at) === day)
      const sums = new Map<string, bigint>()
      for (const line of own) sums.set(line.currency, (sums.get(line.currency) ?? 0n) + line.cents)
      for (const [currency, cents] of sums) if (cents !== 0n) own.push({ book: 'equity', id: 'timing', cents: -cents, currency, at: endOf(day) })
      const key = `${draft.origin.type}:${draft.origin.id}`
      const number = (this.used.get(key) ?? 0) + 1
      this.used.set(key, number)
      this.entries.push({ ...draft, id: `${key}:${number}`, day, lines: own })
    }
  }
}

/**
 * The books as balanced entries. Always the same for the same books, whatever the order of the imports was.
 * Nothing is stored, and nobody edits an entry: a correction changes what the entries are worked out from.
 */
export function journal(books: Books): Entry[] {
  const writer = new Writer()
  const loans = followLoans(books)
  const moved = payments(books, loans.counted, writer)
  balances(books, moved, writer)
  for (const state of loans.states) debt(state, writer)
  for (const position of books.positions) trades(position, books.links, writer)
  return writer.entries
}

/** All payments. Returns the lines that move the balances of the accounts. */
function payments({ rows, legs, accounts, links, funds, today }: Books, ofLoans: Map<string, string>, writer: Writer) {
  const accountOf = new Map(accounts.map(account => [account.id, account]))
  const moved = new Map<string, Line[]>()
  const legsOf = new Map<string, Leg[]>()
  for (const leg of legs) {
    const list = legsOf.get(leg.transactionId)
    if (list) list.push(leg)
    else legsOf.set(leg.transactionId, [leg])
  }
  const linked = new Set([...links.values()].flatMap(link => link.eventIds))
  for (const row of rows) {
    if (row.state !== 'posted') continue
    const origin = { type: 'transaction' as const, id: row.id }
    const lines: Line[] = []
    let waiting = 0n
    let until = ''
    for (const { accountId, cents, currency, date } of legsOf.get(row.id) ?? []) {
      const account = accountOf.get(accountId)!
      const money = { cents, currency, at: effectiveTime(date) }
      if (isTransit(account) || groupOf(account) === 'invest') {
        // The trade says when this money arrived.
        if (linked.has(row.id)) continue
        lines.push({ book: 'transit', id: '', ...money })
        if (currency !== 'CNY') continue
        waiting += cents
        if (dayOf(money.at) > until) until = dayOf(money.at)
        continue
      }
      if (ofLoans.has(row.id) && groupOf(account) === 'loan') lines.push({ book: 'equity', id: 'loan_repaid', of: accountId, ...money })
      else if (account.mode === 'manual') lines.push({ book: 'equity', id: row.kind === 'transfer' ? 'by_hand_transfer' : 'by_hand', of: accountId, ...money })
      else {
        const line: Line = { book: 'account', id: accountId, ...money }
        lines.push(line)
        const list = moved.get(accountId)
        if (list) list.push(line)
        else moved.set(accountId, [line])
      }
      if (linked.has(row.id)) lines.push({ book: 'transit', id: '', ...money, cents: -cents })
      else if (row.principal) lines.push({ book: 'equity', ...ofLoans.has(row.id) ? { id: 'loan_repaid', of: ofLoans.get(row.id) } : { id: 'loan_principal' }, ...money, cents: -cents })
    }
    if (linked.has(row.id)) {
      writer.post({ kind: 'trade_cash', origin, lines })
      continue
    }
    if (row.kind !== 'transfer') {
      const size = abs(row.cents)
      const category = { book: row.kind === 'income' ? 'income' as const : 'expense' as const, id: row.categoryId ?? '',
        cents: row.kind === 'income' || row.kind === 'refund' ? -size : size, currency: row.currency, at: effectiveTime(row.date) }
      if (!lines.length) lines.push({ ...category, book: 'equity', id: 'unknown_account', cents: -category.cents })
      lines.push(category)
    }
    writer.post({ kind: row.principal ? 'loan_principal' : row.kind as Entry['kind'], origin, lines })
    if (!waiting) continue
    const fund = row.source === 'alipay' && (row.reason === fundTransitReason || isFundTransitDescription(row.description))
    const day = row.reason === outside ? until : fund ? undefined : shiftDay(until, transitDays)
    // A day that has not come yet moves nothing.
    if (day && day <= today) {
      const at = endOf(day)
      writer.post({ kind: 'left', origin, lines: [{ book: 'transit', id: '', cents: -waiting, currency: 'CNY', at }, { book: 'equity', id: 'left', cents: waiting, currency: 'CNY', at }] })
    }
  }
  for (const { id, date, cents } of funds) {
    const money = { cents: BigInt(cents), currency: 'CNY', at: endOf(date) }
    writer.post({ kind: 'funds', origin: { type: 'transaction', id }, lines: [{ book: 'transit', id: '', ...money }, { book: 'equity', id: 'funds', ...money, cents: -money.cents }] })
  }
  return moved
}

/** What a deposit account paid out before anything went in was there before its first row. Of one day only the end counts. */
function depositOpening(lines: Line[], first: BalanceSnapshot | undefined) {
  const until = first?.effectiveAt ?? '9999'
  const days = new Map<string, bigint>()
  for (const { at, cents } of lines) if (at <= until) days.set(dayOf(at), (days.get(dayOf(at)) ?? 0n) + cents)
  if (!days.size) return undefined
  let running = 0n
  let lowest = 0n
  for (const [, cents] of [...days].sort(([a], [b]) => a < b ? -1 : 1)) {
    running += cents
    if (running < lowest) lowest = running
  }
  return first && first.balanceCents - running > -lowest ? first.balanceCents - running : -lowest
}

/** The first balance says what was there before the rows, every later one what the rows do not explain. */
function balances({ accounts, snapshots }: Books, moved: Map<string, Line[]>, writer: Writer) {
  const known = new Map<string, BalanceSnapshot[]>()
  for (const snapshot of snapshots) known.set(snapshot.accountId, [...known.get(snapshot.accountId) ?? [], snapshot])
  for (const account of accounts) {
    if (isTransit(account) || ['invest', 'loan'].includes(groupOf(account))) continue
    const own = known.get(account.id) ?? []
    const lines = (moved.get(account.id) ?? []).filter(line => line.currency === account.currency).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
    let sum = 0n
    let index = 0
    const post = (kind: 'opening' | 'difference', id: string, at: string, cents: bigint) => {
      sum += cents
      writer.post({ kind, origin: { type: 'balance', id }, lines: [{ book: 'account', id: account.id, cents, currency: account.currency, at },
        { book: 'equity', id: kind, of: account.id, cents: -cents, currency: account.currency, at }] })
    }
    // Rows in yuan can tell what the account held before its first balance.
    let opened = account.currency !== 'CNY' || !lines.length
    if (!opened && account.id.startsWith(depositPrefix)) {
      const cents = depositOpening(lines, own[0])
      if (cents !== undefined) {
        post('opening', 'opening:' + account.id, begin, cents)
        opened = true
      }
    }
    for (const { id, effectiveAt, balanceCents } of own) {
      for (; index < lines.length && lines[index].at <= effectiveAt; index++) sum += lines[index].cents
      if (opened) post('difference', id, effectiveAt, balanceCents - sum)
      else post('opening', id, begin, balanceCents - sum)
      opened = true
    }
  }
}

/** A loan: what the owner typed, and between two figures what the payments did by the estimate. */
function debt({ loan: { id }, course }: LoanState, writer: Writer) {
  if (!course) return
  const { start, paid, stretches } = course
  const post = (kind: Entry['kind'], origin: string, day: string, cents: bigint, sides: { id: Equity; cents: bigint }[]) => {
    const money = { currency: 'CNY', at: endOf(day) }
    writer.post({ kind, origin: { type: 'loan', id: origin }, lines: [{ book: 'account', id, cents, ...money }, ...sides.map(side => ({ book: 'equity' as const, of: id, ...side, ...money }))] })
  }
  post('loan_start', start.id, start.day, -start.cents, [{ id: 'loan_start', cents: start.cents }])
  for (const { payment, fall } of paid) post('loan_payment', payment.id, payment.day, fall, [{ id: 'loan_repaid', cents: -fall }])
  for (const { to, correction, open } of stretches) post('loan_correction', to.id, to.day, correction, [{ id: 'loan_repaid', cents: open - correction }, { id: 'loan_open', cents: -open }])
}

/** A holding at its moving average cost. What a sale brings above it is gain. */
function trades(position: Books['positions'][number], links: Books['links'], writer: Writer) {
  // Within a day only the sum of the shares is known, so what came in counts first.
  const order = (trade: typeof position.trades[number]) => trade.type === 'opening' ? 0 : signedShares(trade) >= 0n ? 1 : 2
  let shares = 0n
  let cost = 0n
  let unpriced = false
  for (const trade of [...position.trades].sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b))) {
    const change = signedShares(trade)
    const value = trade.type === 'adjustment' ? marked(position, trade.date, trade.shares) : 0n
    const paid = netBought(trade)
    const left = shares + change
    const next = left <= 0n ? 0n : left < shares ? (2n * cost * left + shares) / (2n * shares)
      : cost + (trade.type === 'adjustment' ? value ?? 0n : trade.type === 'dividend' ? 0n : paid)
    unpriced = left > 0n && (unpriced || value === null && change > 0n)
    const money = { currency: 'CNY', at: endOf(trade.date) }
    const from: Place = links.has(trade.id) ? { book: 'transit', id: '' } : { book: 'equity', id: trade.type === 'opening' ? 'opening' : 'unlinked_trade', of: position.id }
    writer.post({ kind: 'trade', origin: { type: 'trade', id: trade.id }, ...(unpriced && { unpriced }), lines: [
      { book: 'holding', id: position.id, cents: next - cost, shares: change, ...money },
      { ...from, cents: -paid, ...money },
      { book: 'equity', id: 'shares', of: position.id, cents: -(value ?? 0n), ...money },
      { book: 'gain', id: position.id, cents: paid + (value ?? 0n) - (next - cost), ...money },
    ] })
    shares = left
    cost = next
  }
}
