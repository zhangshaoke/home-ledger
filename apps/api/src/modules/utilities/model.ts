import type { MeteredKind, UtilityReadingInput } from '@ledger/shared'
import { readBills } from './bills'
import { dateOf, dayOf } from './days'
import { commonPrice, Prices, type Tariff } from './tariff'

export interface Payment { date: string; cents: number; hidden?: boolean }
export interface UtilityFacts { kind: MeteredKind; payments: Payment[]; tariffs: Tariff[]; readings: UtilityReadingInput[]; today: string }

/** Payments within this many days are one. */
const splitDays = 3
/** The same season is this many days before and after the day a year ago. */
const seasonDays = 15
const recentDays = 90
/** Bills this fresh say more about the days after them than the last top-ups do. */
const freshDays = 62
const horizon = 400
export const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
export const mean = (values: number[]) => sum(values) / values.length
export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2
}

/** Whole tens of yuan, also with a small discount on a multiple of fifty. Anything else settles what was used. */
const isRound = (cents: number) => cents % 1000 === 0 || cents >= Math.ceil(cents / 5000) * 4900

/** Known money or use of some days. Days are from (included) to (not included). */
interface Span { from: number; to: number; cents: number | null; units: number | null }
interface Group { from: number; topUp: number; settled: number }

/**
 * The use of every day. A top-up lasts until the next one, a bill covers the time since the one before.
 * Within such a time the use is even, unless a figure of the provider says more about a part of it.
 * Without a price, one unit is one cent.
 */
export class Model {
  readonly prepaid: boolean
  readonly prices: Prices | null
  readonly derivedPrice: number | null = null
  readonly start: number
  /** the first day that no payment and no reading covers */
  readonly end: number
  readonly today: number
  /** how far the forecast can be off */
  readonly spread: number
  readonly seasonal: boolean
  readonly groups: Group[] = []
  readonly spans: Span[] = []
  /** the usual time between two bills */
  readonly gap: number = 30
  readonly bills: ReturnType<typeof readBills> | null = null
  readonly missingTopUp: boolean = false
  /** the day on which the money is used up, without looking at what day it is now */
  readonly emptyDay: number | null = null
  /** the first and the last day on which that is likely, by the same forecast */
  readonly runsLow: { from: number; to: number } | null = null
  private readonly units: number[] = []
  private readonly cents: number[] = []
  /** use of the year before each day */
  private readonly used: number[] = []
  private readonly known: boolean[] = []
  private readonly factors = new Map<Span, number>()
  private readonly money: { day: number; cents: number } | null = null

  constructor({ kind, payments, tariffs, readings, today }: UtilityFacts) {
    const rows = payments.map(({ date, cents }) => ({ day: dayOf(date), cents })).sort((a, b) => a.day - b.day)
    const seasonalKind = kind === 'electricity' || kind === 'gas'
    this.today = dayOf(today)
    this.prepaid = kind === 'phone' || seasonalKind && rows.filter(row => isRound(row.cents)).length * 2 >= rows.length
    for (const { day, cents } of rows) {
      let group = this.groups.at(-1)
      if (!group || day - group.from > splitDays) this.groups.push(group = { from: day, topUp: 0, settled: 0 })
      if (this.prepaid && seasonalKind && !isRound(cents)) group.settled += cents
      else group.topUp += cents
    }

    const bills = readings.filter(reading => reading.type === 'bill')
    const charged = bills.map(bill => ({ from: dayOf(bill.fromDate!), to: dayOf(bill.date) + 1, cents: bill.cents!, units: bill.units }))
    if (tariffs.length) {
      this.bills = readBills(charged.flatMap(({ units, ...bill }) => units ? [{ ...bill, units }] : []), tariffs)
      this.prices = new Prices(tariffs, this.bills.share ?? undefined)
    }
    else {
      const bill = [...bills].reverse().find(item => item.units && item.cents)
      const price = (kind === 'water' ? commonPrice(this.groups.map(group => group.topUp), this.today) : null)
        ?? (bill && { validFrom: today, tiers: [{ upTo: null, price: bill.cents! / 100 / bill.units!, peak: null, valley: null }], timeOfUse: false, valleyShare: null })
      this.prices = price ? new Prices([price]) : null
      this.derivedPrice = price ? price.tiers[0].price : null
    }

    let open: { from: number; cents: number } | null = null
    const spans = this.spans
    const close = (from: number, to: number, cents: number) => { if (cents > 0 && to > from) spans.push({ from, to, cents, units: null }) }
    if (this.prepaid) for (const { from, topUp, settled } of this.groups) {
      if (settled) {
        if (open) close(open.from, from, open.cents + settled)
        open = { from, cents: topUp }
      } else if (open && !open.cents) open.cents = topUp
      else {
        if (open) close(open.from, from, open.cents)
        open = { from, cents: topUp }
      }
    } else if (this.groups.length) {
      const starts = this.groups.map(group => group.from)
      if (starts.length > 1) this.gap = median(starts.slice(1).map((day, i) => day - starts[i]))
      this.groups.forEach((group, i) => close(starts[i - 1] ?? Math.round(starts[0] - this.gap), group.from, group.topUp))
    }

    // Figures of the provider, each about some days.
    const facts: Span[] = [...charged.map(bill => ({ ...bill, units: this.prices ? bill.units : null })), ...this.bills?.derived.map(span => ({ ...span, cents: null })) ?? []]
    const billed = Math.max(...charged.map(bill => bill.to))
    const fresh = this.prepaid && billed > this.today - freshDays
    if (fresh) spans.splice(0, spans.length, ...spans.filter(span => span.from < billed).map(span => span.to <= billed ? span
      : { ...span, to: billed, cents: span.cents! * (billed - span.from) / (span.to - span.from) }))
    const meters = readings.filter(reading => reading.type === 'meter')
    if (this.prices) meters.slice(1).forEach((reading, i) => {
      const units = reading.units! - meters[i].units!
      if (units > 0) facts.push({ from: dayOf(meters[i].date) + 1, to: dayOf(reading.date) + 1, cents: null, units })
    })
    const balances = this.prepaid ? readings.filter(reading => reading.type === 'balance').map(reading => ({ end: dayOf(reading.date) + 1, cents: reading.cents! })) : []
    const paid = (from: number, to: number) => sum(rows.filter(row => row.day >= from && row.day < to).map(row => row.cents))
    balances.forEach(({ end, cents }, i) => {
      const group = this.groups.filter(group => group.from < end).at(-1)
      let spent = 0
      const from = i ? balances[i - 1].end : group?.from ?? end
      if (!i && fresh) return
      if (i) spent = balances[i - 1].cents + paid(from, end) - cents
      else if (group) {
        // More money than expected was there before the top-up already. The use stays as expected then.
        const before = new Model({ kind, tariffs, today: dateOf(end - 1), payments: payments.filter(row => dayOf(row.date) < end),
          readings: readings.filter(reading => reading.type !== 'balance' && dayOf(reading.date) < end) })
        const expected = before.between(from, end)
        spent = paid(from, end) - group.settled - cents
        if (expected && spent < expected.cents * (1 - before.spread)) spent = expected.cents
      }
      if (spent > 0 && end > from) facts.push({ from, to: end, cents: spent, units: null })
    })

    const all = [...spans, ...facts]
    this.start = all.length ? Math.min(...all.map(span => span.from)) : this.today
    this.end = all.length ? Math.max(...all.map(span => span.to)) : this.today
    this.spread = seasonalKind ? .4 : .25
    this.seasonal = false
    if (!all.length) return
    this.units = Array.from({ length: this.end - this.start }, () => 1)
    this.solve(spans, spans, charged)
    // Days outside the payments begin with the use of the nearest known day.
    const covered = (day: number) => spans.some(span => span.from <= day && day < span.to)
    const inside = this.units.flatMap((_, i) => covered(this.start + i) ? [i] : [])
    if (inside.length) this.units.forEach((_, i) => {
      if (!covered(this.start + i)) this.units[i] = this.units[inside.reduce((best, other) => Math.abs(other - i) < Math.abs(best - i) ? other : best)]
    })
    const sources = [...facts].sort((a, b) => a.to - a.from - (b.to - b.from)).concat(spans)
    this.solve(sources, spans, charged)
    this.units.forEach((_, i) => { this.known[i] = all.some(span => span.from <= this.start + i && this.start + i < span.to) })
    // A month without a bill between two others is as good as the days beside it.
    for (let from = this.known.indexOf(false); from >= 0; from = this.known.indexOf(false, from + 1)) {
      const to = this.known.indexOf(true, from)
      if (to - from > freshDays) from = to
      else {
        const beside = mean([mean(this.units.slice(Math.max(0, from - seasonDays), from)), mean(this.units.slice(to, to + seasonDays))])
        this.units.fill(beside, from, to)
        this.known.fill(true, from, to)
      }
    }
    this.solve(sources, spans, charged)

    const average = (from: number, to: number, least: number) => {
      const values = this.units.slice(Math.max(0, from - this.start), Math.max(0, Math.min(to, this.end) - this.start)).filter((_, i) => this.known[Math.max(0, from - this.start) + i])
      return values.length >= least ? mean(values) : null
    }
    const recent = average(this.end - recentDays, this.end, 1)!
    const known = this.units.length
    const lastYear = (day: number) => average(day - 365 - seasonDays, day - 365 + seasonDays + 1, seasonDays)
    this.seasonal = seasonalKind && lastYear(Math.max(this.end, this.today)) !== null
    if (this.seasonal) this.spread = .2
    const forecast = Array.from({ length: Math.max(this.end, this.today) + horizon - this.end }, (_, i) => (seasonalKind ? lastYear(this.end + i) : null) ?? recent)
    this.units.push(...forecast)
    this.walk()

    if (!open) return
    const balance = balances.at(-1)
    // Without a balance, all top-ups since the first bill of a row without a gap minus the use. The lowest point was empty.
    const row = charged.filter((bill, i) => charged.slice(i).every((item, j, rest) => !j || rest[j - 1].to === item.from))
    const since = this.groups.filter(group => fresh && group.from >= row[0].from)
    if (balance && balance.end > (since[0]?.from ?? open.from)) this.money = { day: balance.end, cents: balance.cents + paid(balance.end, Infinity) }
    else if (since.length > 1) {
      const spent = (to: number) => this.between(since[0].from, to)!.cents
      const lowest = Math.min(...since.map(group => paid(since[0].from, group.from) - spent(group.from)))
      this.money = { day: since[0].from, cents: paid(since[0].from, Infinity) - lowest }
    } else {
      const group = balance && this.groups.filter(group => group.from < balance.end).at(-1)
      const reserve = group ? Math.max(0, balance.cents - group.topUp + this.between(group.from, balance.end)!.cents) : 0
      this.money = { day: open.from, cents: open.cents + reserve }
    }
    if (this.money.cents > 0) this.emptyDay = this.lasts(1)
    const from = this.money.cents > 0 ? this.lasts(1 + this.spread) : this.money.day
    if (from !== null) this.runsLow = { from, to: this.money.cents > 0 ? this.lasts(1 - this.spread) ?? from : from }
    // The money still lasted until today, so the use was lower than expected. Far too much use means that a payment is missing.
    const left = this.balance(this.today + 1)!
    const guessed = this.between(this.end, this.today + 1)
    if (left < 0 && guessed) {
      const share = 1 + left / guessed.cents
      if (share < .5) this.missingTopUp = true
      else {
        for (let i = known; i <= this.today - this.start; i++) this.units[i] *= share
        this.walk()
      }
    }
  }

  /** Scales the days of every source until its total fits. The first source that covers a day decides about it. */
  private solve(sources: Span[], spans: Span[], charged: unknown[]) {
    const owner = this.units.map((_, i) => sources.find(span => span.from <= this.start + i && this.start + i < span.to))
    for (let round = 0; round < 200; round++) {
      let change = 0
      this.walk(owner)
      for (const source of sources) {
        const useUnits = source.units !== null
        const values = useUnits ? this.units : this.cents
        const target = useUnits ? source.units! : source.cents!
        let own = 0, ownDays = 0, others = 0, otherUnits = 0
        for (let i = source.from - this.start; i < source.to - this.start; i++) {
          if (owner[i] === source) { own += values[i]; ownDays++ }
          else { others += values[i]; otherUnits += this.units[i] }
        }
        if (!ownDays || !own) continue
        const days = source.to - source.from
        // Little or nothing is left when more money was there than this payment. The other days then speak for these.
        const left = target - others
        const even = target * ownDays / days
        // Bills inside the time of a top-up show the use. The money in the balance hides it.
        const fits = spans.includes(source) && ownDays < days && charged.length ? left > others / (days - ownDays) * ownDays / 3 && left < others / (days - ownDays) * ownDays * 3 : left > even * .2
        const scale = fits ? (target - others) / own : 0
        for (let i = source.from - this.start; i < source.to - this.start; i++) if (owner[i] === source) {
          const next = fits ? this.units[i] * scale : otherUnits / (days - ownDays)
          change = Math.max(change, Math.abs(next - this.units[i]) / this.units[i])
          this.units[i] = next
        }
        if (useUnits && source.cents !== null) {
          let cost = 0
          for (let i = source.from - this.start; i < source.to - this.start; i++) if (owner[i] === source) cost += this.cents[i] / (this.factors.get(source) ?? 1)
          this.factors.set(source, source.cents / days * ownDays / cost)
        }
      }
      if (change < 1e-7) break
    }
    this.walk(owner)
  }

  /** Goes through the days and counts the use of each calendar year. */
  private walk(owner?: (Span | undefined)[]) {
    if (owner) this.owner = owner
    const first = dayOf(dateOf(this.start).slice(0, 4) + '-01-01')
    let used = this.units[0] * (this.start - first)
    let january = dayOf(Number(dateOf(this.start).slice(0, 4)) + 1 + '-01-01')
    for (let i = 0; i < this.units.length; i++) {
      const day = this.start + i
      if (day === january) {
        used = 0
        january = dayOf(Number(dateOf(day).slice(0, 4)) + 1 + '-01-01')
      }
      const source = this.owner[i]
      this.used[i] = used
      this.cents[i] = (this.prices ? this.prices.cost(day, used, this.units[i]) : this.units[i]) * (source && this.factors.get(source) || 1)
      used += this.units[i]
    }
  }
  private owner: (Span | undefined)[] = []

  /** Null when some of the days are before the first known one. */
  between(from: number, to: number) {
    if (from < this.start || !this.units.length) return null
    const [a, b] = [from - this.start, to - this.start]
    return { cents: sum(this.cents.slice(a, b)), units: sum(this.units.slice(a, b)) }
  }

  isKnown(from: number, to: number) { return from >= this.start && to <= this.end && this.known.slice(from - this.start, to - this.start).every(Boolean) }
  usedBefore(day: number) { return this.used[day - this.start] }

  /** What is left of the money before a day. */
  balance(day: number) {
    const spent = this.money && this.between(Math.min(this.money.day, day), day)
    return this.money && spent ? this.money.cents - spent.cents : null
  }

  /** The day on which the money ends if the days that nobody knows cost this many times the forecast. */
  lasts(times: number) {
    if (!this.money || !this.units.length) return null
    let left = this.money.cents
    for (let i = this.money.day - this.start; i < this.cents.length; i++) {
      left -= this.cents[i] * (i < this.end - this.start ? 1 : times)
      if (left <= 0) return this.start + i
    }
    return null
  }
}
