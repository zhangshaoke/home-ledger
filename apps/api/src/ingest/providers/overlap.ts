import type { Prisma } from '../../generated/client'
import { merchant, sameMerchant } from '../../modules/matching/names'
import type { BillRow, Statement } from '../parser'
import { hadBalance } from '../parsers/debit'
import { isDebit, oneBill, storedFormat } from './index'
import { addDays } from './values'

/** The days of one account in one file. The days from wholeFrom to wholeTo are complete, the others perhaps not. */
export interface Span {
  account: string
  currency: string
  /** Which day of a row it counts: the day a card bill books it, or the day of the payment. */
  by: 'posted' | 'paid'
  from: string
  to: string
  wholeFrom: string
  wholeTo: string
}
/** Rows of a file whose payments another format of the same account has in the books. */
export interface Overlap {
  /** not booked again */
  rows: number
  /** of these, the ones without an equal row in the books */
  unmatched: number
  /** booked nowhere until the owner says whether they are the same */
  unclear: number
}
export type Earlier = { source: string; provider: string; spans: Span[] }

/** A bill books a payment within this many days. */
const postingDays = 7

function cover(span: Span, row: BillRow, byPosting: boolean, credit: boolean) {
  // A bill counts by the day of the booking. If one of the two formats does not print it, their edges are not the same.
  const posted = byPosting && span.by === 'posted'
  const day = posted ? row.card!.postedAt : row.date.slice(0, 10)
  const margin = credit && !posted ? postingDays : 0
  if (day >= addDays(span.wholeFrom, margin) && day <= addDays(span.wholeTo, -margin)) return 2
  return day >= addDays(span.from, -margin) && day <= addDays(span.to, margin) ? 1 : 0
}

const nameOf = (row: BillRow) => merchant(row.counterparty || row.description)
/** An older debit row has no balance, but its id proves one. */
const sameBalance = (source: string, a: BillRow, b: BillRow) => a.balance !== undefined && b.balance !== undefined ? a.balance === b.balance
  : !isDebit(source) || a.balance === undefined && b.balance === undefined ? undefined
    : a.balance === undefined ? hadBalance(source, a, b.balance!) : hadBalance(source, b, a.balance)
function relation(source: string, a: BillRow, b: BillRow) {
  const proven = sameBalance(source, a, b)
  if (proven !== undefined) return proven ? 'same' : 'other'
  return sameMerchant(nameOf(a), nameOf(b)) ? 'same' : 'unclear'
}

const currencyOf = (row: BillRow) => row.card?.currency ?? 'CNY'
const isCard = (source: string) => source.endsWith('_credit')
/** All cards of this bank are one account, and its mail prints none for a repayment. */
const joint = (source: string) => source === oneBill.source
const unprinted = (row: BillRow) => !row.method || row.origin?.asked === true
const printedCard = (row: BillRow) => unprinted(row) ? null : row.method.slice(-4)
const sameCard = (source: string, a: BillRow, b: BillRow) => a.method === b.method || joint(source) && (unprinted(a) || unprinted(b))
const ofAccount = (source: string, row: BillRow) => (span: Span) => (joint(source) || span.account === row.method) && span.currency === currencyOf(row)
const key = (row: BillRow) => JSON.stringify([row.date.slice(0, 10), row.direction, row.cents, currencyOf(row)])
type Booked = { row: BillRow; unclear: boolean; sameFormat: boolean }

/** The rows of the same bank in the books from the first day of these, by their record. */
async function bookedRows(db: Prisma.TransactionClient, provider: NonNullable<Statement['provider']>, rows: BillRow[]) {
  const first = rows.map(row => row.date.slice(0, 10)).sort()[0]
  const stored = await db.$queryRaw<{ id: string; payload: string }[]>`
    SELECT r.id, o.payload FROM source_records r JOIN observations o ON o.sourceRecordId = r.id
    WHERE r.source = ${provider.source} AND substr(json_extract(o.payload, '$.date'), 1, 10) >= ${first} ORDER BY o.id`
  const known = new Map<string, Booked>()
  for (const { id, payload } of stored) {
    const row = JSON.parse(payload) as BillRow
    // The mail of a day is no other format of the bill. The bill confirms it.
    if (row.card?.daily) continue
    const item = known.get(id) ?? { row, unclear: false, sameFormat: false }
    known.set(id, item)
    item.unclear ||= row.unclear === true
    item.sameFormat ||= (row.origin?.provider ?? storedFormat(provider.source)) === provider.id
  }
  return known
}

type Found = 'same' | 'unclear' | 'other card'
/**
 * The booked row of another format for each of these rows that has one. Each is used once, and a proven pair comes first.
 * A bill can have rows of several cards. If one of the two formats does not print the card, the owner has named one for all of them,
 * so a row can have its equal on another card. Rows outside of near look only for that.
 */
function pairUp(source: string, rows: BillRow[], known: Map<string, Booked>, own: Set<string>, near: (row: BillRow) => boolean) {
  const free = new Map<string, { id: string; row: BillRow }[]>()
  for (const [id, { row, sameFormat }] of known) {
    if (own.has(id) || sameFormat) continue
    free.set(key(row), [...free.get(key(row)) ?? [], { id, row }])
  }
  // Of equal rows, the one with a question is the one too many.
  for (const equal of free.values()) equal.sort((a, b) => Number(known.get(a.id)!.unclear) - Number(known.get(b.id)!.unclear))
  const found = new Map<BillRow, { id: string; as: Found }>()
  for (const as of ['same', 'unclear', 'other card'] as const) for (const row of rows) {
    if (found.has(row)) continue
    const equal = free.get(key(row)) ?? []
    const at = equal.findIndex(({ row: booked }) => as === 'other card' ? isCard(source) && !sameCard(source, row, booked) && (unprinted(row) || unprinted(booked))
      : near(row) && sameCard(source, row, booked) && relation(source, row, booked) === as)
    if (at >= 0) found.set(row, { id: equal.splice(at, 1)[0].id, as })
  }
  return { found, left: [...free.values()].flat() }
}

/**
 * Takes out the rows that another format of the same account covers. On a day that the other file covers completely, no row is
 * booked. On any other of its days each row looks for its equal in the books, and is booked if there is none.
 * A row whose equal is on another card is asked, never booked twice and never left out.
 * Rows that are in the books under their own id are left alone. Call it before the rows are stored.
 */
export async function withholdCovered(db: Prisma.TransactionClient, statement: Statement, earlier: Earlier[], ids: Map<BillRow, string>): Promise<{ rows: BillRow[]; overlap?: Overlap }> {
  const { provider, rows } = statement
  if (!provider) return { rows }
  const spans = earlier.filter(item => item.source === provider.source && item.provider !== provider.id).flatMap(item => item.spans)
  if (!spans.length) return { rows }
  const byPosting = provider.spans.every(span => span.by === 'posted')
  const credit = isCard(provider.source)
  const known = await bookedRows(db, provider, rows)
  const overlap: Overlap = { rows: 0, unmatched: 0, unclear: 0 }
  const unclear = new Set<BillRow>()
  const open = rows.flatMap(row => {
    const stored = known.get(ids.get(row)!)
    if (stored) {
      // The same row in another file. What was unclear stays so.
      if (stored.unclear) unclear.add(row)
      return []
    }
    const covered = Math.max(0, ...spans.filter(ofAccount(provider.source, row)).map(span => cover(span, row, byPosting, credit)))
    return [{ row, covered }]
  })
  const near = new Set(open.flatMap(item => item.covered ? [item.row] : []))
  const { found } = pairUp(provider.source, open.map(item => item.row), known, new Set(ids.values()), row => near.has(row))
  const withheld = new Set<BillRow>()
  for (const { row, covered } of open) {
    const as = found.get(row)?.as
    if (as === 'same' || covered === 2 && as !== 'other card') {
      withheld.add(row)
      overlap.rows++
      if (!as) overlap.unmatched++
    } else if (as) {
      unclear.add(row)
      overlap.unclear++
    }
  }
  return {
    rows: rows.flatMap(row => withheld.has(row) ? [] : unclear.has(row) ? { ...row, unclear: true } : row),
    ...((overlap.rows || overlap.unclear) && { overlap }),
  }
}

/** What has to happen so that the days a file covers completely are booked from it, and not from another format. */
export interface Exchange {
  /**
   * a row of the file, and the record of another format with the same payment. asked: the row was booked with a question.
   * card: what the file prints, if the other format has the payment on another card.
   */
  pairs: { row: BillRow; from: string; asked: boolean; card: string | null }[]
  added: BillRow[]
  /** added with a question, because its equal is on a card that this file says nothing about */
  questions: BillRow[]
  /** booked with a question that has no second side any more */
  settled: BillRow[]
  /** records of the other format that the file does not have */
  removed: string[]
  /** of these, the ones booked with a question whose other payment is a row of the file that is in the books already, with the card as above */
  repeated: Map<string, string | null>
}
export async function exchangeFor(db: Prisma.TransactionClient, statement: Statement, earlier: Earlier[], ids: Map<BillRow, string>): Promise<Exchange> {
  const { rows } = statement
  const provider = statement.provider!
  const credit = isCard(provider.source)
  const posted = earlier.every(item => item.source !== provider.source || item.provider === provider.id || item.spans.every(span => span.by === 'posted'))
  const whole = (row: BillRow) => provider.spans.filter(ofAccount(provider.source, row)).some(span => cover(span, row, posted, credit) === 2)
  const known = await bookedRows(db, provider, rows)
  const asked = (row: BillRow) => known.get(ids.get(row)!)?.unclear === true
  const open = rows.filter(row => !known.has(ids.get(row)!) || asked(row))
  const { found, left } = pairUp(provider.source, open, known, new Set(ids.values()), () => true)
  // A pair is taken as a whole, also when only one of its two days is complete. An equal on another card counts as the pair only if
  // the file has all payments of that card on the day, because then the other row cannot stay. Otherwise it is still a question.
  const pairs = open.flatMap(row => {
    const pair = found.get(row)
    if (!pair || !whole(known.get(pair.id)!.row) && (pair.as === 'other card' || !whole(row))) return []
    return [{ row, from: pair.id, asked: asked(row), card: pair.as === 'other card' ? printedCard(row) : null }]
  })
  const alone = open.filter(row => !found.has(row) && whole(row))
  const paired = new Set(pairs.map(pair => pair.row))
  const questions = open.filter(row => found.get(row)?.as === 'other card' && !paired.has(row) && !asked(row) && whole(row))
  const removed = left.filter(item => whole(item.row))
  const stored = rows.filter(row => known.has(ids.get(row)!) && !asked(row))
  const repeated = new Map<string, string | null>()
  for (const { id, row } of removed) {
    if (!known.get(id)!.unclear) continue
    const at = stored.findIndex(other => key(other) === key(row) &&
      (sameCard(provider.source, other, row) ? relation(provider.source, other, row) !== 'other' : credit && (unprinted(other) || unprinted(row))))
    if (at < 0) continue
    const [other] = stored.splice(at, 1)
    repeated.set(id, sameCard(provider.source, other, row) ? null : printedCard(other))
  }
  return { pairs, added: alone.filter(row => !asked(row)), questions, settled: alone.filter(asked), removed: removed.map(item => item.id), repeated }
}
