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

/**
 * Takes out the rows that another format of the same account covers. On a day that the other file covers completely, no row is
 * booked. On any other of its days each row looks for its equal in the books, and is booked if there is none.
 * A bill can have rows of several cards. If one of the two formats does not print the card, the owner has named one for all of them,
 * so a row can have its equal on another card: it is asked, never booked twice and never left out.
 * Rows that are in the books under their own id are left alone. Call it before the rows are stored.
 */
export async function withholdCovered(db: Prisma.TransactionClient, statement: Statement, earlier: Earlier[], ids: Map<BillRow, string>): Promise<{ rows: BillRow[]; overlap?: Overlap }> {
  const { provider, rows } = statement
  if (!provider) return { rows }
  const spans = earlier.filter(item => item.source === provider.source && item.provider !== provider.id).flatMap(item => item.spans)
  if (!spans.length) return { rows }
  const byPosting = provider.spans.every(span => span.by === 'posted')
  const credit = provider.source.endsWith('_credit')
  const own = new Set(ids.values())
  const first = rows.map(row => row.date.slice(0, 10)).sort()[0]
  const stored = await db.$queryRaw<{ id: string; payload: string }[]>`
    SELECT r.id, o.payload FROM source_records r JOIN observations o ON o.sourceRecordId = r.id
    WHERE r.source = ${provider.source} AND substr(json_extract(o.payload, '$.date'), 1, 10) >= ${first} ORDER BY o.id`
  const currencyOf = (row: BillRow) => row.card?.currency ?? 'CNY'
  const key = (row: BillRow) => JSON.stringify([row.date.slice(0, 10), row.direction, row.cents, currencyOf(row)])
  // All cards of this bank are one account, and its mail prints none for a repayment.
  const joint = provider.source === oneBill.source
  const unprinted = (row: BillRow) => !row.method || row.origin?.asked === true
  const sameCard = (a: BillRow, b: BillRow) => a.method === b.method || joint && (unprinted(a) || unprinted(b))
  const known = new Map<string, { row: BillRow; unclear: boolean; sameFormat: boolean }>()
  for (const { id, payload } of stored) {
    const row = JSON.parse(payload) as BillRow
    // The mail of a day is no other format of the bill. The bill confirms it.
    if (row.card?.daily) continue
    const item = known.get(id) ?? { row, unclear: false, sameFormat: false }
    known.set(id, item)
    item.unclear ||= row.unclear === true
    item.sameFormat ||= (row.origin?.provider ?? storedFormat(provider.source)) === provider.id
  }
  const free = new Map<string, BillRow[]>()
  for (const [id, { row, sameFormat }] of known) {
    if (own.has(id) || sameFormat) continue
    free.set(key(row), [...free.get(key(row)) ?? [], row])
  }
  const overlap: Overlap = { rows: 0, unmatched: 0, unclear: 0 }
  const unclear = new Set<BillRow>()
  const open = rows.flatMap(row => {
    const stored = known.get(ids.get(row)!)
    if (stored) {
      // The same row in another file. What was unclear stays so.
      if (stored.unclear) unclear.add(row)
      return []
    }
    const covered = Math.max(0, ...spans.filter(span => (joint || span.account === row.method) && span.currency === currencyOf(row)).map(span => cover(span, row, byPosting, credit)))
    return [{ row, covered, found: undefined as 'same' | 'unclear' | 'other card' | undefined }]
  })
  for (const wanted of ['same', 'unclear', 'other card'] as const) for (const item of open) {
    const { row } = item
    if (item.found) continue
    const equal = free.get(key(row)) ?? []
    const at = equal.findIndex(booked => wanted === 'other card' ? credit && !sameCard(row, booked) && (unprinted(row) || unprinted(booked))
      : item.covered > 0 && sameCard(row, booked) && relation(provider.source, row, booked) === wanted)
    if (at < 0) continue
    equal.splice(at, 1)
    item.found = wanted
  }
  const withheld = new Set<BillRow>()
  for (const { row, covered, found } of open) {
    if (found === 'same' || covered === 2 && found !== 'other card') {
      withheld.add(row)
      overlap.rows++
      if (!found) overlap.unmatched++
    } else if (found) {
      unclear.add(row)
      overlap.unclear++
    }
  }
  return {
    rows: rows.flatMap(row => withheld.has(row) ? [] : unclear.has(row) ? { ...row, unclear: true } : row),
    ...((overlap.rows || overlap.unclear) && { overlap }),
  }
}
