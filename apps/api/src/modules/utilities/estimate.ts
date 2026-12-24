import type { UtilityCertainty, UtilityEstimate, UtilityKind } from '@ledger/shared'
import { guessedShare } from './tariff'
import { monthEnd, monthOffset } from '../metrics/metrics.service'
import { dateOf, dayOf, monthOf } from './days'
import { utilityNames } from './detect'
import { mean, median, Model, type UtilityFacts } from './model'

const units = { electricity: '度', water: '立方米', gas: '立方米', phone: null, fuel: null } as const
export const spreads: Record<UtilityCertainty, number> = { good: .1, fair: .2, rough: .35 }
/** A month this many times above the same season is worth a word. */
const unusual = { times: 1.4, cents: 3000 }
/** Longer ago, the next payment is no longer a guess but unknown. */
const lateDays = 14
/** The page reminds of a top-up this many days before the balance may run out. */
export const remindDays = 10

/** Steps of ten yuan, for small amounts of five and one. More digits would only look exact. */
export function rough(cents: number) {
  const step = cents >= 10_000 ? 1000 : cents >= 2000 ? 500 : 100
  return Math.round(cents / step) * step
}
const roughUnits = (value: number) => value >= 100 ? Math.round(value / 10) * 10 : Math.round(value)
const yuanPrice = (cents: number) => Number((cents / 100).toFixed(4))
export const range = (cents: number, spread: number) => ({ cents: rough(cents), lowCents: rough(cents * (1 - spread)), highCents: rough(cents * (1 + spread)) })
export const monthDays = (month: string) => [dayOf(month + '-01'), dayOf(monthEnd(month)) + 1] as const

/** A card that says nothing yet. */
export const blank = (kind: UtilityKind): UtilityEstimate => ({
  kind, name: utilityNames[kind], unit: units[kind], prepaid: false, last: null, monthly: null, months: [], runsOut: null, next: null, tier: null, coming: [],
  valley: null, misfits: [], derivedPrice: null, anchor: null, unusual: null, fills: null, topUp: null, notes: [], note: null,
})
export const dataNote = (dataUntil: string, today: string) => dayOf(dataUntil) < dayOf(today) - 7 ? [`流水只到 ${dataUntil}，之后的缴费还看不到。`] : []

/** dataUntil is the day of the newest row in the ledger. */
export function estimate(input: UtilityFacts, dataUntil = input.today): UtilityEstimate {
  const readings = [...input.readings].sort((a, b) => a.date < b.date ? -1 : 1)
  const facts = { ...input, readings }
  const { kind, payments, today } = facts
  const model = new Model(facts)
  const { prices, prepaid, groups } = model
  const unit = units[kind]
  const now = model.today
  const notes: string[] = []
  const important = (...texts: string[]) => { notes.push(...texts); result.note ??= texts[0] ?? null }
  const shown = payments.filter(row => !row.hidden).sort((a, b) => a.date < b.date ? 1 : -1)
  const newest = shown[0] && groups.filter(group => group.from <= dayOf(shown[0].date)).at(-1)!
  const lastRows = newest ? shown.filter(row => dayOf(row.date) >= newest.from) : []
  const result: UtilityEstimate = {
    ...blank(kind), prepaid, notes,
    last: lastRows.length ? { date: lastRows.at(-1)!.date, cents: lastRows.reduce((total, row) => total + row.cents, 0) } : null,
    derivedPrice: model.derivedPrice === null ? null : Number(model.derivedPrice.toFixed(4)),
  }
  const table = facts.tariffs.filter(tariff => tariff.validFrom <= today).sort((a, b) => a.validFrom < b.validFrom ? 1 : -1)[0] ?? facts.tariffs[0]
  if (table?.timeOfUse) result.valley = table.valleyShare !== null ? { share: table.valleyShare, source: 'entered' }
    : model.bills?.share != null ? { share: Number(model.bills.share.toFixed(2)), source: 'bills' } : { share: guessedShare, source: 'guess' }
  result.misfits = model.bills?.misfits.map(bill => monthOf(bill.from)) ?? []
  if (!groups.length && model.end === model.start) {
    important('流水里还没有找到这类缴费。')
    return result
  }
  if (model.end === model.start) {
    important('只有一次缴费，再缴一次后才能推算。')
    return result
  }

  // A month at the edge, of which only a part is known, says nothing about a whole month.
  const months: (UtilityEstimate['months'][number] & { exact: number })[] = []
  for (let month = monthOf(model.start); month <= today.slice(0, 7); month = monthOffset(month, 1)) {
    const [from, to] = monthDays(month)
    const open = to > model.end
    if (from < model.start || !model.isKnown(from, Math.max(from, Math.min(to, model.end)))) continue
    const total = model.between(from, to)!
    const bill = readings.find(item => item.type === 'bill' && item.fromDate === month + '-01' && item.date === monthEnd(month))
    months.push(bill ? { month, cents: bill.cents!, units: bill.units, open: false, bill: true, exact: bill.cents! }
      : { month, cents: rough(total.cents), units: prices && unit ? roughUnits(total.units) : null, open, bill: false, exact: total.cents })
  }
  result.months = months.map(({ month, cents, units, open, bill }) => ({ month, cents, units, open, bill }))
  const complete = months.filter(month => !month.open)
  const basis = complete.slice(-12)
  const bills = basis.filter(month => month.bill).length
  const wholeYear = basis.length === 12
  const seasonal = kind === 'electricity' || kind === 'gas'
  const certainty: UtilityCertainty = bills > 1 && bills === basis.length && (wholeYear || !seasonal) ? 'good' : basis.length < 6 || prepaid && model.spans.length < 4 && bills < 6 ? 'rough'
    : (!prepaid || readings.length > 0) && (wholeYear || !seasonal) ? 'good' : 'fair'
  if (basis.length > 1) {
    const average = mean(basis.map(month => month.exact))
    const yuan = Math.round(average / 100) * 100
    // The mean of bills is a fact.
    result.monthly = { ...(bills === basis.length ? { cents: yuan, lowCents: yuan, highCents: yuan } : range(average, spreads[certainty])), months: basis.map(month => month.month), bills, certainty }
  }
  else {
    const all = model.between(model.start, model.end)!
    result.monthly = { ...range(all.cents / (model.end - model.start) * 365 / 12, spreads.rough), months: [], bills: 0, certainty: 'rough' }
  }

  important(...dataNote(dataUntil, today))
  if (model.missingTopUp) important('按推算余额早就用完了，流水里可能少了一次充值。')
  const { emptyDay, runsLow } = model
  const topUps = groups.map(group => group.topUp).filter(Boolean).slice(-3)
  if (runsLow && topUps.length && now >= runsLow.from - remindDays) result.topUp = { from: dateOf(runsLow.from), to: dateOf(runsLow.to), cents: rough(median(topUps)), over: now > runsLow.to }
  if (prepaid && emptyDay !== null && !model.missingTopUp) {
    const [early, late] = [model.lasts(1 + model.spread) ?? emptyDay, model.lasts(1 - model.spread) ?? emptyDay]
    result.runsOut = { from: dateOf(Math.max(early, now)), to: dateOf(Math.max(late, now)), due: emptyDay <= now }
  }
  const nextDay = prepaid ? emptyDay : Math.round(groups.at(-1)?.from ?? NaN) + Math.round(model.gap)
  if (nextDay !== null && nextDay >= now - lateDays && (prepaid || groups.length > 1)) {
    const cents = prepaid ? median(topUps) : model.between(groups.at(-1)!.from, nextDay)!.cents
    result.next = { date: dateOf(Math.max(nextDay, now)), cents: rough(cents) }
  }

  const steps = prices?.steps(now)
  if (prices && steps && steps.length > 1) {
    const year = today.slice(0, 4)
    const january = dayOf(`${Number(year) + 1}-01-01`)
    const used = model.usedBefore(now + 1 === january ? now : now + 1)
    const index = prices.tier(now, used)
    let change = now + 1
    while (change < january && prices.tier(change, model.usedBefore(change)) <= index) change++
    const first = months.filter(month => month.month.startsWith(year) && month.month < today.slice(0, 7))
    const split = table?.timeOfUse ? table.tiers[index] : null
    result.tier = {
      basis: model.bills?.derived.some(span => dateOf(span.from).startsWith(year)) ? 'derived'
        : first.length === Number(today.slice(5, 7)) - 1 && first.length > 0 && first.every(month => month.bill) ? 'bills' : 'estimated',
      peak: split?.peak ?? null, valley: split?.valley ?? null,
      year, used: roughUnits(used), number: index + 1, count: steps.length, price: yuanPrice(steps[index].cents),
      left: index + 1 < steps.length ? roughUnits(steps[index].upTo - used) : null, nextPrice: index + 1 < steps.length ? yuanPrice(steps[index + 1].cents) : null,
      nextMonth: change < january ? monthOf(change) : null, resetPrice: yuanPrice(prices.steps(january)[0].cents),
      assumedDays: Math.max(0, model.start - dayOf(year + '-01-01')),
    }
    if (result.tier.assumedDays > 31) important(`今年前 ${result.tier.assumedDays} 天没有缴费记录，用量按第一段时间估计，档位可能不准。`)
  }
  for (let i = 1; i <= 3; i++) {
    const month = monthOffset(today.slice(0, 7), i)
    const [from, to] = monthDays(month)
    result.coming.push({ month, ...range(model.between(from, to)!.cents, model.spread),
      tier: prices && steps && steps.length > 1 ? prices.tier(to - 1, model.usedBefore(to - 1)) + 1 : null })
  }

  const recent = complete.at(-1)
  const same = recent ? complete.filter(item => [-13, -12, -11].some(offset => item.month === monthOffset(recent.month, offset))) : []
  if (recent && recent.month >= monthOffset(today.slice(0, 7), -3) && same.some(item => item.month === monthOffset(recent.month, -12))) {
    const usual = mean(same.map(item => item.exact))
    if (recent.exact >= usual * unusual.times && recent.exact - usual >= unusual.cents) result.unusual = { month: recent.month, cents: rough(recent.exact), usualCents: rough(usual) }
  }

  result.anchor = anchor(facts)
  if (result.valley?.source === 'guess') important('峰谷各用了多少还没有账单可以推出，先按各一半猜。')
  if (seasonal && !model.seasonal) important('没有去年同期的数据，最近和以后的用量按近 90 天推算，换季时会偏差较大。')
  if (unit && !prices) notes.push('没有单价，只推算金额。')
  if (readings.filter(reading => reading.type === 'meter').length === 1 && prices) notes.push('电表或水气表的读数要有两次，才能算出中间的用量。')
  if (!prepaid && readings.some(reading => reading.type === 'balance')) notes.push('这类缴费是先用后付，余额没有用来推算。')
  return result
}

/** The newest figure of the provider, beside what the estimate said without it. */
function anchor(facts: UtilityFacts): UtilityEstimate['anchor'] {
  const { readings, payments } = facts
  const { prepaid, prices } = new Model(facts)
  const meters = readings.filter(reading => reading.type === 'meter')
  const reading = readings.filter(item => item.type === 'balance' ? prepaid : item.type === 'bill' || prices && item !== meters[0]).at(-1)
  if (!reading) return null
  const others = readings.filter(item => item !== reading)
  const end = dayOf(reading.date) + 1
  if (reading.type === 'balance') {
    const before = new Model({ ...facts, today: reading.date, payments: payments.filter(row => row.date <= reading.date), readings: others.filter(item => item.date <= reading.date) })
    const estimated = before.missingTopUp ? null : before.balance(end)
    return { type: 'balance', date: reading.date, estimated: estimated === null ? null : rough(Math.max(0, estimated)), actual: reading.cents!, unit: 'cents' }
  }
  const before = new Model({ ...facts, readings: others })
  if (reading.type === 'bill') {
    const guess = before.between(dayOf(reading.fromDate!), end)
    return { type: 'bill', date: reading.date, estimated: guess && rough(guess.cents), actual: reading.cents!, unit: 'cents' }
  }
  const previous = meters[meters.indexOf(reading) - 1]
  const guess = before.between(dayOf(previous.date) + 1, end)
  return { type: 'meter', date: reading.date, estimated: guess && before.prices ? roughUnits(guess.units) : null, actual: reading.units! - previous.units!, unit: 'units' }
}
