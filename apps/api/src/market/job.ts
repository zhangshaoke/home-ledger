import { retryWrite } from '../database'
import type { PrismaClient } from '../generated/client'
import type { Job } from '../ports'
import { shiftDay } from '../modules/investments/dates'
import { type Eastmoney, MarketFailure, type Quote } from './eastmoney'
import { marketPrices } from './stock-sources'
import { closeCron, lastScheduledClose, retryCron } from './schedule'

export async function storeQuotes(db: PrismaClient, securityId: string, quotes: Quote[], from: string, to: string) {
  const existing = await db.dailyPrice.findMany({ where: { securityId, date: { gte: from, lte: to } }, select: { date: true } })
  const known = new Set(existing.map(item => item.date))
  const missing = quotes.filter(quote => !known.has(quote.date))
  for (let offset = 0; offset < missing.length; offset += 100) {
    const batch = missing.slice(offset, offset + 100)
    await retryWrite(() => db.$transaction(async tx => {
      const seen = await tx.dailyPrice.findMany({ where: { securityId, date: { in: batch.map(quote => quote.date) } }, select: { date: true } })
      const present = new Set(seen.map(item => item.date))
      await tx.dailyPrice.createMany({ data: batch.filter(quote => !present.has(quote.date)).map(quote => ({ securityId, ...quote })) })
    }))
  }
}

export function createPriceJobs(
  db: PrismaClient,
  provider?: Pick<Eastmoney, 'history'>,
  now = () => new Date(),
  log = (reason: string, date?: string) => console.warn('Market price update:', reason, ...(date ? [date] : [])),
): [Job, Job, Job] {
  const startProvider = marketPrices()
  const backoff = new Map<string, { delay: number; retryAt: number }>()
  let active: Promise<void> | undefined
  let scheduled: Promise<void> | undefined
  const runScheduled = () => {
    if (scheduled) return scheduled
    const run = (active ?? Promise.resolve()).catch(() => {}).then(() => update(false)).finally(() => {
      if (active === run) active = undefined
      scheduled = undefined
    })
    active = scheduled = run
    return run
  }
  const runFirstPrices = () => {
    if (active) return active
    const run = update(true).finally(() => { if (active === run) active = undefined })
    active = run
    return run
  }
  function defer(id: string) {
    const delay = Math.min((backoff.get(id)?.delay ?? 150_000) * 2, 6 * 3_600_000)
    backoff.set(id, { delay, retryAt: +now() + delay })
  }
  async function update(firstOnly: boolean) {
    const to = lastScheduledClose(now())
    const source = provider ?? startProvider()
    const securities = await db.security.findMany({
      where: { holdings: { some: {} }, ...(firstOnly && { prices: { none: {} } }) },
      select: { id: true, code: true, type: true, priceCurrencyUnverifiedAt: true, holdings: { select: { id: true } } },
    })
    if (!securities.length) return
    const openings = await db.holdingTrade.groupBy({
      by: ['holdingId'], where: { type: 'opening' }, _min: { date: true },
    })
    const datesByHolding = new Map(openings.map(opening => [opening.holdingId, opening._min.date!]))
    for (const security of securities) {
      if (firstOnly && (backoff.get(security.id)?.retryAt ?? 0) > +now()) continue
      const openings = security.holdings.flatMap(holding => datesByHolding.get(holding.id) ?? []).sort()
      if (!openings.length) continue
      // A weekend or holiday opening can need the previous close.
      const from = shiftDay(openings[0], -31)
      try {
        const quotes = await source.history({ code: security.code, type: security.type, from, to }, log)
        if (!quotes.some(quote => quote.date === to)) log(quotes.length ? 'no_close_for_session' : 'no_session_prices')
        await storeQuotes(db, security.id, quotes, from, to)
        if (quotes.length) backoff.delete(security.id)
        else defer(security.id)
        if (security.priceCurrencyUnverifiedAt) await retryWrite(() => db.security.update({
          where: { id: security.id }, data: { priceCurrencyUnverifiedAt: null },
        }))
      } catch (error) {
        if (!(error instanceof MarketFailure)) throw error
        log(error.reason)
        defer(security.id)
        if (error.reason === 'unclear_currency' && !security.priceCurrencyUnverifiedAt) {
          await retryWrite(() => db.security.update({
            where: { id: security.id }, data: { priceCurrencyUnverifiedAt: to },
          }))
        }
      }
    }
  }
  return [
    { name: 'market-prices', cron: closeCron, run: runScheduled },
    { name: 'market-prices-morning-retry', cron: retryCron, run: runScheduled },
    { name: 'market-first-prices', cron: '* * * * *', run: runFirstPrices },
  ]
}
