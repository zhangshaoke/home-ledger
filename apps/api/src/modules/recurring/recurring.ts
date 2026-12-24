import { BadRequestException, NotFoundException } from '@nestjs/common'
import type { Recurring, RecurringInput, UpcomingItem } from '@ledger/shared'
import { retryWrite } from '../../database'
import type { PrismaClient, RecurringCharge } from '../../generated/client'
import { addDays, localClock, monthDay, nextCycle } from '../../jobs/calendar'
import { hiddenNames } from '../hidden/hidden'
import type { UpcomingSource } from '../../ports'

export type Repayment = {
  id: string; name: string; repaymentDay: number
  cnyCents: number | null; originalCurrency: string | null; originalCents: number | null
}
export type RepaymentSource = (date: string) => Promise<Repayment[]>

const view = ({ id, name, accountId, categoryId, amountCents, currency, cycle, nextDate }: RecurringCharge): Recurring => ({
  id, name, accountId, categoryId, amountCents: Number(amountCents), currency, cycle: cycle as Recurring['cycle'], nextDate,
})

function input(value: unknown, previous?: Recurring): RecurringInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Invalid recurring charge')
  const fields = ['name', 'accountId', 'categoryId', 'amountCents', 'currency', 'cycle', 'nextDate']
  if (Object.keys(value).some(key => !fields.includes(key))) throw new BadRequestException('Unknown recurring field')
  const { name, accountId = null, categoryId = null, amountCents, currency, cycle, nextDate } = {
    ...previous, ...value,
  } as RecurringInput
  const validReference = (id: unknown) => id === null || typeof id === 'string' && id.length > 0 && id.length <= 128
  if (typeof name !== 'string' || !name.trim() || name.length > 128 ||
      !validReference(accountId) || !validReference(categoryId) ||
      !Number.isSafeInteger(amountCents) || amountCents <= 0 ||
      typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) ||
      (cycle !== 'monthly' && cycle !== 'yearly') ||
      typeof nextDate !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(nextDate) ||
      nextDate !== monthDay(nextDate.slice(0, 7), Number(nextDate.slice(8)))) {
    throw new BadRequestException('Invalid recurring charge')
  }
  return { name: name.trim(), accountId, categoryId, amountCents, currency, cycle, nextDate }
}

export function bringForward(row: Pick<RecurringCharge, 'nextDate' | 'cycle' | 'anchorDay'>, date: string) {
  let next = row.nextDate
  while (next < date) next = nextCycle(next, row.cycle, row.anchorDay)
  return next
}

export class RecurringCharges implements UpcomingSource {
  constructor(private readonly db: PrismaClient, private readonly repayments: RepaymentSource = async () => [],
    private readonly expected?: UpcomingSource) {}

  async list() {
    const [rows, nameIsHidden] = await Promise.all([
      this.db.recurringCharge.findMany({ orderBy: [{ nextDate: 'asc' }, { id: 'asc' }] }), hiddenNames(this.db),
    ])
    return rows.filter(row => !nameIsHidden(row.name)).map(view)
  }

  async create(body: unknown) {
    const data = input(body)
    return view(await retryWrite(() => this.db.recurringCharge.create({
      data: { ...data, anchorDay: Number(data.nextDate.slice(8)) },
    })))
  }

  async update(id: string, body: unknown) {
    return retryWrite(() => this.db.$transaction(async tx => {
      const row = await tx.recurringCharge.findUnique({ where: { id } })
      if (!row) throw new NotFoundException()
      const data = input(body, view(row))
      const anchorDay = data.nextDate !== row.nextDate ? Number(data.nextDate.slice(8)) : row.anchorDay
      return view(await tx.recurringCharge.update({ where: { id }, data: { ...data, anchorDay } }))
    }))
  }

  async delete(id: string) {
    if (!(await retryWrite(() => this.db.recurringCharge.deleteMany({ where: { id } }))).count) throw new NotFoundException()
  }

  async advance(date = localClock().date) {
    const rows = await this.db.recurringCharge.findMany({ where: { nextDate: { lt: date } } })
    for (const row of rows) {
      const { id, nextDate, anchorDay, cycle } = row
      await retryWrite(() => this.db.recurringCharge.updateMany({
        where: { id, nextDate, anchorDay, cycle }, data: { nextDate: bringForward(row, date) },
      }))
    }
  }

  async next(from: string, days: number): Promise<UpcomingItem[]> {
    if (!Number.isSafeInteger(days) || days < 1) return []
    const end = addDays(from, days - 1)
    const items: UpcomingItem[] = []
    const rows = await this.db.recurringCharge.findMany({ where: { nextDate: { lte: end } } })
    const nameIsHidden = await hiddenNames(this.db)
    for (const row of rows) {
      if (nameIsHidden(row.name)) continue
      const foreign = row.currency !== 'CNY'
      const bill = foreign && row.accountId ? await this.db.transaction.findFirst({
        where: {
          originalCurrency: row.currency, originalAmountCents: { in: [row.amountCents, -row.amountCents] },
          currency: 'CNY',
          kind: 'expense', mergedIntoId: null, state: 'posted', effectiveAt: { gte: addDays(from, -62), lt: addDays(from, 1) },
          postings: { some: { accountId: row.accountId } },
        },
        orderBy: [{ effectiveAt: 'desc' }, { id: 'asc' }], select: { amountCents: true },
      }) : null
      for (let date = bringForward(row, from); date <= end; date = nextCycle(date, row.cycle, row.anchorDay)) {
        items.push({
          id: `recurring:${row.id}:${date}`, title: row.name, date, detail: '定期支出', kind: 'recurring',
          cnyCents: foreign ? bill ? -Math.abs(Number(bill.amountCents)) : null : -Number(row.amountCents),
          approximate: Boolean(bill), originalCurrency: foreign ? row.currency : null,
          originalCents: foreign ? -Number(row.amountCents) : null,
        })
      }
    }
    const cards = await this.repayments(from)
    for (let month = from.slice(0, 7); month <= end.slice(0, 7); month = monthDay(month, 1, 1).slice(0, 7)) {
      const inRange = (date: string) => from <= date && date <= end
      const statement = monthDay(month, 1)
      if (inRange(statement)) items.push({
        id: `statement:${statement}`, date: statement, title: '导入上月账单', detail: '月度账单提醒',
        kind: 'reminder', cnyCents: null, approximate: false, originalCurrency: null, originalCents: null,
      })
      for (const card of cards) {
        const date = monthDay(month, card.repaymentDay)
        if (inRange(date)) items.push({
          id: `repayment:${card.id}:${date}`, date, title: card.name, detail: '信用卡还款', kind: 'repayment',
          cnyCents: card.cnyCents === null ? null : -Math.abs(card.cnyCents),
          approximate: card.cnyCents !== null, originalCurrency: card.originalCurrency,
          originalCents: card.originalCents === null ? null : -Math.abs(card.originalCents),
        })
      }
    }
    items.push(...await this.expected?.next(from, days) ?? [])
    return items.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  }
}
