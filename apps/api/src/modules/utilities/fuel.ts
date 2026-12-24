import type { UtilityCertainty, UtilityEstimate } from '@ledger/shared'
import { monthOffset } from '../metrics/metrics.service'
import { dayOf, monthOf } from './days'
import { blank, dataNote, monthDays, range, rough, spreads } from './estimate'
import { median, type Payment } from './model'

/** Money for some days, from (included) to (not included). */
interface Span { from: number; to: number; cents: number }

const yearDays = 365
const monthLength = yearDays / 12
const wholeYuan = (cents: number) => Math.round(cents / 100) * 100

/** Every whole month that the spans cover. */
function byMonth(spans: Span[], today: string): UtilityEstimate['months'] {
  if (!spans.length) return []
  const months = []
  for (let month = monthOf(spans[0].from); month <= today.slice(0, 7); month = monthOffset(month, 1)) {
    const [from, to] = monthDays(month)
    const days = Array.from({ length: to - from }, (_, i) => spans.find(span => span.from <= from + i && from + i < span.to))
    if (!days.every(span => span)) continue
    const cents = days.reduce((total, span) => total + span!.cents / (span!.to - span!.from), 0)
    months.push({ month, cents: rough(cents), units: null, open: false, bill: false })
  }
  return months
}

/** Few fills of a year say little. */
const fewFills = 3

/** Petrol has no meter and no steady use. A fill covers the time until the next one. */
export function fuelEstimate(payments: Payment[], today: string, dataUntil = today): UtilityEstimate {
  const result = blank('fuel')
  const last = payments.filter(row => !row.hidden).sort((a, b) => a.date < b.date ? 1 : -1)[0]
  if (!last) return { ...result, notes: ['流水里还没有找到加油。', ...dataNote(dataUntil, today)], note: '流水里还没有找到加油。' }
  const yearAgo = dayOf(today) - yearDays
  const recent = payments.filter(row => !row.hidden && dayOf(row.date) > yearAgo)
  const byDay = new Map<number, number>()
  for (const { date, cents } of payments) byDay.set(dayOf(date), (byDay.get(dayOf(date)) ?? 0) + cents)
  const days = [...byDay.keys()].sort((a, b) => a - b)
  const spans: Span[] = days.slice(1).map((to, i) => ({ from: days[i], to, cents: byDay.get(days[i])! }))
  // Nobody knows how long the last fill lasts, but once it took longer than usual, the days since then count.
  const [open, end] = [days.at(-1)!, dayOf(dataUntil) + 1]
  if (spans.length && end - open > median(spans.map(span => span.to - span.from))) spans.push({ from: open, to: end, cents: byDay.get(open)! })

  const parts = spans.map(span => ({ ...span, days: span.to - Math.max(span.from, yearAgo) })).filter(span => span.days > 0)
  const covered = parts.reduce((total, span) => total + span.days, 0)
  const times = recent.length
  const certainty: UtilityCertainty = times <= fewFills ? 'rough' : times >= 10 && covered >= 300 ? 'good' : 'fair'
  const months = byMonth(spans, today)
  // Less than a month says nothing about a month.
  const monthly = times && covered >= monthLength ? {
    ...range(parts.reduce((total, span) => total + span.cents * span.days / (span.to - span.from), 0) / covered * monthLength, spreads[certainty]),
    months: months.slice(-12).map(month => month.month), bills: 0, certainty,
  } : null
  const notes = [...!times ? ['近 12 个月没有找到加油。'] : times <= fewFills ? [`只找到 ${times} 笔，可能不全。`] : [],
    ...times && !monthly ? ['加油的时间太短，还算不出每月多少。'] : [], ...dataNote(dataUntil, today)]
  return {
    ...result, months, monthly, last: { date: last.date, cents: last.cents },
    fills: times ? { times, usualCents: wholeYuan(median(recent.map(row => row.cents))) } : null,
    notes, note: notes[0] ?? null,
  }
}
