import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import type { FigureSource, HoldingView, Investments, SecurityType, Trade, TradeType } from '@ledger/shared'
import type { HoldingTrade, Prisma, PrismaClient } from '../../generated/client'
import { retryWrite } from '../../database'
import type { InvestmentSource } from '../../ports'
import { hiddenIds, requireVisible } from '../hidden/hidden'
import { day, monthEnd, shanghaiDay, shiftDay } from './dates'
import { syncFunds, unassignedFunds } from './funds'
import { isAutomatic } from './identity'
import { evaluateLinks } from './links'
import { cents, decimal, maxSafe, parseScaled, safeNumber } from './numbers'
import { figureSource } from '../journal/source'
import { JournalHoldings } from '../journal/figures'
import { adjustmentsOf, clearingOf, heldOf, linkedOf, readPositions, returnOf, valueOf } from './source'
import { nextPriceUpdate } from '../../market/schedule'
import {
  figuresOf, holdingDetails, holdingView, priceAmount, rate, sharesAt, signedShares, sum, type Position,
} from './valuation'

const labels: Record<SecurityType, string> = {
  broad_index: '宽基指数基金', bond: '债券基金', qdii: 'QDII 基金', mixed: '混合基金', money: '货币基金', stock: '股票',
}
const tradeTypes = new Set(['buy', 'sell', 'dividend', 'reinvest', 'adjustment'])

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Expected an object')
  return value as Record<string, unknown>
}

function tradeView({ id, type, date, shares, amountCents, feeCents, cashTransactionId }: HoldingTrade): Trade {
  return { id, type: type as TradeType, date, shares: decimal(shares), amountCents: safeNumber(amountCents),
    feeCents: safeNumber(feeCents), cashTransactionId, automatic: isAutomatic(id) }
}

function verifyHistory(trades: Pick<HoldingTrade, 'shares' | 'type' | 'date'>[]) {
  const opening = trades.find(trade => trade.type === 'opening')!
  const daily = new Map<string, bigint>()
  for (const trade of trades) {
    if (trade.date < opening.date) throw new BadRequestException('Trade date precedes opening')
    daily.set(trade.date, (daily.get(trade.date) ?? 0n) + signedShares(trade))
  }
  let shares = 0n
  for (const [, change] of [...daily].sort(([a], [b]) => a.localeCompare(b))) {
    shares += change
    if (shares < 0n || shares > maxSafe) throw new BadRequestException('Trade would make daily shares negative or unsafe')
  }
}

function range(from: string, to: string) {
  if (day(from) > day(to)) throw new BadRequestException('Invalid date range')
}

export class InvestmentsService implements InvestmentSource {
  constructor(private readonly db: PrismaClient, private readonly now = () => new Date(), private readonly source: () => Promise<FigureSource> = figureSource) {}

  async valueAt(date: string, accountId?: string) {
    day(date)
    return valueOf(await this.positions(date, accountId), date, accountId)
  }

  async heldAt(date: string) {
    day(date)
    return heldOf(await this.positions(date), date)
  }

  async holdingsAt(date: string) {
    day(date)
    const positions = await this.positions(date)
    const { figures } = await this.reader(positions)
    return positions.map(position => holdingView(position, date, date, figures(date, date).get(position.id)))
  }

  async returnBetween(from: string, to: string) {
    range(from, to)
    return returnOf(await this.positions(to), from, to)
  }

  async adjustmentsBetween(from: string, to: string) {
    range(from, to)
    return this.db.$transaction(async tx => adjustmentsOf({ positions: await readPositions(tx, to), links: (await evaluateLinks(tx)).valid,
      funds: (await unassignedFunds(tx)).entries }, from, to))
  }

  async linkedTransactionIds() {
    return linkedOf((await this.db.$transaction(evaluateLinks)).valid)
  }

  async clearing() {
    return this.db.$transaction(async tx => clearingOf({ links: (await evaluateLinks(tx)).valid, funds: (await unassignedFunds(tx)).entries }))
  }

  async overview(monthInput?: unknown): Promise<Investments> {
    const now = this.now()
    const today = shanghaiDay(now)
    const month = monthInput ?? today.slice(0, 7)
    if (typeof month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) || month > today.slice(0, 7)) {
      throw new BadRequestException('Invalid investment month')
    }
    const from = month + '-01'
    const to = month === today.slice(0, 7) ? today : monthEnd(month)
    const [positions, unassigned, hidden] = await Promise.all([this.positions(to), this.db.$transaction(unassignedFunds), hiddenIds(this.db)])
    const purchases = unassigned.purchases.filter(row => row.date <= to && !hidden.has(row.id))
    const unknown = purchases.filter(row => row.state === 'unknown')
    const { figures, valueAt } = await this.reader(positions)
    const all = figures(from, to)
    const stats = positions.map(position => ({ ...all.get(position.id)!, view: holdingView(position, from, to, all.get(position.id)) }))
    const funds = stats.filter(item => item.view.type !== 'stock')
    const stocks = stats.filter(item => item.view.type === 'stock')
    const value = priceAmount(stats.map(item => item.value))
    const monthReturn = priceAmount(stats.map(item => item.earned))
    const invested = stats.reduce((total, { paid }) => total + paid, 0n)
    const totalReturn = priceAmount(stats.map(item => item.total))
    const allocation = (Object.keys(labels) as SecurityType[]).flatMap(type => {
      const subtotal = sum(stats.filter(item => item.view.type === type).map(item => item.value))
      return subtotal && value.cents ? [{ type, name: labels[type], cents: safeNumber(subtotal), share: Number(subtotal) / value.cents }] : []
    })
    const priceDates = stats.flatMap(({ view }) => view.priceDate && view.shares !== '0' ? [view.priceDate] : []).sort()
    const series: Investments['marketValue']['series'] = []
    const firstMonth = positions.map(position => position.trades[0].date.slice(0, 7)).sort()[0]
    for (let cursor = firstMonth; cursor && cursor <= month; cursor = shiftDay(monthEnd(cursor), 1).slice(0, 7)) {
      const cutoff = cursor === month ? to : monthEnd(cursor)
      series.push({ month: cursor, value: await valueAt(cutoff) })
    }
    const previousValue = await valueAt(shiftDay(from, -1))
    const opening = sum(stats.map(item => item.opening))
    const equity = new Set<SecurityType>(['broad_index', 'qdii', 'mixed', 'stock'])
    return {
      fundInTransit: {
        funds: new Set(unknown.map(row => row.name)).size, purchases: unknown.length, waiting: purchases.length - unknown.length,
        kept: unassigned.kept.filter(fund => fund.date <= to && fund.ids.some(id => !hidden.has(id))).map(fund => fund.name),
      },
      month, priceDate: priceDates[0] ?? null, nextUpdate: nextPriceUpdate(now),
      marketValue: {
        value, series, fundCents: priceAmount(funds.map(item => item.value)).cents,
        stockCents: priceAmount(stocks.map(item => item.value)).cents,
        changeRate: value.partial || previousValue.partial || !previousValue.cents ? null
          : (value.cents! - previousValue.cents) / previousValue.cents,
      },
      monthReturn: {
        value: monthReturn, rate: monthReturn.partial ? null : rate(sum(stats.map(item => item.earned)), opening),
        fundCents: priceAmount(funds.map(item => item.earned)).cents, stockCents: priceAmount(stocks.map(item => item.earned)).cents,
      },
      totalReturn: {
        value: totalReturn, rate: totalReturn.partial || totalReturn.cents === null ? null : rate(BigInt(totalReturn.cents), invested),
        investedCents: safeNumber(invested),
        holding: priceAmount(stats.map(item => item.holding)), realized: priceAmount(stats.map(item => item.realized)),
      },
      allocation, equityShare: value.cents ? allocation.filter(item => equity.has(item.type)).reduce((total, item) => total + item.share, 0) : null,
      bondShare: value.cents ? allocation.find(item => item.type === 'bond')?.share ?? 0 : null,
      funds: funds.map(item => item.view), stocks: stocks.map(item => item.view),
    }
  }

  async createHolding(input: unknown): Promise<HoldingView> {
    const { accountId, code, name, type, openingDate, openingShares, openingCostCents } = fields(input)
    if (typeof accountId !== 'string' || !accountId || typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        typeof name !== 'string' || !name.trim() || name.length > 120 ||
        typeof type !== 'string' || !Object.hasOwn(labels, type) ||
        (type === 'stock' && !/^(?:60|68|00|30|92)\d{4}$/.test(code))) {
      throw new BadRequestException('Invalid holding')
    }
    const date = this.tradeDate(openingDate)
    const shares = parseScaled(openingShares)
    const cost = cents(openingCostCents)
    if (shares <= 0n) throw new BadRequestException('Opening shares must be positive')
    return this.write(async tx => {
      if (!await tx.account.findUnique({ where: { id: accountId } })) throw new BadRequestException('Unknown holding account')
      const market = type === 'stock' ? 'a_share' : 'fund'
      let security = await tx.security.upsert({
        where: { market_code: { market, code } }, update: {}, create: { market, type, code, name: name.trim() },
      })
      // The type of a fund that only the public list named so far is the owner's choice.
      if (security.type !== type && !await tx.holding.count({ where: { securityId: security.id } })) {
        security = await tx.security.update({ where: { id: security.id }, data: { type } })
      }
      if (security.type !== type) throw new ConflictException('Security already has a different type')
      if (await tx.holding.findUnique({ where: { accountId_securityId: { accountId, securityId: security.id } } })) {
        throw new ConflictException('Holding already exists for this account and security')
      }
      const position = await tx.holding.create({ data: {
        accountId, securityId: security.id,
        trades: { create: { type: 'opening', date, shares, amountCents: cost, feeCents: 0n } },
      }, include: holdingDetails })
      return holdingView(position, date.slice(0, 7) + '-01', date)
    })
  }

  async updateShares(id: string, input: unknown): Promise<HoldingView> {
    const payload = fields(input)
    const target = parseScaled(payload.shares)
    const date = this.tradeDate(payload.date)
    if (target < 0n) throw new BadRequestException('Shares must be nonnegative')
    return this.write(async tx => {
      const position = await tx.holding.findUnique({ where: { id }, include: holdingDetails })
      if (!position) throw new NotFoundException('Holding not found')
      if (isAutomatic(id)) return this.correctFund(tx, position, target, date)
      const shares = target - sharesAt(position.trades, date)
      const adjustment = { holdingId: id, type: 'adjustment', date, shares, amountCents: 0n, feeCents: 0n }
      verifyHistory([...position.trades, adjustment])
      if (shares !== 0n) position.trades.push(await tx.holdingTrade.create({ data: adjustment }))
      return holdingView(position, date.slice(0, 7) + '-01', date)
    })
  }

  private async correctFund(tx: Prisma.TransactionClient, { id, trades }: Position, target: bigint, date: string) {
    const sameDay = trades.filter(trade => trade.date === date)
    const replaced = sameDay.filter(trade => trade.targetShares !== null).map(trade => trade.id)
    await tx.holdingTrade.deleteMany({ where: { id: { in: replaced } } })
    // The entered number contains the trades known for that day. Trades that become known later are added to it.
    const targetShares = target - sameDay.filter(trade => trade.targetShares === null).reduce((total, trade) => total + signedShares(trade), 0n)
    await tx.holdingTrade.create({ data: { holdingId: id, type: 'adjustment', date, shares: 0n, amountCents: 0n, feeCents: 0n, targetShares } })
    await this.followFund(tx, id)
    return holdingView(await tx.holding.findUniqueOrThrow({ where: { id }, include: holdingDetails }), date.slice(0, 7) + '-01', date)
  }

  /** The automatic trades depend on what the owner entered. */
  private async followFund(tx: Prisma.TransactionClient, id: string) {
    if (!isAutomatic(id)) return
    await syncFunds(tx, this.now())
    const holding = await tx.holding.findUnique({ where: { id }, include: { trades: true } })
    if (holding) verifyHistory(holding.trades)
  }

  async listTrades(id: string): Promise<Trade[]> {
    const [trades, hidden] = await this.db.$transaction(async tx => [await this.holdingTrades(tx, id), await hiddenIds(tx)] as const)
    // The trade of a hidden payment is that payment. The shares still contain it.
    return trades.filter(trade => !hidden.has(trade.cashTransactionId ?? '')).map(tradeView)
  }

  async addTrade(id: string, input: unknown): Promise<Trade> {
    const payload = fields(input)
    const { type, cashTransactionId = null } = payload
    if (typeof type !== 'string' || !tradeTypes.has(type) ||
        (cashTransactionId !== null && (typeof cashTransactionId !== 'string' || !cashTransactionId))) {
      throw new BadRequestException('Invalid trade')
    }
    const date = this.tradeDate(payload.date)
    const shares = parseScaled(payload.shares)
    const amountCents = cents(payload.amountCents)
    const feeCents = cents(payload.feeCents)
    const cashTrade = ['buy', 'sell', 'dividend'].includes(type)
    if ((type === 'dividend' ? shares !== 0n : type === 'adjustment' ? shares === 0n : shares <= 0n)
        || (!cashTrade && (cashTransactionId !== null || feeCents !== 0n || (type === 'adjustment' && amountCents !== 0n)))
        || ((type === 'dividend' || type === 'sell') && feeCents > amountCents)
        || (type === 'buy' && amountCents + feeCents > maxSafe)) throw new BadRequestException('Invalid trade shares or cash')
    const data = { holdingId: id, type, date, shares, amountCents, feeCents, cashTransactionId }
    return this.write(async tx => {
      if (cashTransactionId) {
        await requireVisible(tx, [cashTransactionId], new BadRequestException('Unknown or already linked cash event'))
        const linked = await tx.holdingTrade.findUnique({ where: { cashTransactionId } })
        if (linked && !isAutomatic(linked.id) || !await tx.transaction.findUnique({ where: { id: cashTransactionId } })) {
          throw new BadRequestException('Unknown or already linked cash event')
        }
        // The owner's trade takes the place of the automatic one.
        if (linked) await tx.holdingTrade.delete({ where: { id: linked.id } })
      }
      const trades = await this.holdingTrades(tx, id)
      if (!isAutomatic(id)) verifyHistory([...trades, data])
      const trade = await tx.holdingTrade.create({ data })
      if (cashTransactionId && !(await evaluateLinks(tx)).valid.has(trade.id)) {
        throw new BadRequestException('Cash event already linked or its cash legs do not match the trade')
      }
      if (cashTransactionId) await syncFunds(tx, this.now())
      await this.followFund(tx, id)
      return tradeView(trade)
    })
  }

  async deleteTrade(id: string) {
    return this.write(async tx => {
      const trade = await tx.holdingTrade.findUnique({ where: { id } })
      if (!trade) throw new NotFoundException('Trade not found')
      if (trade.type === 'opening') throw new BadRequestException('The opening trade cannot be removed')
      if (isAutomatic(id)) throw new BadRequestException('Trades from a statement cannot be removed. Update the shares instead')
      if (isAutomatic(trade.holdingId)) {
        await tx.holdingTrade.delete({ where: { id } })
        await this.followFund(tx, trade.holdingId)
        return { ok: true as const }
      }
      const remaining = (await this.holdingTrades(tx, trade.holdingId)).filter(item => item.id !== id)
      verifyHistory(remaining)
      await tx.holdingTrade.delete({ where: { id } })
      return { ok: true as const }
    })
  }

  private async holdingTrades(tx: Prisma.TransactionClient, id: string) {
    const holding = await tx.holding.findUnique({ where: { id }, include: { trades: { orderBy: [{ date: 'asc' }, { id: 'asc' }] } } })
    if (!holding) throw new NotFoundException('Holding not found')
    return holding.trades
  }

  /** The figures of holdings, from the journal unless the owner went back to the old sums. */
  private async reader(positions: Position[]) {
    if (await this.source() === 'sums') {
      return { figures: (from: string, to: string) => new Map(positions.map(position => [position.id, figuresOf(position, from, to)])), valueAt: async (date: string) => valueOf(positions, date) }
    }
    const holdings = JournalHoldings.of(positions)
    return { figures: (from: string, to: string) => holdings.each(from, to), valueAt: (date: string) => holdings.valueAt(date) }
  }

  private positions(to: string, accountId?: string) {
    return this.db.$transaction(tx => readPositions(tx, to, accountId))
  }

  private tradeDate(input: unknown): string {
    const date = day(input)
    if (date > shanghaiDay(this.now())) throw new BadRequestException('Trade date cannot be in the future')
    return date
  }

  private write<T>(write: (tx: Prisma.TransactionClient) => Promise<T>) {
    return retryWrite(() => this.db.$transaction(write, { timeout: 30_000 }))
  }
}
