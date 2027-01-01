import type { Prisma } from '../generated/client'
import { payee } from '../modules/categories/person-name'
import { merchant, sameMerchant } from '../modules/matching/names'
import type { BillRow } from './parser'
import { oneBill } from './providers/index'

/** No statement confirms this row of the daily card mail, although the statement of its days is there. */
export const unconfirmedReason = 'unconfirmed_daily_row'

const dayMs = 86_400_000
const day = (date: string) => Math.floor(Date.parse(date.slice(0, 10)) / dayMs)
/** The bank books a payment within this many days. Later only if the merchant is the same. */
const usualDelay = 3
const longestDelay = 10
/** A statement that closes this many days after the payment has to contain it. */
const graceDays = 5
const longestMonth = 31

export type CardItem = {
  id: string
  row: BillRow
  exportedAt: string | null
  /** the transaction that shows this record now */
  txId?: string
  confirmedById: string | null
  previousParent: string | null
  unconfirmed?: boolean
  /** the row of the daily mail that this statement row confirms */
  mail?: BillRow
}

/** What a statement row does to the debt, in the words of the daily mail. */
export const cardKind = ({ role, type, direction }: BillRow) =>
  role === undefined ? type : direction === '支出' ? 'purchase' : /repayment$/.test(role) ? 'repayment' : 'refund'

type Edge = { daily: CardItem; statement: CardItem; cost: number[] }

/** How well a statement row fits a daily row. It is undefined when they cannot be the same payment. */
function fit(daily: CardItem, statement: CardItem): number[] | undefined {
  const [a, b] = [daily.row, statement.row]
  const [mail, booked] = [a.card!, b.card!]
  if (a.type !== cardKind(b)) return
  const settled = mail.currency === booked.currency && a.cents === b.cents
  // A payment abroad can be billed in yuan. The statement then prints what the shop charged next to it.
  const charged = booked.originalCents === a.cents && (booked.originalCurrency ?? mail.currency) === mail.currency
  // Equal numbers without a currency are a payment in yuan.
  const abroad = mail.currency !== 'CNY' && booked.currency === 'CNY' && !(booked.originalCents === b.cents && !booked.originalCurrency)
  const silent = booked.originalCents === undefined && (booked.originalCurrency ?? mail.currency) === mail.currency
  if (!settled && !(abroad && (charged || silent))) return
  const delay = day(b.date) - day(a.date)
  if (delay < -1 || delay > longestDelay || day(booked.postedAt) < day(a.date)) return
  const named = sameMerchant(merchant(payee(a.counterparty).name), merchant(payee(b.counterparty).name))
  if (!named && (delay > usualDelay || !settled && !charged)) return
  const sameCard = !a.method || !b.method || a.method === b.method
  // The statement can print another card of the same person.
  if (!sameCard && !named && settled) return
  // Without a trade date the statement repeats the day of booking, so an equal day says less than an equal name.
  const evidence = named && !delay ? 0 : !delay && booked.postedAt !== b.date.slice(0, 10) ? 1 : named ? 2 : 3
  return [Number(!sameCard), evidence, Math.abs(delay), settled ? 0 : charged ? 1 : 2]
}

/**
 * The statement row of every daily row that has one, whatever came first. As many rows as possible find a partner, the closest first.
 * With the most pairs, new rows never lower the number of payments, so no transaction ever has to go.
 */
function pair(dailies: CardItem[], statements: CardItem[]) {
  const byAmount = new Map<number, Set<CardItem>>()
  for (const item of statements) for (const cents of [item.row.cents, item.row.card!.originalCents]) {
    if (cents !== undefined) byAmount.set(cents, (byAmount.get(cents) ?? new Set()).add(item))
  }
  const silent = statements.filter(item => item.row.card!.originalCents === undefined)
  const compare = (a: Edge, b: Edge) => {
    const i = a.cost.findIndex((value, i) => value !== b.cost[i])
    return i < 0 ? a.daily.row.date.localeCompare(b.daily.row.date) || a.daily.id.localeCompare(b.daily.id) || a.statement.id.localeCompare(b.statement.id)
      : a.cost[i] - b.cost[i]
  }
  const edges = dailies.flatMap(daily => [...new Set([...byAmount.get(daily.row.cents) ?? [], ...daily.row.card!.currency === 'CNY' ? [] : silent])].flatMap(statement => {
    const cost = fit(daily, statement)
    return cost ? [{ daily, statement, cost }] : []
  })).sort(compare)
  const partner = new Map<CardItem, CardItem>()
  const taken = new Map<CardItem, CardItem>()
  const join = (daily: CardItem, statement: CardItem) => { partner.set(daily, statement); taken.set(statement, daily) }
  const options = new Map<CardItem, CardItem[]>()
  for (const { daily, statement } of edges) {
    options.set(daily, [...options.get(daily) ?? [], statement])
    if (!partner.has(daily) && !taken.has(statement)) join(daily, statement)
  }
  const place = (daily: CardItem, seen: Set<CardItem>): boolean => (options.get(daily) ?? []).some(statement => {
    if (seen.has(statement)) return false
    seen.add(statement)
    const other = taken.get(statement)
    if (other && !place(other, seen)) return false
    join(daily, statement)
    return true
  })
  for (const daily of options.keys()) if (!partner.has(daily)) place(daily, new Set())
  return partner
}

/**
 * Makes a row of the daily mail and the statement's row of the same payment one item with one transaction. The transaction
 * stays the same, and with it everything the owner did to it. The statement has the last word on what it says.
 */
export async function confirmDailies<T extends CardItem>(db: Prisma.TransactionClient, items: T[], changed: Set<string>) {
  const dailies = items.filter(item => item.row.card?.daily)
  if (!dailies.length) return items
  const statements = items.filter(item => !item.row.card?.daily)
  const partner = pair(dailies, statements)
  type Shown = Pick<CardItem, 'txId' | 'previousParent'>
  const before = new Map<string, Shown>(items.map(({ id, txId, previousParent }) => [id, { txId, previousParent }]))
  const after = new Map<string, Shown>()
  const moved = new Set<string>()
  const answered: string[] = []
  const former = new Map<string, CardItem>()
  for (const daily of dailies) {
    const target = partner.get(daily) ?? daily
    const shown = before.get(daily.confirmedById ?? daily.id)!
    // A transaction that began with the daily mail follows that row. One that began with the statement stays with it.
    if (shown.txId && (!daily.confirmedById || shown.txId === daily.id)) {
      after.set(target.id, shown)
      moved.add(shown.txId)
    }
    if (daily.confirmedById) former.set(daily.confirmedById, target)
    const confirmedById = target === daily ? null : target.id
    if (confirmedById === daily.confirmedById) continue
    if (!daily.confirmedById && shown.txId) answered.push(shown.txId)
    // The row that loses its partner also loses its time.
    changed.add(target.id).add(daily.confirmedById ?? target.id)
    await db.sourceRecord.update({ where: { id: daily.id }, data: { confirmedById } })
  }
  const kept = statements.filter(({ txId }) => txId && !moved.has(txId))
  for (const { id } of kept) if (!after.has(id)) after.set(id, before.get(id)!)
  // A better pair can bring two transactions to one payment. Then an equal payment has none and takes the other one.
  for (const item of kept) {
    const shown = before.get(item.id)!
    if (after.get(item.id) === shown) continue
    const equal = [...statements, ...dailies].filter(other => [other.row.cents, other.row.card!.originalCents].includes(item.row.cents))
    const left = [...former.keys()].flatMap(id => statements.find(other => other.id === id) ?? [])
    const free = [former.get(item.id), ...equal.filter(other => other.row.method === item.row.method), ...equal, ...left]
      .find(other => other && !after.has(other.id) && !partner.has(other))
    if (!free) throw new Error('Two transactions for one card payment')
    after.set(free.id, shown)
  }
  const moves = [...after].filter(([id, { txId }]) => before.get(id)!.txId !== txId)
  for (const [, { txId }] of moves) await db.transaction.update({ where: { id: txId }, data: { sourceRecordId: null } })
  for (const [id, { txId }] of moves) await db.transaction.update({ where: { id: txId }, data: { sourceRecordId: id } })
  for (const item of items) {
    const shown = after.get(item.id)
    if (shown?.txId !== item.txId) changed.add(item.id)
    item.txId = shown?.txId
    item.previousParent = shown?.previousParent ?? null
  }
  // The owner's answer whether the payment was charged is not needed once the statement says so.
  await db.ownerCorrection.deleteMany({ where: { eventId: { in: answered }, field: 'state' } })
  for (const [{ row }, statement] of partner) {
    const { date } = row
    statement.mail = row
    // The statement prints no time.
    if (statement.row.date === date.slice(0, 10)) statement.row = { ...statement.row, date }
  }

  const closings = [...new Set(statements.flatMap(item => item.exportedAt ? [day(item.exportedAt)] : []))]
  const covered = (date: number) => closings.some(closing => date <= closing && date > closing - longestMonth)
  const open = dailies.filter(daily => !partner.has(daily))
  const marked = new Set((await db.transaction.findMany({
    where: { reason: unconfirmedReason, sourceRecord: { source: oneBill.source } }, select: { id: true },
  })).map(row => row.id))
  for (const daily of open) {
    const from = day(daily.row.date)
    daily.unconfirmed = Array.from({ length: graceDays + 1 }, (_, i) => from + i).every(covered)
    if (daily.unconfirmed !== marked.has(daily.txId ?? '')) changed.add(daily.id)
  }
  return [...statements, ...open]
}
