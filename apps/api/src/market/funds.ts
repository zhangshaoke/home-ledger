import { retryWrite } from '../database'
import type { PrismaClient } from '../generated/client'
import { loadFunds, syncFunds } from '../modules/investments/funds'
import type { Job } from '../ports'
import { type Eastmoney, type ListedFund, MarketFailure, type PriceLog } from './eastmoney'
import { storeQuotes } from './job'
import { lastScheduledClose } from './schedule'

const day = 86_400_000
// These do not go away by asking again soon.
const unusable = new Set(['unit_nav_unavailable', 'wrong_currency', 'unclear_currency'])
const plain = (name: string) => name.normalize('NFKC').replace(/\s+/g, '')

export function matchFund(name: string, list: ListedFund[]) {
  const equal = list.filter(fund => fund.name === name)
  const matches = equal.length ? equal : list.filter(fund => plain(fund.name) === plain(name))
  return matches.length === 1 ? { status: 'matched', code: matches[0].code, type: matches[0].type }
    : { status: matches.length ? 'ambiguous' : 'unknown', code: null, type: null }
}

/**
 * Turns the fund rows of the statements into holdings. Only public fund codes leave the machine.
 * Names are compared here after the whole public list was downloaded.
 */
export function createFundJob(
  db: PrismaClient, source: Pick<Eastmoney, 'fund' | 'fundList'>, now = () => new Date(),
  log: PriceLog = (reason, date) => console.warn('Fund holdings:', reason, ...(date ? [date] : [])),
): Job {
  const backoff = new Map<string, { delay: number; retryAt: number }>()
  const ready = (key: string) => (backoff.get(key)?.retryAt ?? 0) <= +now()
  function defer(key: string) {
    const delay = Math.min((backoff.get(key)?.delay ?? 150_000) * 2, 6 * 3_600_000)
    backoff.set(key, { delay, retryAt: +now() + delay })
  }
  const sync = () => retryWrite(() => db.$transaction(tx => syncFunds(tx, now()), { timeout: 30_000 }))

  async function identify() {
    const names = new Set((await db.$transaction(loadFunds)).flatMap(fund => fund.code ? [] : fund.rows.map(row => row.name)))
    if (!names.size || !ready('list')) return
    const lookups = await db.fundLookup.findMany({ where: { name: { in: [...names] } } })
    for (const { name, checkedAt } of lookups) if (+checkedAt > +now() - 7 * day) names.delete(name)
    if (!names.size) return
    try {
      const list = await source.fundList()
      for (const name of names) {
        const data = { ...matchFund(name, list), checkedAt: now() }
        await retryWrite(() => db.fundLookup.upsert({ where: { name }, create: { name, ...data }, update: data }))
      }
      backoff.delete('list')
    } catch (error) {
      if (!(error instanceof MarketFailure)) throw error
      log(error.reason)
      defer('list')
    }
  }

  async function read({ securityId, code, type, from }: Awaited<ReturnType<typeof syncFunds>>[number]) {
    const to = lastScheduledClose(now())
    try {
      const { quotes, events, purchaseFee } = await source.fund({ code, type, from, to }, log)
      await storeQuotes(db, securityId, quotes, from, to)
      // The range is stored last, so an interrupted run reads the values again.
      await retryWrite(() => db.$transaction(async tx => {
        await tx.fundEvent.deleteMany({ where: { securityId, date: { gte: from } } })
        if (events.length) await tx.fundEvent.createMany({ data: events.map(event => ({ securityId, ...event })) })
        const security = await tx.security.findUniqueOrThrow({ where: { id: securityId } })
        // Later changes of the fee must not change purchases of the past.
        await tx.security.update({ where: { id: securityId }, data: { navFrom: from, navTo: to, purchaseFee: security.purchaseFee ?? purchaseFee } })
      }))
    } catch (error) {
      if (!(error instanceof MarketFailure)) throw error
      log(error.reason)
      if (!unusable.has(error.reason)) return
      // A fund that could be read before keeps its holding.
      const { navFrom } = await db.security.findUniqueOrThrow({ where: { id: securityId } })
      if (navFrom === null) await retryWrite(() => db.fundLookup.updateMany({
        where: { code }, data: { status: 'unavailable', code: null, checkedAt: now() },
      }))
    }
  }

  return {
    name: 'fund-holdings', cron: '* * * * *',
    async run() {
      await identify()
      const needs = (await sync()).filter(need => ready(need.code))
      if (!needs.length) return
      for (const need of needs) await read(need)
      const open = new Set((await sync()).map(need => need.code))
      for (const { code } of needs) {
        if (open.has(code)) defer(code)
        else backoff.delete(code)
      }
    },
  }
}
