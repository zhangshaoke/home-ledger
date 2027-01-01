import type { Prisma } from '../../generated/client'
import { withPeople } from '../../ingest/people'
import type { InvestmentSource } from '../../ports'
import { unassignedFunds } from './funds'
import { clearingEntries, evaluateLinks } from './links'
import { holdingDetails, marked, netBought, periodResult, priceAmount, sharesAt, type Position } from './valuation'

/** Every holding that was opened by a day, with its trades and prices up to then. Without a day all of them. */
export async function readPositions(tx: Prisma.TransactionClient, to = '9999-12-31', accountId?: string): Promise<Position[]> {
  const positions = await tx.holding.findMany({
    where: { accountId, trades: { some: { type: 'opening', date: { lte: to } } } },
    include: { ...holdingDetails, trades: { ...holdingDetails.trades, where: { date: { lte: to } } },
      security: { include: { prices: { orderBy: { date: 'asc' }, where: { date: { lte: to } } } } } },
    orderBy: [{ security: { code: 'asc' } }, { id: 'asc' }],
  })
  const accounts = await withPeople(tx, positions.map(position => position.account))
  return positions.map((position, i) => ({ ...position, account: accounts[i] }))
}

/** All that the figures of the investments rest on. */
export async function readHoldings(tx: Prisma.TransactionClient) {
  return { positions: await readPositions(tx), links: (await evaluateLinks(tx)).valid, funds: (await unassignedFunds(tx)).entries }
}
export type Holdings = Awaited<ReturnType<typeof readHoldings>>

const opened = (date: string, accountId?: string) => (position: Position) => (accountId === undefined || position.accountId === accountId)
  && position.trades.some(trade => trade.type === 'opening' && trade.date <= date)

export const valueOf = (positions: Position[], date: string, accountId?: string) =>
  priceAmount(positions.filter(opened(date, accountId)).map(position => marked(position, date)))

export function heldOf(positions: Position[], date: string) {
  const counts = new Map<string, number>()
  for (const { accountId, trades } of positions.filter(opened(date))) if (sharesAt(trades, date) !== 0n) counts.set(accountId, (counts.get(accountId) ?? 0) + 1)
  return counts
}

export const returnOf = (positions: Position[], from: string, to: string) =>
  priceAmount(positions.filter(opened(to)).map(position => periodResult(position, from, to).result))

export function adjustmentsOf({ positions, links, funds }: Holdings, from: string, to: string) {
  const pieces: (bigint | null)[] = []
  let unlinked = false
  for (const entry of funds) if (entry.date >= from && entry.date <= to) pieces.push(BigInt(entry.cents))
  for (const position of positions.filter(opened(to))) {
    for (const trade of position.trades) {
      if (trade.date < from || trade.date > to) continue
      if (trade.type === 'opening' || trade.type === 'adjustment') pieces.push(marked(position, trade.date, trade.shares))
      else if (!links.has(trade.id) && netBought(trade) !== 0n) {
        pieces.push(netBought(trade))
        unlinked = true
      }
    }
  }
  const result = priceAmount(pieces)
  return unlinked ? { ...result, partial: true, reasons: [...result.reasons, 'unlinked_trade' as const] } : result
}

export const linkedOf = (links: Holdings['links']) => [...new Set([...links.values()].flatMap(link => link.eventIds))].sort()

export const clearingOf = ({ links, funds }: Pick<Holdings, 'links' | 'funds'>) => [...clearingEntries(links), ...funds.map(({ date, cents }) => ({ date, cents }))]

/** The same answers as the service, from what was read at one moment. */
export function investmentsOf(holdings: Holdings): InvestmentSource {
  const { positions, links } = holdings
  return {
    valueAt: async (date, accountId) => valueOf(positions, date, accountId),
    heldAt: async date => heldOf(positions, date),
    returnBetween: async (from, to) => returnOf(positions, from, to),
    adjustmentsBetween: async (from, to) => adjustmentsOf(holdings, from, to),
    linkedTransactionIds: async () => linkedOf(links),
    clearing: async () => clearingOf(holdings),
  }
}
