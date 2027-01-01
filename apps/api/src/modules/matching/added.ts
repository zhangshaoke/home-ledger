import { Prisma, type Posting, type Transaction } from '../../generated/client'
import { isShop } from '../../ingest/providers/index'
import { namesShop } from '../../ingest/shops'
import { derivedPrefix, pairKey, transitId, unknownReason } from './candidates'
import { merchant, sameMerchant } from './names'
import { project, restore } from './projection'

/** Starts the id of a payment that an AI tool added because no file had it. */
export const addedPrefix = 'manual:'
export const isAdded = (id: string) => id.startsWith(addedPrefix)

type Added = Transaction & { postings: Posting[] }
type Real = Added & { source: string }

const dayMs = 86_400_000
const day = (date: string) => Math.floor(Date.parse(date.slice(0, 10)) / dayMs)
const shift = (date: string, days: number) => new Date(Date.parse(date.slice(0, 10)) + days * dayMs).toISOString().slice(0, 10)
/** The same tolerance as between two files: a transfer can arrive later than a payment is booked. */
const tolerance = (kind: string) => kind === 'transfer' ? 5 : 3
const text = (row: Transaction) => merchant(row.counterparty || row.description)

/** Every added payment stands alone again. The step below decides anew, so the order of imports does not matter. */
export async function withdrawAdded(tx: Prisma.TransactionClient) {
  const joined = await tx.transaction.findMany({ where: { id: { startsWith: addedPrefix }, mergedIntoId: { not: null } }, select: { id: true, mergedIntoId: true } })
  for (const { id } of joined) {
    for (const decision of await tx.matchDecision.findMany({ where: { loserId: id, status: 'auto' } })) {
      await restore(tx, await tx.transaction.findUnique({ where: { id: decision.winnerId } }) ?? undefined, decision)
      await tx.matchDecision.delete({ where: { id: decision.id } })
    }
  }
  return new Map(joined.map(row => [row.id, row.mergedIntoId!]))
}

/** How far a payment of the files is from the added one, or undefined when they are not the same. */
function distance(added: Added, members: Real[]) {
  const root = members[0]
  if (root.kind !== added.kind || root.currency !== added.currency) return
  const known = members.flatMap(row => row.postings).filter(leg => leg.accountId !== transitId && leg.amountCents !== 0n)
  const same = (leg: Posting) => added.postings.some(own => own.accountId === leg.accountId && own.amountCents === leg.amountCents && own.currency === leg.currency)
  const named = members.some(row => sameMerchant(text(added), text(row)) || isShop(row.source) && namesShop(row.source, text(added)))
  // A row whose account is unknown has only its name and amount to say what it is.
  const fits = known.length ? (added.kind === 'transfer' ? known.every(same) : known.some(same))
    : added.kind !== 'transfer' && root.amountCents === added.amountCents && named
  if (!fits) return
  const dates = members.flatMap(row => [row.effectiveAt, ...row.postings.map(leg => leg.effectiveAt)])
  const days = Math.min(...dates.map(date => Math.abs(day(date) - day(added.effectiveAt))))
  if (days <= tolerance(added.kind)) return { days, named }
}

/**
 * The row of a bill or an export takes the place of the payment that was added by hand. Each real payment takes one, the
 * closest in time first. Note and category of the added one stay, as with any merged copy. When the file knows only one
 * side of a transfer, the other one stays as it was added.
 */
export async function takeOver(tx: Prisma.TransactionClient) {
  const joined = new Map<string, string>()
  const assigned = new Map<string, string>()
  const added: Added[] = await tx.transaction.findMany({ where: { id: { startsWith: addedPrefix }, state: 'posted' }, include: { postings: true }, orderBy: { id: 'asc' } })
  if (!added.length) return { joined, assigned }
  const near = new Map<string, Real>()
  for (const row of added) {
    const found = await tx.transaction.findMany({
      where: { sourceRecordId: { not: null }, state: 'posted', kind: row.kind, OR: [{ amountCents: row.amountCents }, { postings: { some: { amountCents: { in: row.postings.map(leg => leg.amountCents) } } } }],
        effectiveAt: { gte: shift(row.effectiveAt, -10), lt: shift(row.effectiveAt, 11) } },
      include: { postings: true, sourceRecord: { select: { source: true } } },
    })
    for (const item of found) near.set(item.id, { ...item, source: item.sourceRecord!.source })
  }
  // A payment is one with all its copies, whichever of them is close.
  const groups = new Map<string, Real[]>()
  for (const id of new Set([...near.values()].map(row => row.mergedIntoId ?? row.id))) {
    const members = await tx.transaction.findMany({ where: { sourceRecordId: { not: null }, OR: [{ id }, { mergedIntoId: id }] }, include: { postings: true, sourceRecord: { select: { source: true } } } })
    const root = members.find(row => row.id === id)
    if (root?.mergedIntoId === null) groups.set(id, [root, ...members.filter(row => row !== root)].map(row => ({ ...row, source: row.sourceRecord!.source })))
  }
  const apart = new Set((await tx.matchDecision.findMany({ where: { loserId: { startsWith: addedPrefix }, status: 'undone' } })).map(item => `${item.winnerId} ${item.loserId}`))
  const options = added.flatMap(row => [...groups.values()].flatMap(members => {
    if (members.some(member => apart.has(`${member.id} ${row.id}`))) return []
    const fit = distance(row, members)
    return fit ? [{ row, members, ...fit }] : []
  })).sort((a, b) => a.days - b.days || Number(b.named) - Number(a.named) || a.members[0].id.localeCompare(b.members[0].id) || a.row.id.localeCompare(b.row.id))
  const taken = new Set<string>()
  for (const { row, members } of options) {
    const [root] = members
    if (taken.has(root.id) || joined.has(row.id)) continue
    taken.add(root.id)
    joined.set(row.id, root.id)
    await project(tx, { id: pairKey(root.id, row.id), winner: root, loser: { ...row, source: 'manual' } }, 'auto')
    if (root.kind !== 'transfer' || root.reason !== unknownReason) continue
    const open = root.postings.find(leg => leg.accountId === transitId && !leg.id.startsWith('match:'))
    const other = open && row.postings.find(leg => leg.amountCents === open.amountCents)
    if (!other) continue
    await tx.posting.update({ where: { id: open.id }, data: { id: derivedPrefix + open.id, accountId: other.accountId } })
    await tx.transaction.update({ where: { id: root.id }, data: { reason: null } })
    assigned.set(root.id, other.accountId)
  }
  return { joined, assigned }
}
