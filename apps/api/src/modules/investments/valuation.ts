import type { Amount, HoldingView, SecurityType } from '@ledger/shared'
import type { DailyPrice, HoldingTrade, Prisma } from '../../generated/client'
import { decimal, marketCents, safeNumber } from './numbers'
import { shiftDay } from './dates'
import { isAutomatic } from './identity'

export const holdingDetails = {
  account: true,
  security: { include: { prices: { orderBy: { date: 'asc' } } } },
  trades: { orderBy: [{ date: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.HoldingInclude

type StoredPosition = Prisma.HoldingGetPayload<{ include: typeof holdingDetails }>
/** person: whose account it is, once there are two people. */
export type Position = StoredPosition & { account: { person?: string } }

export function amount(value: bigint | null, ...reasons: Amount['reasons']): Amount {
  return { cents: value === null ? null : safeNumber(value), partial: reasons.length > 0, reasons: [...new Set(reasons)] }
}

export function sum(values: (bigint | null)[]): bigint | null {
  const known = values.filter(value => value !== null)
  return known.length || !values.length ? known.reduce((total, value) => total + value, 0n) : null
}

export function priceAt(prices: DailyPrice[], date: string): DailyPrice | undefined {
  let lo = 0
  let hi = prices.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (prices[mid].date <= date) lo = mid + 1
    else hi = mid
  }
  return prices[lo - 1]
}

export function signedShares(trade: Pick<HoldingTrade, 'type' | 'shares'>): bigint {
  return trade.type === 'sell' ? -trade.shares : trade.shares
}

export function sharesAt(trades: HoldingTrade[], date: string): bigint {
  return trades.reduce((total, trade) => trade.date <= date ? total + signedShares(trade) : total, 0n)
}

export function marked(position: Position, date: string, shares = sharesAt(position.trades, date)): bigint | null {
  if (shares === 0n) return 0n
  const price = priceAt(position.security.prices, date)
  return price ? marketCents(shares, price.price) : null
}

export function netBought(trade: Pick<HoldingTrade, 'type' | 'amountCents' | 'feeCents'>): bigint {
  switch (trade.type) {
    case 'buy': return trade.amountCents + trade.feeCents
    case 'opening': return trade.amountCents
    case 'sell':
    case 'dividend': return trade.feeCents - trade.amountCents
    default: return 0n
  }
}

export function periodResult(position: Position, from: string, to: string) {
  const trades = position.trades.filter(trade => trade.date >= from && trade.date <= to)
  const openingTrade = trades.find(trade => trade.type === 'opening')
  const opening = openingTrade
    ? marked(position, openingTrade.date, openingTrade.shares)
    : marked(position, shiftDay(from, -1))
  const closing = marked(position, to)
  const bought = trades.reduce((total, trade) => total + (trade.type === 'opening' ? 0n : netBought(trade)), 0n)
  let adjustments: bigint | null = 0n
  for (const trade of trades.filter(trade => trade.type === 'adjustment')) {
    const value = marked(position, trade.date, trade.shares)
    if (value === null) {
      adjustments = null
      break
    }
    adjustments += value
  }
  const result = opening === null || closing === null || adjustments === null
    ? null : closing - opening - bought - adjustments
  return { opening, closing, result, adjustments }
}

/**
 * What a holding earned since it was opened, split into the shares still held and what is already realised.
 * The cost is a moving average. A purchase adds its amount and fee, an opening its cost, and a positive adjustment
 * its market value, because it is no gain. A sale or a negative adjustment takes the average cost of its shares away.
 */
export function returnSincePurchase(position: Position, to: string) {
  const trades = position.trades.filter(trade => trade.date <= to)
  const closing = marked(position, to)
  const value = (trade: HoldingTrade) => trade.type === 'adjustment' ? marked(position, trade.date, trade.shares) : 0n
  const total = trades.reduce<bigint | null>((left, trade) => {
    const adjusted = value(trade)
    return left === null || adjusted === null ? null : left - netBought(trade) - adjusted
  }, closing)
  // Within a day only the sum of the shares is known, so what came in counts first.
  const order = (trade: HoldingTrade) => trade.type === 'opening' ? 0 : signedShares(trade) >= 0n ? 1 : 2
  let shares = 0n
  let cost: bigint | null = 0n
  for (const trade of [...trades].sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b))) {
    const left = shares + signedShares(trade)
    if (left <= 0n) cost = 0n
    else if (left < shares) cost = cost === null ? null : (2n * cost * left + shares) / (2n * shares)
    else {
      const added = trade.type === 'adjustment' ? value(trade) : trade.type === 'dividend' ? 0n : netBought(trade)
      cost = cost === null || added === null ? null : cost + added
    }
    shares = left
  }
  const holding = total === null || closing === null || cost === null ? null : closing - cost
  return { total, cost, holding, realized: total === null || holding === null ? null : total - holding }
}

/** What a holding is worth, did cost and earned. The journal gives the same from its entries. null: a price is missing. */
export interface HoldingFigures {
  shares: bigint
  value: bigint | null
  /** what it was worth when the period began */
  opening: bigint | null
  /** in the period */
  earned: bigint | null
  cost: bigint | null
  holding: bigint | null
  realized: bigint | null
  total: bigint | null
  /** what was put in since it was opened, without what came back */
  paid: bigint
}

export function figuresOf(position: Position, from: string, to: string): HoldingFigures {
  const { opening, closing, result } = periodResult(position, from, to)
  return { shares: sharesAt(position.trades, to), value: closing, opening, earned: result, ...returnSincePurchase(position, to),
    paid: position.trades.reduce((total, trade) => trade.date <= to ? total + netBought(trade) : total, 0n) }
}

/** The day from which the return of a period counts when nothing was held before it, and whether a price came after that day. */
function countedFrom(position: Position, from: string, to: string) {
  if (sharesAt(position.trades, shiftDay(from, -1)) !== 0n) return { day: null, waiting: false }
  const day = position.trades.filter(trade => trade.date >= from && trade.date <= to && trade.shares !== 0n)
    .map(trade => trade.date).sort()[0] ?? null
  const price = priceAt(position.security.prices, to)
  return { day, waiting: day !== null && sharesAt(position.trades, to) !== 0n && (!price || price.date <= day) }
}

export function holdingView(position: Position, from: string, to: string, { shares, value, earned, cost, holding, realized } = figuresOf(position, from, to)): HoldingView {
  const { day: monthReturnFrom, waiting } = countedFrom(position, from, to)
  const price = priceAt(position.security.prices, to)
  const issueDate = position.security.priceCurrencyUnverifiedAt
  const diagnostic: HoldingView['priceIssue'] = issueDate && issueDate <= to ? { date: issueDate, reason: 'unclear_currency' } : null
  const confirmed = position.trades.reduce((last, trade) => trade.targetShares !== null && trade.date <= to && trade.date > last ? trade.date : last, '')
  const view = {
    id: position.id, accountId: position.accountId, accountName: position.account.name,
    ...(position.account.person !== undefined && { accountPerson: position.account.person }),
    code: position.security.code, name: position.security.name, type: position.security.type as SecurityType,
    shares: decimal(shares), price: price ? decimal(price.price) : null, priceDate: price?.date ?? null,
    marketValue: value === null ? amount(null, 'missing_price') : amount(value),
    monthReturn: earned === null ? amount(null, 'missing_price') : amount(earned),
    monthReturnFrom, monthReturnWaiting: waiting && !earned,
    cost: priceAmount([cost]), holdingReturn: priceAmount([holding]), holdingReturnRate: rate(holding, cost),
    realizedReturn: priceAmount([realized]),
    priceIssue: diagnostic,
    estimated: isAutomatic(position.id) && shares !== 0n
      && position.trades.some(trade => isAutomatic(trade.id) && trade.shares !== 0n && trade.date <= to && trade.date > confirmed),
    mayMissShares: position.mayMissShares,
  }
  return view
}

export function rate(numerator: bigint | null, denominator: bigint | null): number | null {
  return numerator !== null && denominator !== null && denominator > 0n
    ? Number(numerator) / Number(denominator) : null
}

export function priceAmount(values: (bigint | null)[]): Amount {
  return amount(sum(values), ...values.includes(null) ? ['missing_price'] as const : [])
}
