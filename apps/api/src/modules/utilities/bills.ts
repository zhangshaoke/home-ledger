import { dateOf, dayOf } from './days'
import { Prices, type Tariff } from './tariff'

/** What the provider charged for some days. Days are from (included) to (not included). */
export interface Bill { from: number; to: number; units: number; cents: number }
type Placed = Bill & { used: number }

/** From here on a bill and the price table say different things. */
const misfit = .03
/** A start of the year is only derived when every value within this width of units is clearly better than the others. */
const width = 300
const january = (day: number) => dayOf(dateOf(day).slice(0, 4) + '-01-01')
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]

/**
 * Reads the bills against the price table: which part of the use was at night, how much was used in a year before
 * the first bill, seen by the bill in which the tier changes, and which bills do not fit.
 */
export function readBills(bills: Bill[], tariffs: Tariff[]) {
  const fixed = tariffs.at(-1)?.valleyShare ?? null
  const learns = tariffs.some(tariff => tariff.timeOfUse) && fixed === null
  const [peak, valley] = [0, 1].map(share => new Prices(tariffs, share))
  const cost = (prices: Prices, bill: Placed) => prices.cost(bill.from, bill.used, bill.units)
  const priced = (bill: Placed, share: number) => learns ? cost(peak, bill) * (1 - share) + cost(valley, bill) * share : cost(table, bill)
  const table = new Prices(tariffs)
  // The middle one, so that a new price does not pass for another habit.
  const shareOf = (list: Placed[]) => learns && list.length
    ? Math.min(1, Math.max(0, middle(list.map(bill => (cost(peak, bill) - bill.cents) / (cost(peak, bill) - cost(valley, bill)))))) : null

  const runs: Bill[][] = []
  for (const bill of bills.filter(bill => january(bill.from) === january(bill.to - 1))) {
    const last = runs.at(-1)?.at(-1)
    if (last && last.to === bill.from && january(last.from) === january(bill.from)) runs.at(-1)!.push(bill)
    else runs.push([bill])
  }
  const place = (run: Bill[], before: number): Placed[] => run.map((bill, i) => ({ ...bill, used: before + sum(run.slice(0, i).map(item => item.units)) }))
  const placed = runs.filter(run => run[0].from === january(run[0].from)).flatMap(run => place(run, 0))
  const complete = [...placed]
  const derived: { from: number; to: number; units: number }[] = []
  const top = Math.max(...table.steps(bills.at(-1)?.from ?? 0).map(step => step.upTo).filter(Number.isFinite), 0)
  for (const run of runs) {
    const from = january(run[0].from)
    if (run[0].from === from || run.length < 3) continue
    const least = sum(bills.filter(bill => bill.from >= from && bill.to <= run[0].from).map(bill => bill.units))
    const tries = []
    for (let before = least; before <= top; before += 10) {
      const list = place(run, before)
      const share = shareOf([...complete, ...list]) ?? 0
      tries.push({ before, error: Math.sqrt(sum(list.map(bill => (priced(bill, share) / bill.cents - 1) ** 2)) / list.length) })
    }
    const best = tries.reduce((a, b) => b.error < a.error ? b : a, { before: 0, error: Infinity })
    const good = tries.filter(item => item.error <= best.error + .004)
    if (best.error > misfit || good.at(-1)!.before - good[0].before > width) continue
    derived.push({ from, to: run[0].from, units: best.before })
    placed.push(...place(run, best.before))
  }
  const share = shareOf(placed)
  return {
    share, derived,
    misfits: placed.filter(bill => Math.abs(priced(bill, share ?? 0) / bill.cents - 1) > misfit).sort((a, b) => a.from - b.from),
  }
}
