import { retryWrite } from '../database'
import type { PrismaClient } from '../generated/client'
import { isDay, shanghaiDay } from '../modules/investments/dates'
import { fixedProvince } from '../modules/settings/province'
import type { Job } from '../ports'
import { decode, MarketFailure, readMarketBody, record } from './eastmoney'

/** The newest price of every province. The request does not say which one is wanted. */
const list = new URL('https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_YJ_JH&columns=ALL&pageNumber=1&pageSize=40&sortColumns=DIM_DATE&sortTypes=-1&source=WEB')

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
function price(value: unknown) {
  if (!isNumber(value) || value < 3 || value > 20) throw new MarketFailure('implausible_value')
  return value
}
const change = (value: unknown) => isNumber(value) && Math.abs(value) < 5 ? value : null

export function petrolPrice(body: string, province: string, today: string) {
  const rows = record(record(decode(body)).result).data
  if (!Array.isArray(rows)) throw new MarketFailure('changed_format')
  const own = rows.map(record).filter(row => row.CITYNAME === province).map(row => {
    const validFrom = typeof row.DIM_DATE === 'string' ? row.DIM_DATE.slice(0, 10) : ''
    if (!isDay(validFrom) || validFrom > today) throw new MarketFailure('wrong_date')
    return { row, validFrom }
  }).sort((a, b) => a.validFrom < b.validFrom ? 1 : -1)[0]
  if (!own) throw new MarketFailure('missing_province')
  const { row, validFrom } = own
  return { validFrom, price92: price(row.V92), price95: price(row.V95), change92: change(row.ZDE92), change95: change(row.ZDE95) }
}

/**
 * Once a day, in the morning, because a new price starts at midnight. A failure keeps the last good price.
 * Prices are set per province. Without one nothing is fetched. missing: a province without a price, which was not tried yet.
 */
export function createPetrolJob(
  db: PrismaClient, fetcher = fetch, now = () => new Date(), fixed = fixedProvince(),
  log = (reason: string) => console.warn('Petrol price update:', reason), timeoutMs = 8_000,
): (Job & { missing(): Promise<boolean> }) | null {
  if (fixed === 'none') return null
  const chosen = async () => fixed ?? (await db.dashboardSettings.findUnique({ where: { id: 1 } }))?.province ?? null
  let tried: string | null = null
  return {
    name: 'petrol-price', cron: '0 9 * * *',
    async missing() {
      const province = await chosen()
      return province !== null && province !== tried && !await db.petrolPrice.findUnique({ where: { province } })
    },
    async run() {
      const province = await chosen()
      if (province === null) return
      tried = province
      try {
        const data = { ...petrolPrice(await readMarketBody(fetcher, list, timeoutMs), province, shanghaiDay(now())), fetchedAt: now() }
        await retryWrite(() => db.petrolPrice.upsert({ where: { province }, create: { province, ...data }, update: data }))
      } catch (error) {
        if (!(error instanceof MarketFailure)) throw error
        log(error.reason)
      }
    },
  }
}
