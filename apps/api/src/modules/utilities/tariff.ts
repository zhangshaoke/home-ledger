import type { UtilityTariffInput } from '@ledger/shared'
import { dateOf, dayOf } from './days'

export type Tariff = Pick<UtilityTariffInput, 'validFrom' | 'tiers' | 'timeOfUse' | 'valleyShare'>
type Step = { upTo: number; cents: number }

/** Nobody knows the part at night before the first bill, so half of it is a plain guess. */
export const guessedShare = .5

/** What use costs. Tiers count the units of a calendar year. */
export class Prices {
  private readonly lists: { from: number; steps: Step[] }[]

  /** share is the part of the use at night where the owner entered none. */
  constructor(tariffs: Tariff[], share = guessedShare) {
    this.lists = tariffs.map(({ validFrom, tiers, timeOfUse, valleyShare: entered }) => ({ from: dayOf(validFrom), steps: tiers.map(tier => ({
      upTo: tier.upTo ?? Infinity,
      cents: 100 * (timeOfUse && tier.peak !== null && tier.valley !== null ? tier.peak * (1 - (entered ?? share)) + tier.valley * (entered ?? share) : tier.price),
    })) })).sort((a, b) => a.from - b.from)
  }

  /** Days before the first list have its prices too. */
  steps(day: number) { return (this.lists.filter(list => list.from <= day).at(-1) ?? this.lists[0]).steps }

  /** The cost of more units after those already used in the year. */
  cost(day: number, used: number, units: number) {
    let cents = 0
    let from = used
    for (const step of this.steps(day)) {
      const to = Math.min(step.upTo, used + units)
      if (to > from) {
        cents += (to - from) * step.cents
        from = to
      }
    }
    return cents
  }

  tier(day: number, used: number) { return this.steps(day).findIndex(step => used < step.upTo) }
}

const divisor = (a: number, b: number): number => b ? divisor(b, a % b) : a

/** Bills over whole cubic metres at one price have that price as their common divisor. A few bills could share a larger one. */
export function commonPrice(amounts: number[], today: number): Tariff | null {
  if (new Set(amounts).size < 5) return null
  const cents = amounts.reduce(divisor)
  return cents < 100 || cents > 1000 ? null
    : { validFrom: dateOf(today), tiers: [{ upTo: null, price: cents / 100, peak: null, valley: null }], timeOfUse: false, valleyShare: null }
}
