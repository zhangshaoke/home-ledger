import type { Prisma } from '../../generated/client'
import { bookedKind, cardTransfer } from '../../ingest/providers/booking'
import { debitSources } from '../../ingest/providers/index'
import { pairKey, transitId, unknownReason } from './candidates'

/** Two rows that can be one exchange between two own accounts. Only the owner knows, so it is a question and never decided here. */
export const possibleExchange = 'possible_exchange'
export const exchangeField = 'exchange'
/** Followed by the other row, because the next partner can be the right one. */
const refusedField = 'no_exchange:'
const named = /购汇|结汇|售汇/
const window = 3
const dayOf = (at: string) => Date.parse(at.slice(0, 10)) / 86_400_000

const details = {
  sourceRecord: { select: { source: true } }, postings: { include: { account: true } },
} satisfies Prisma.TransactionInclude
type Row = Prisma.TransactionGetPayload<{ include: typeof details }>
/** The leg of the account that the statement is about. After a yes the other account has a leg in this currency too, but is kept in another one. */
const ownLeg = (row: Row) => row.postings.find(leg => leg.accountId !== transitId && leg.currency === row.currency && leg.account.currency === row.currency)

/** Pairs in two currencies, opposite directions and at most three days apart, if neither row has a second partner. Money out comes first. */
export async function exchanges(tx: Prisma.TransactionClient, hidden: Set<string>) {
  if (!await tx.account.count({ where: { currency: { not: 'CNY' } } })) return []
  const merged = new Set((await tx.matchDecision.findMany({ where: { status: { not: 'undone' } }, select: { winnerId: true } })).map(item => item.winnerId))
  const refused = new Set((await tx.ownerCorrection.findMany({ where: { field: { startsWith: refusedField } } })).map(item => pairKey(item.eventId, item.value)))
  const rows = (await tx.transaction.findMany({
    where: { state: 'posted', mergedIntoId: null, parentId: null, sourceRecord: { source: { in: debitSources } },
      OR: [{ kind: { in: ['income', 'expense'] }, reason: null }, { kind: 'transfer', reason: unknownReason }] },
    include: details, orderBy: [{ effectiveAt: 'asc' }, { id: 'asc' }],
  })).flatMap(row => {
    const leg = ownLeg(row)
    if (!leg || merged.has(row.id)) return []
    const kind = bookedKind({ ...row, source: row.sourceRecord!.source, out: leg.amountCents < 0n })
    const exchange = row.kind === 'transfer' && named.test(row.description)
    return exchange || ['person', 'self', 'other'].includes(kind) && (kind !== 'other' || row.category === null) ? [{ row, leg, exchange, moved: exchange || kind !== 'other', day: dayOf(row.effectiveAt) }] : []
  })
  const into = rows.filter(({ leg }) => leg.amountCents > 0n)
  const pairs = rows.filter(({ leg }) => leg.amountCents < 0n).flatMap(out => into.filter(other =>
    other.leg.currency !== out.leg.currency && Math.abs(other.day - out.day) <= window &&
    // A row that says nothing is only taken beside one that says it is an exchange.
    (out.exchange || other.exchange || out.moved && other.moved) && !refused.has(pairKey(out.row.id, other.row.id))).map(other => ({ out, into: other })))
  const partners = new Map<Row, number>()
  for (const { out, into } of pairs) for (const { row } of [out, into]) partners.set(row, (partners.get(row) ?? 0) + 1)
  return pairs.filter(({ out, into }) => partners.get(out.row) === 1 && partners.get(into.row) === 1 &&
    // Two open transfers are two questions already.
    (out.row.kind !== 'transfer' || into.row.kind !== 'transfer') && !hidden.has(out.row.id) && !hidden.has(into.row.id))
    .map(({ out, into }) => ({ key: pairKey(out.row.id, into.row.id), sides: [out, into].map(({ row, leg }) => ({ row, leg })) }))
}

export async function answerExchange(tx: Prisma.TransactionClient, [a, b]: string[], yes: boolean) {
  for (const [eventId, value] of yes ? [[a, b], [b, a]] : [[a, b]]) {
    const field = yes ? exchangeField : refusedField + value
    await tx.ownerCorrection.upsert({ where: { eventId_field: { eventId, field } }, update: { value }, create: { eventId, field, value } })
  }
  return [a, b]
}

/** After a yes: the row is a transfer to or from the account of the other row, in its own amount. */
export async function applyExchange(tx: Prisma.TransactionClient, id: string, otherId: string) {
  const [row, other] = await Promise.all([id, otherId].map(id => tx.transaction.findUnique({ where: { id }, include: details })))
  const [leg, away] = [row && ownLeg(row), other && ownLeg(other)]
  if (!row || !leg || !away) return
  const open = row.postings.find(item => item.accountId === transitId)
  if (open) await tx.posting.update({ where: { id: open.id }, data: { accountId: away.accountId } })
  else if (row.postings.length === 1) await tx.posting.create({ data: {
    id: `correction:${row.id}:exchange`, transactionId: row.id, accountId: away.accountId, amountCents: -leg.amountCents, currency: leg.currency, effectiveAt: leg.effectiveAt,
  } })
  await tx.transaction.update({ where: { id: row.id }, data: { kind: 'transfer', state: 'posted', reason: null, category: cardTransfer } })
}
