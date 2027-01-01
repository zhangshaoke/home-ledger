import type { Prisma } from '../../generated/client'
import { rebuildRows } from '../../ingest/ledger'
import { isWallet } from '../../ingest/login-accounts'
import { accountContradicted, bookedKind, otherField } from '../../ingest/providers/booking'
import { isCredit, isDebit, isShop } from '../../ingest/providers/index'
import { isCard } from '../categories/privacy'
import { candidates, type Event, outsideReason, paidThrough, pairKey, transitId, unknownReason } from './candidates'
import { exchangeField, firstFile } from './exchange'
import { isPaidBy } from './household'
import { merchant, sameMerchant } from './names'
import { compare, couldPay } from './shops'

const dayOf = (at: string) => Date.parse(at.slice(0, 10)) / 86_400_000
/** other: the visible row with the same money. accountId: where that one has it. winnerId, loserId: what the two are when they are joined. */
type Doubt = { other: Event; accountId: string; winnerId: string; loserId: string }

const only = (a: Event, b: Event) => [...new Set([...candidates([a, b]).values()].flat())].at(0)
const named = (wallet: Event, bank: Event) => paidThrough(bank) === wallet.source ||
  sameMerchant(merchant(wallet.counterparty || wallet.description), merchant(bank.counterparty || bank.description))

/** A row of a bank that has the other side of a transfer, without knowing that it is one. Either the owner chose its account, or it prints a person, which can be the owner. */
function otherSide(row: Event, other: Event): Omit<Doubt, 'other'> | undefined {
  const [leg, more] = other.postings
  const own = row.postings.find(item => item.accountId !== transitId && item.accountId !== row.chosen)
  if (!leg || more || !own || other.parentId || leg.accountId === own.accountId || leg.amountCents !== -own.amountCents || Math.abs(dayOf(leg.effectiveAt) - dayOf(own.effectiveAt)) > 3) return
  const kind = bookedKind({ ...other, out: leg.amountCents < 0n })
  if (leg.accountId === row.chosen ? ['person', 'self', 'other'].includes(kind) || kind === 'refund' && isCredit(other.source) : kind === 'self' || kind === 'person' && bookedKind({ ...row, out: own.amountCents < 0n }) === 'self') return { winnerId: row.id, loserId: other.id, accountId: leg.accountId }
}

/** Whether the two are one payment as far as their files say, leaving out the account that the owner chose. */
function sameMoney(row: Event, payment: Event[]): Omit<Doubt, 'other'> | undefined {
  const [other] = payment
  const without = (accountId: string): Event => ({ ...row, postings: row.postings.map(leg => leg.accountId === row.chosen ? { ...leg, accountId } : leg) })
  const pair = (winner: Event, loser: Event, accountId = '') => ({ winnerId: winner.id, loserId: loser.id, accountId })
  const own = new Set(row.postings.flatMap(leg => leg.accountId === row.chosen ? [] : [leg.accountId]))
  const away = other.postings.find(leg => leg.accountId !== transitId && !own.has(leg.accountId))?.accountId
  if (row.chosen === transitId) {
    // The row of a shop asks by itself.
    if (isShop(other.source)) return
    const found = only(other, { ...row, chosen: undefined, reason: unknownReason })
    return found ? pair(found.winner, found.loser, away) : isDebit(row.source) && isCard(other.source) && other.kind !== 'transfer' ? otherSide(row, other) : undefined
  }
  const bare = { ...row, postings: row.postings.filter(leg => leg.accountId !== row.chosen) }
  if (isShop(row.source)) return away && compare(bare, payment)?.named ? pair(other, row, away) : undefined
  if (isWallet(row.source)) {
    if (!away) return
    // An order with a chosen account asks by itself.
    if (isShop(other.source)) return !other.chosen && compare(other, [bare])?.named ? pair(row, other, away) : undefined
    if (!isCard(other.source)) return isPaidBy(row, other) ? pair(other, row, away) : undefined
    const found = only({ ...without(away), card: other.card }, other)
    return found && (found.move === 'likely' || named(row, other)) ? pair(found.winner, found.loser, away) : undefined
  }
  if (isCard(other.source) && other.kind !== 'transfer') return otherSide(row, other)
  const open = { ...without(transitId), chosen: undefined, reason: unknownReason }
  if (isShop(other.source)) return couldPay(other, open) ? pair(row, other, away) : undefined
  const found = only(other, open)
  return found && pair(found.winner, found.loser, away)
}

/**
 * Rows for which the owner chose an account, and the payments on other accounts that would be the same one without that answer, the
 * closest first. A row that a bank confirms is clear, and so is a payment that already belongs to another row of the same kind.
 */
export async function chosenDoubts(tx: Prisma.TransactionClient, ids?: string[]) {
  const result = new Map<string, Doubt[]>()
  const corrections = await tx.ownerCorrection.findMany({ where: { OR: [{ field: { in: ['account', 'counterpart', exchangeField] } }, { field: { startsWith: otherField } }] } })
  // Of an account that is not in the books nothing is known but that.
  const chosen = new Map(corrections.flatMap(({ eventId, field, value }) => field === 'account' ? [[eventId, value]] : field === 'counterpart' ? [[eventId, transitId]] : []))
  if (!chosen.size) return result
  const exchanged = new Set(corrections.flatMap(({ eventId, field }) => field === exchangeField ? [eventId] : []))
  const apart = new Set([...corrections.flatMap(({ eventId, field, value }) => field.startsWith(otherField) ? [pairKey(eventId, value)] : []),
    ...(await tx.matchDecision.findMany({ where: { status: 'undone' }, select: { id: true } })).map(item => item.id)])
  const load = async (where: Prisma.TransactionWhereInput) => (await tx.transaction.findMany({ where: { AND: [where, { sourceRecordId: { not: null } }] }, orderBy: { id: 'asc' },
    include: { postings: true, sourceRecord: { select: { source: true, sourceAccount: true, providerId: true } } } }))
    .map(({ sourceRecord, ...row }): Event => ({ ...row, ...sourceRecord!, chosen: chosen.get(row.id) }))
  const batches = <T>(items: T[]) => Array.from({ length: Math.ceil(items.length / 400) }, (_, i) => items.slice(i * 400, i * 400 + 400))

  const rows: Event[] = []
  for (const batch of batches(ids ?? [...chosen.keys()])) rows.push(...(await load({ id: { in: batch }, mergedIntoId: null, state: 'posted', OR: [{ reason: null }, { reason: { in: ['unlinked_refund', accountContradicted, outsideReason] } }] }))
    .filter(row => !exchanged.has(row.id) && row.postings.some(leg => leg.accountId === row.chosen) && (isWallet(row.source) || isShop(row.source) || isCard(row.source) && row.kind === 'transfer')))
  const byAmount = new Map<bigint, Event[]>()
  for (const batch of batches([...new Set(rows.map(row => row.amountCents))])) {
    for (const row of await load({ amountCents: { in: batch }, mergedIntoId: null, state: 'posted' })) byAmount.set(row.amountCents, [...byAmount.get(row.amountCents) ?? [], row])
  }
  const copies = new Map<string, Event[]>()
  for (let parents = [...byAmount.values()].flat().map(row => [row.id, row.id]); parents.length;) {
    const roots = new Map(parents as [string, string][])
    const found = (await Promise.all(batches([...roots.keys()]).map(batch => load({ mergedIntoId: { in: batch } })))).flat()
    for (const row of found) copies.set(roots.get(row.mergedIntoId!)!, [...copies.get(roots.get(row.mergedIntoId!)!) ?? [], row])
    parents = found.map(row => [row.id, roots.get(row.mergedIntoId!)!])
  }
  for (const row of rows) {
    if (copies.get(row.id)?.some(copy => isCard(copy.source))) continue
    const like = isShop(row.source) ? isShop : isWallet(row.source) ? isWallet : isCard
    const doubts = (byAmount.get(row.amountCents) ?? []).flatMap(other => {
      const outside = row.chosen === transitId
      // Both can have that answer, and then one question is enough.
      if (outside && other.chosen === transitId && other.id < row.id) return []
      const payment = [other, ...copies.get(other.id) ?? []]
      // The other bank can have the other side of a transfer. If it says so but not which account, that row asks by itself.
      const side = payment.length === 1 && (outside || isDebit(row.source) && isCard(other.source) && (other.kind !== 'transfer' || other.reason === null))
      if (other.id === row.id || other.currency !== row.currency || exchanged.has(other.id) || !side && !isPaidBy(row, other) && payment.some(item => like(item.source)) ||
          payment.some(item => apart.has(pairKey(row.id, item.id)) || !outside && (!side || other.kind === 'transfer') && item.postings.some(leg => leg.accountId === row.chosen))) return []
      const found = sameMoney(row, payment)
      return found ? [{ ...found, other }] : []
    })
    const gap = ({ other }: Doubt) => Math.abs(dayOf(other.effectiveAt) - dayOf(row.effectiveAt))
    if (doubts.length) result.set(row.id, doubts.sort((a, b) => gap(a) - gap(b) || a.other.id.localeCompare(b.other.id)))
  }
  return result
}

/** The answer holds and both rows count as they are, but the owner is asked again. Runs last, because it speaks of the visible rows. */
export async function markChosen(tx: Prisma.TransactionClient) {
  const doubts = await chosenDoubts(tx)
  for (const id of doubts.keys()) await tx.transaction.update({ where: { id }, data: { reason: accountContradicted } })
  return new Set(doubts.keys())
}

/** For the questions: what the owner can see of it, with the account that they chose and the file that speaks against it. */
export async function chosenQuestions(tx: Prisma.TransactionClient, ids: string[], hidden: Set<string>) {
  const result = new Map<string, { doubts: Doubt[]; accountId?: string; file: string | null }>()
  if (!ids.length) return result
  const accounts = new Map((await tx.ownerCorrection.findMany({ where: { field: 'account', eventId: { in: ids } } })).map(item => [item.eventId, item.value]))
  for (const [id, all] of await chosenDoubts(tx, ids)) {
    const doubts = all.filter(({ other }) => !hidden.has(other.id))
    if (doubts.length) result.set(id, { doubts, accountId: accounts.get(id), file: await firstFile(tx, doubts[0].other.id) })
  }
  return result
}

/** Two payments. That is lasting, like what the owner took apart. */
export async function keepChosen(tx: Prisma.TransactionClient, id: string, doubts: Doubt[]) {
  for (const { winnerId, loserId } of doubts) {
    const data = { winnerId, loserId, status: 'undone', patch: null }
    await tx.matchDecision.upsert({ where: { id: pairKey(winnerId, loserId) }, update: data, create: { id: pairKey(winnerId, loserId), ...data } })
  }
  return [id, ...doubts.map(({ other }) => other.id)]
}

/** One payment after all, so the row has the account where the other one has the money. */
export async function dropChosen(tx: Prisma.TransactionClient, id: string, [{ other, accountId, winnerId, loserId }]: Doubt[]) {
  await tx.ownerCorrection.deleteMany({ where: { eventId: { in: [id, other.id] }, field: 'counterpart' } })
  await tx.ownerCorrection.upsert({ where: { eventId_field: { eventId: id, field: 'account' } }, update: { value: accountId }, create: { eventId: id, field: 'account', value: accountId } })
  const data = { winnerId, loserId, status: 'confirmed', patch: null }
  await tx.matchDecision.upsert({ where: { id: pairKey(winnerId, loserId) }, update: data, create: { id: pairKey(winnerId, loserId), ...data } })
  return [...new Set([id, other.id, ...await rebuildRows(tx, [id])])]
}
