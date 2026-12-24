import { BadRequestException, NotFoundException } from '@nestjs/common'
import type { MeteredKind, PetrolPrice, UpcomingItem, Utilities, UtilityEstimate, UtilityKind, UtilityReading, UtilityReadingInput, UtilityTariff, UtilityTariffInput, UtilityTier } from '@ledger/shared'
import { retryWrite } from '../../database'
import type { PrismaClient } from '../../generated/client'
import type { UpcomingSource } from '../../ports'
import { utilityCategories } from '../categories/taxonomy'
import { categoryIdSql, categoryJoins, cents, kindSql } from '../categories/transaction-view'
import { isHidden } from '../hidden/hidden'
import { day, shanghaiDay, shiftDay } from '../investments/dates'
import { monthEnd, shanghaiToday } from '../metrics/metrics.service'
import { fixedProvince } from '../settings/province'
import { meteredKinds, utilityKinds, utilityOf } from './detect'
import { estimate } from './estimate'
import type { Payment } from './model'
import { fuelEstimate } from './fuel'

type Row = {
  id: string; root: string; date: string; kind: string; cents: bigint; counterparty: string; description: string; category: string | null; copies: string
  categoryId: string | null; chosen: number; personal: number; hidden: number
}
const kindOfCategory = new Map(utilityKinds.map(kind => [utilityCategories[kind], kind]))
/** Above the finer category. The owner's choice of one of these leaves open what the payment was. */
const broad = (kind: UtilityKind | null) => kind === 'fuel' ? ['transport', 'transport-3'] : ['housing']

function fields(value: unknown, known: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !known.includes(key))) throw new BadRequestException('Invalid utility input')
  return value as Record<string, unknown>
}
const invalid = (text: string) => new BadRequestException(text)
const isNumber = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most
function kindOf(value: unknown) {
  if (!meteredKinds.includes(value as MeteredKind)) throw invalid('Unknown utility')
  return value as MeteredKind
}
const text = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || value.length > 300) throw invalid('来源最多 300 个字符')
  return value.trim() || null
}

export function tariffInput(body: unknown): UtilityTariffInput {
  const { kind, validFrom, tiers, timeOfUse = false, valleyShare = null, source, sourceDate } = fields(body, ['kind', 'validFrom', 'tiers', 'timeOfUse', 'valleyShare', 'source', 'sourceDate'])
  if (kindOf(kind) === 'phone') throw invalid('话费没有单价')
  if (!Array.isArray(tiers) || !tiers.length || tiers.length > 6 || typeof timeOfUse !== 'boolean' || valleyShare !== null && !isNumber(valleyShare, 0, 1)) throw invalid('单价表无效')
  const price = (value: unknown) => isNumber(value, .0001, 100)
  const list = tiers.map((tier): UtilityTier => {
    const { upTo = null, price: flat, peak = null, valley = null } = fields(tier, ['upTo', 'price', 'peak', 'valley'])
    if (!price(flat) || upTo !== null && !isNumber(upTo, 1, 1_000_000) || [peak, valley].some(value => value !== null && !price(value)) || timeOfUse && (peak === null || valley === null)) throw invalid('单价表无效')
    return { upTo, price: flat, peak, valley } as UtilityTier
  })
  if (list.some((tier, i) => i === list.length - 1 ? tier.upTo !== null : tier.upTo === null || i > 0 && tier.upTo <= list[i - 1].upTo!)) throw invalid('各档上限要从小到大，最后一档没有上限')
  return { kind: kindOf(kind), validFrom: day(validFrom), tiers: list, timeOfUse, valleyShare, source: text(source), sourceDate: sourceDate ? day(sourceDate) : null }
}

export function readingInput(body: unknown, today: string): UtilityReadingInput {
  const input = fields(body, ['kind', 'type', 'date', 'fromDate', 'cents', 'units'])
  const kind = kindOf(input.kind)
  const date = day(input.date)
  const type = input.type as UtilityReading['type']
  if (!['balance', 'meter', 'bill'].includes(type)) throw invalid('Unknown reading')
  if (date > today) throw invalid('日期不能晚于今天')
  const money = input.cents ?? null
  const units = input.units ?? null
  if (money !== null && (!Number.isSafeInteger(money) || !isNumber(money, 0, 100_000_000)) || units !== null && !isNumber(units, 0, 100_000_000)) throw invalid('数字无效')
  if (kind === 'phone' && (type === 'meter' || units !== null)) throw invalid('话费没有用量')
  if (type === 'meter' ? units === null : money === null) throw invalid('还缺金额或读数')
  if (type === 'bill' && !money) throw invalid('账单金额要大于 0')
  const fromDate = type === 'bill' ? input.fromDate ? day(input.fromDate) : shiftDay(date, -29) : null
  if (fromDate && (fromDate > date || fromDate < shiftDay(date, -400))) throw invalid('账单的开始日期无效')
  return { kind, type, date, fromDate, cents: type === 'meter' ? null : money as number, units: type === 'balance' ? null : (units as number | null) || (type === 'meter' ? 0 : null) }
}

/** Works out what electricity, water, gas, the phone and petrol cost. Nothing here changes a payment or a total. */
export class UtilitiesService implements UpcomingSource {
  constructor(private readonly db: PrismaClient, private readonly clock = shanghaiToday) {}

  /** Payments by what they say they are for. What the owner filed elsewhere is no utility of this home. */
  private async payments() {
    const rows = await this.db.$queryRaw<Row[]>`
      SELECT t.id, root.id AS root, substr(t.effectiveAt, 1, 10) AS date, ${kindSql} AS kind, t.amountCents AS cents, root.counterparty, root.description, root.category,
        (SELECT json_group_array(json_object('counterparty', copy.counterparty, 'description', copy.description)) FROM transactions copy WHERE copy.mergedIntoId = root.id) AS copies,
        ${categoryIdSql} AS categoryId, (coalesce(annotation.userCategory, 0) OR coalesce(classification.source, '') = 'rule') AS chosen,
        coalesce(classification.personal, 0) AS personal, ${isHidden} AS hidden
      FROM transactions t ${categoryJoins}
      WHERE t.mergedIntoId IS NULL AND t.state = 'posted' AND t.currency = 'CNY' AND t.kind IN ('expense', 'refund') ORDER BY t.effectiveAt, t.id
    `
    const found = new Map(utilityKinds.map(kind => [kind, [] as (Payment & { id: string })[]]))
    const refunds: { kind: UtilityKind; root: string | null; cents: number }[] = []
    const today = this.clock()
    for (const row of rows) {
      if (row.date > today || row.kind === 'transfer') continue
      const named = () => row.personal ? null : utilityOf(row, JSON.parse(row.copies) as { counterparty: string; description: string }[])
      const chosen = () => { const kind = named(); return broad(kind).includes(row.categoryId ?? '') ? kind : null }
      const kind = !row.chosen ? named() : kindOfCategory.get(row.categoryId ?? '') ?? chosen()
      if (!kind) continue
      const amount = Math.abs(cents(row.cents))
      if (row.kind === 'refund') refunds.push({ kind, root: row.root === row.id ? null : row.root, cents: amount })
      else found.get(kind)!.push({ id: row.id, date: row.date, cents: amount, hidden: Boolean(row.hidden) })
    }
    // Money that came back was never used. Without its payment, it belongs to the last one that is large enough.
    for (const { kind, root, cents } of refunds) {
      const list = found.get(kind)!
      const payment = root ? list.find(item => item.id === root) : [...list].reverse().find(item => item.cents >= cents)
      if (payment) payment.cents = Math.max(0, payment.cents - cents)
    }
    return { found, until: rows.at(-1)?.date }
  }

  private async estimates() {
    const [{ found, until }, tariffs, readings] = await Promise.all([this.payments(), this.tariffs(), this.readings()])
    const today = this.clock()
    const dataUntil = until && until < today ? until : today
    const utilities = utilityKinds.map((kind): UtilityEstimate => {
      const all = found.get(kind)!.filter(row => row.cents > 0)
      // When every payment is hidden, the page must not know about them.
      const payments = all.some(row => !row.hidden) ? all : []
      if (kind === 'fuel') return fuelEstimate(payments, today, dataUntil)
      const own = <T extends { kind: UtilityKind }>(list: T[]) => list.filter(item => item.kind === kind)
      return estimate({ kind, payments, tariffs: own(tariffs), readings: own(readings), today }, dataUntil)
    })
    return { utilities, tariffs, readings, found }
  }

  async view(): Promise<Utilities> {
    const [{ utilities, tariffs, readings }, { petrol, needsProvince }] = await Promise.all([this.estimates(), this.petrol()])
    const figures = utilities.flatMap(item => item.monthly ?? [])
    const sum = (key: 'cents' | 'lowCents' | 'highCents') => figures.reduce((total, item) => total + item[key], 0)
    return {
      tariffs, readings, utilities, petrol, needsProvince,
      total: figures.length === utilities.length ? { cents: sum('cents'), lowCents: sum('lowCents'), highCents: sum('highCents') } : null,
      missing: utilities.filter(item => !item.monthly).map(item => item.name),
    }
  }

  /** Balances that likely run out soon, or did. Not those the owner knows about, and not those a charge the owner entered already names. */
  async topUps() {
    const [{ utilities, found }, charges, known] = await Promise.all([
      this.estimates(), this.db.recurringCharge.findMany({ select: { name: true, categoryId: true } }), this.db.utilityKnown.findMany(),
    ])
    const entered = new Set(charges.map(charge => kindOfCategory.get(charge.categoryId ?? '') ?? utilityOf({ counterparty: '', description: charge.name })))
    const knownAt = new Map(known.map(row => [row.kind, row.paidOn]))
    return utilities.flatMap(({ kind, name, topUp }) => {
      const paidOn = found.get(kind)!.at(-1)?.date
      if (!topUp || !paidOn || entered.has(kind) || paidOn <= (knownAt.get(kind) ?? '')) return []
      const range = topUp.from === topUp.to ? topUp.from : `${topUp.from} 至 ${topUp.to}`
      return [{ kind, paidOn, ...topUp, title: `${name}该充值了`, detail: `${topUp.over ? `推算余额在 ${range} 用完，还没有看到充值。这些数字只是推算，可能并不准` : `推算余额大概在 ${range} 用完`}。一般充 ¥${topUp.cents / 100}。` }]
    })
  }

  async know(kind: string) {
    const item = (await this.topUps()).find(item => item.kind === kind)
    if (!item) throw new NotFoundException()
    const { paidOn } = item
    await retryWrite(() => this.db.utilityKnown.upsert({ where: { kind }, create: { kind, paidOn }, update: { paidOn } }))
  }

  /** The same balances, for the list of what comes next. */
  async next(from: string, days: number): Promise<UpcomingItem[]> {
    return (await this.topUps()).map(item => ({ ...item, date: item.from < from ? from : item.from })).filter(item => item.date < shiftDay(from, days)).map(({ kind, date, title, detail, cents }) => ({
      id: `top_up:${kind}`, date, title, detail, kind: 'expected', cnyCents: -cents, approximate: true, originalCurrency: null, originalCents: null,
    }))
  }

  /** What the worker fetched last for the province. */
  private async petrol(): Promise<{ petrol: PetrolPrice | null; needsProvince: boolean }> {
    const province = fixedProvince() ?? (await this.db.dashboardSettings.findUnique({ where: { id: 1 } }))?.province
    if (!province) return { petrol: null, needsProvince: true }
    const row = await this.db.petrolPrice.findUnique({ where: { province } })
    if (!row) return { petrol: null, needsProvince: false }
    const { fetchedAt, ...price } = row
    const fetchedOn = shanghaiDay(fetchedAt)
    return { petrol: { ...price, source: '东方财富', fetchedOn, stale: fetchedOn < shiftDay(this.clock(), -3) }, needsProvince: false }
  }

  private async tariffs(): Promise<UtilityTariff[]> {
    return (await this.db.utilityTariff.findMany({ orderBy: [{ kind: 'asc' }, { validFrom: 'desc' }] })).map(row => ({ ...row, kind: row.kind as MeteredKind, tiers: JSON.parse(row.tiers) as UtilityTier[] }))
  }

  private async readings(): Promise<UtilityReading[]> {
    return (await this.db.utilityReading.findMany({ orderBy: [{ date: 'desc' }, { id: 'asc' }] })).map(row => ({
      ...row, kind: row.kind as MeteredKind, type: row.type as UtilityReading['type'], cents: row.cents === null ? null : cents(row.cents),
    }))
  }

  async saveTariff(body: unknown, id?: string) {
    const input = tariffInput(body)
    const data = { ...input, tiers: JSON.stringify(input.tiers) }
    const same = await this.db.utilityTariff.findUnique({ where: { kind_validFrom: { kind: input.kind, validFrom: input.validFrom } } })
    if (same && same.id !== id) throw invalid('这一天已经有一份单价')
    if (!id) await retryWrite(() => this.db.utilityTariff.create({ data }))
    else if (!(await retryWrite(() => this.db.utilityTariff.updateMany({ where: { id }, data }))).count) throw new NotFoundException()
    return this.view()
  }

  async deleteTariff(id: string) {
    if (!(await retryWrite(() => this.db.utilityTariff.deleteMany({ where: { id } }))).count) throw new NotFoundException()
    return this.view()
  }

  async addReading(body: unknown) {
    const data = readingInput(body, this.clock())
    const { kind, type, date } = data
    await retryWrite(() => this.db.utilityReading.upsert({ where: { kind_type_date: { kind, type, date } }, create: data, update: data }))
    return this.view()
  }

  /** Bills of closed calendar months, all or none of them. */
  async saveBills(body: unknown) {
    const { kind, bills } = fields(body, ['kind', 'bills'])
    if (!Array.isArray(bills) || !bills.length || bills.length > 60) throw invalid('请至少填一个月的账单')
    const rows = bills.map(bill => {
      const { month, units = null, cents } = fields(bill, ['month', 'units', 'cents'])
      const first = day(`${month as string}-01`)
      if (kind !== 'phone' && !units) throw invalid('账单要同时有用量和金额')
      return readingInput({ kind, type: 'bill', fromDate: first, date: monthEnd(first.slice(0, 7)), units, cents }, this.clock())
    })
    await retryWrite(() => this.db.$transaction(rows.map(data => this.db.utilityReading.upsert({
      where: { kind_type_date: { kind: data.kind, type: data.type, date: data.date } }, create: data, update: data,
    }))))
    return this.view()
  }

  async deleteReading(id: string) {
    if (!(await retryWrite(() => this.db.utilityReading.deleteMany({ where: { id } }))).count) throw new NotFoundException()
    return this.view()
  }
}
