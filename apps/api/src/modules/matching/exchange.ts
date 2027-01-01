import type { Prisma } from '../../generated/client'
import { rebuildRows } from '../../ingest/ledger'
import { isWallet } from '../../ingest/login-accounts'
import { accountContradicted, bookedKind, cardTransfer, exchangeContradicted } from '../../ingest/providers/booking'
import { debitSources, isShop } from '../../ingest/providers/index'
import { booking, complementary, type Event, type Graph, link, outsideReason, pairKey, transitId, unknownReason } from './candidates'
import { couldPay, isLive, reasonOf } from './shops'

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

/** bank: the row as its file says it, as if nobody had called it an exchange. */
type Exchanged = { id: string; otherId: string; accountId: string; cents: bigint; currency: string; day: number; bank: Event }
/** The rows that the owner called one side of an exchange, with what each did to its own account. No other row joins them unasked. */
export async function exchangedRows(tx: Prisma.TransactionClient) {
  const result = new Map<string, Exchanged>()
  const others = new Map((await tx.ownerCorrection.findMany({ where: { field: exchangeField } })).map(item => [item.eventId, item.value]))
  if (!others.size) return result
  const rows = new Map((await tx.transaction.findMany({ where: { id: { in: [...others.keys()] } }, include: details })).map(row => [row.id, row]))
  for (const [id, row] of rows) {
    const leg = ownLeg(row)
    const otherId = others.get(id)!
    if (leg && rows.has(otherId)) result.set(id, { id, otherId, accountId: leg.accountId, cents: leg.amountCents, currency: leg.currency, day: dayOf(leg.effectiveAt),
      bank: { ...row, source: row.sourceRecord!.source, kind: leg.amountCents < 0n ? 'expense' : 'income', reason: null, postings: [leg] } })
  }
  return result
}

/** Whether a wallet moved the same money on the same account, which the bank books up to three days later, or a shop says or allows it. */
const isSameMoney = (row: Event, side: Exchanged) => isShop(row.source) ? row.amountCents === side.bank.amountCents && couldPay(row, side.bank) :
  row.postings.some(leg => leg.accountId === side.accountId && leg.amountCents === side.cents && leg.currency === side.currency && side.day - dayOf(leg.effectiveAt) >= 0 && side.day - dayOf(leg.effectiveAt) <= window)

/** What the owner can join by hand, whatever the two rows say. Returns the rows of wallets and shops that speak against an exchange. */
export function linkExchanged(events: Map<string, Event>, sides: Map<string, Exchanged>, graph: Graph) {
  const against = new Map<string, string[]>()
  if (!sides.size) return against
  for (const row of events.values()) {
    if (!row.sourceRecordId || !(isWallet(row.source) ? row.state === 'posted' : isShop(row.source) && isLive(row))) continue
    for (const side of sides.values()) {
      const bank = events.get(side.id)
      if (!bank || !isSameMoney(row, side)) continue
      against.set(row.id, [...against.get(row.id) ?? [], side.id])
      const id = pairKey(row.id, side.id)
      if (graph.get(row.id)?.some(pair => pair.id === id)) continue
      link(graph, isShop(row.source) ? { id, winner: bank, loser: row, shop: true } : { id, winner: row, loser: bank, transfer: row.kind === 'transfer' ? complementary(row, bank) : undefined, booked: booking(row, bank) })
    }
  }
  return against
}

/** Takes the questions off, so that all pairs are found as if there were none. Returns the rows that had one. */
export async function withdrawDoubts(tx: Prisma.TransactionClient) {
  const rows = await tx.transaction.findMany({ where: { reason: { in: [accountContradicted, exchangeContradicted] } }, include: { postings: true } })
  const outside = new Set((await tx.ownerCorrection.findMany({ where: { field: 'counterpart', eventId: { in: rows.map(row => row.id) } } })).map(item => item.eventId))
  for (const row of rows) await tx.transaction.update({ where: { id: row.id }, data: { reason: outside.has(row.id) ? outsideReason : reasonOf(row) } })
  return new Set(rows.map(row => row.id))
}

/** The exchanges that a row speaks against, the closest first, with the file that brought it. */
async function doubtOf(tx: Prisma.TransactionClient, id: string, sides: Map<string, Exchanged>) {
  const row = await tx.transaction.findUniqueOrThrow({ where: { id }, include: { postings: true, sourceRecord: { select: { source: true } } } })
  const event = { ...row, source: row.sourceRecord!.source }
  const kept = new Set((await tx.matchDecision.findMany({ where: { OR: [{ winnerId: id }, { loserId: id }], status: 'undone' }, select: { id: true } })).map(item => item.id))
  const gap = (side: Exchanged) => Math.abs(side.day - dayOf(row.effectiveAt))
  return [...sides.values()].filter(side => !kept.has(pairKey(id, side.id)) && isSameMoney(event, side)).sort((a, b) => gap(a) - gap(b) || a.id.localeCompare(b.id))
}

/** The file that brought a row. */
export async function firstFile(tx: Prisma.TransactionClient, id: string) {
  const first = await tx.observation.findFirst({ where: { sourceRecord: { transaction: { id } } }, orderBy: [{ batch: { createdAt: 'asc' } }, { id: 'asc' }], select: { batch: { select: { filename: true } } } })
  return first?.batch.filename ?? null
}

/** For the questions: the row of the bank, whether the other one names its card, the file that speaks against the answer, and whether the owner has hidden one side. */
export async function exchangeDoubts(tx: Prisma.TransactionClient, ids: string[], hidden: Set<string>) {
  const result = new Map<string, { file: string | null; hidden: boolean; bankId: string; card: boolean }>()
  if (!ids.length) return result
  const sides = await exchangedRows(tx)
  for (const id of ids) {
    const [side] = await doubtOf(tx, id, sides)
    if (!side) continue
    const card = await tx.posting.count({ where: { transactionId: id, accountId: side.accountId } }) > 0
    result.set(id, { file: await firstFile(tx, id), hidden: hidden.has(side.id) || hidden.has(side.otherId), bankId: side.id, card })
  }
  return result
}

/** The exchange and the payment are two things. That is lasting, like what the owner took apart. */
export async function keepExchange(tx: Prisma.TransactionClient, id: string) {
  const sides = await doubtOf(tx, id, await exchangedRows(tx))
  const { sourceRecord } = await tx.transaction.findUniqueOrThrow({ where: { id }, select: { sourceRecord: { select: { source: true } } } })
  for (const side of sides) {
    // The payment of a wallet or a bank comes first, and what a shop lists second.
    const [winnerId, loserId] = isShop(sourceRecord?.source) ? [side.id, id] : [id, side.id]
    const data = { winnerId, loserId, status: 'undone', patch: null }
    await tx.matchDecision.upsert({ where: { id: pairKey(winnerId, loserId) }, update: data, create: { id: pairKey(winnerId, loserId), ...data } })
  }
  return [id, ...sides.map(side => side.id)]
}

/** The yes about an exchange no longer counts: both rows are again what their files say. Returns them. */
export async function dropExchange(tx: Prisma.TransactionClient, ids: string[]) {
  const both = new Set<string>()
  for (const { eventId, value } of await tx.ownerCorrection.findMany({ where: { field: exchangeField, eventId: { in: ids } } })) both.add(eventId).add(value)
  if (!both.size) return []
  await tx.ownerCorrection.deleteMany({ where: { field: exchangeField, eventId: { in: [...both] } } })
  return [...new Set([...both, ...await rebuildRows(tx, [...both])])]
}
