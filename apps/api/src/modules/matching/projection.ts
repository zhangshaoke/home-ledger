import type { MatchDecision, Posting, Prisma, Transaction } from '../../generated/client'
import { type Event, outsideReason, type Pair, transitId, unknownReason } from './candidates'

type Fields = { kind?: string; state?: string; reason?: string | null; parentId?: string | null; originalCurrency?: string | null; originalAmountCents?: string | null }
type LegFields = Pick<Posting, 'accountId' | 'effectiveAt'>
type Patch = {
  before: Fields
  after: Fields
  legs: { id: string; before: LegFields; after: LegFields }[]
  added: string[]
  witness: string | null
}

const fieldData = ({ originalAmountCents, ...rest }: Fields) => ({
  ...rest, originalAmountCents: originalAmountCents == null ? originalAmountCents : BigInt(originalAmountCents),
})
const legFields = ({ accountId, effectiveAt }: Posting): LegFields => ({ accountId, effectiveAt })

function reversedFields(event: Transaction, patch: Patch) {
  const updates: Fields = {}
  function revert<K extends keyof Fields>(key: K) {
    const value = key === 'originalAmountCents' ? event[key]?.toString() ?? null : event[key]
    if (value === patch.after[key]) updates[key] = patch.before[key]
  }
  for (const key of Object.keys(patch.before) as (keyof Fields)[]) revert(key)
  return fieldData(updates)
}

export function baseline(event: Event, decision: MatchDecision): Event {
  if (!decision.patch) return event
  const patch = JSON.parse(decision.patch) as Patch
  const sameBuild = !patch.witness || event.postings.some(p => p.id === patch.witness)
  const fields = sameBuild ? reversedFields(event, patch) : {}
  const result = { ...event, postings: event.postings.filter(p => !patch.added.includes(p.id)) }
  for (const leg of patch.legs) {
    result.postings = result.postings.map(p => p.id === leg.id ? {
      ...p,
      accountId: p.accountId === leg.after.accountId ? leg.before.accountId : p.accountId,
      effectiveAt: p.effectiveAt === leg.after.effectiveAt ? leg.before.effectiveAt : p.effectiveAt,
    } : p)
  }
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(result, { [key]: value })
  return result
}

export async function restore(tx: Prisma.TransactionClient, winner: Transaction | undefined, decision: MatchDecision) {
  if (decision.patch) {
    const patch = JSON.parse(decision.patch) as Patch
    // A rebuild of the row replaces all postings. Its newly projected fields are then the baseline.
    const sameBuild = !patch.witness || await tx.posting.findUnique({ where: { id: patch.witness }, select: { id: true } })
    if (winner && sameBuild) {
      const fields = reversedFields(winner, patch)
      if (Object.values(fields).some(value => value !== undefined)) await tx.transaction.update({ where: { id: winner.id }, data: fields })
    }
    if (patch.added.length) await tx.posting.deleteMany({ where: { id: { in: patch.added } } })
    for (const leg of patch.legs) {
      if (leg.before.effectiveAt !== leg.after.effectiveAt) await tx.posting.updateMany({
        where: { id: leg.id, effectiveAt: leg.after.effectiveAt }, data: { effectiveAt: leg.before.effectiveAt },
      })
      if (leg.before.accountId !== leg.after.accountId) await tx.posting.updateMany({
        where: { id: leg.id, accountId: leg.after.accountId }, data: { accountId: leg.before.accountId },
      })
    }
  }
  await tx.transaction.updateMany({ where: { id: decision.loserId, mergedIntoId: decision.winnerId }, data: { mergedIntoId: null } })
}

export async function project(tx: Prisma.TransactionClient, pair: Pair, status: 'auto' | 'confirmed') {
  const { winner, loser, transfer, booked, id } = pair
  const patch: Patch = { before: {}, after: {}, legs: [], added: [], witness: winner.postings[0]?.id ?? null }
  function field<K extends keyof Fields>(key: K, before: Fields[K], after: Fields[K]) {
    if (before === after) return
    patch.before[key] = before
    patch.after[key] = after
  }
  async function add(leg: Posting, accountId: string, cents: bigint, tag: string) {
    const postingId = `match:${id}:${tag}`
    patch.added.push(postingId)
    await tx.posting.create({ data: {
      id: postingId, transactionId: winner.id, accountId, amountCents: cents,
      currency: leg.currency, effectiveAt: leg.effectiveAt,
    } })
  }
  if (winner.captureLeg) {
    field('state', winner.state, 'posted')
    field('reason', winner.reason, null)
    await add(winner.captureLeg, winner.captureLeg.accountId, winner.captureLeg.amountCents, 'capture')
  }
  if (booked && !transfer && booked.wallet.effectiveAt.slice(0, 10) !== booked.bank.effectiveAt.slice(0, 10)) {
    // The statement's balances count the payment on the day the bank booked it.
    const before = legFields(booked.wallet)
    const after = { accountId: before.accountId, effectiveAt: booked.bank.effectiveAt }
    patch.legs.push({ id: booked.wallet.id, before, after })
    await tx.posting.update({ where: { id: booked.wallet.id }, data: after })
  }
  if (pair.kind) field('kind', winner.kind, pair.kind)
  if (transfer) {
    const { home, away } = transfer
    const existing = winner.postings.find(p => p.id !== home.id && p.amountCents === away.amountCents)
    if (!existing) await add(away, away.accountId, away.amountCents, 'counterpart')
    else {
      const before = legFields(existing)
      const after = legFields(away)
      if (before.accountId !== after.accountId || before.effectiveAt !== after.effectiveAt) {
        patch.legs.push({ id: existing.id, before, after })
        await tx.posting.update({ where: { id: existing.id }, data: after })
      }
    }
    if (home.effectiveAt.slice(0, 10) !== away.effectiveAt.slice(0, 10)) {
      await tx.account.upsert({
        where: { id: transitId }, create: { id: transitId, name: '在途资金', kind: 'clearing' }, update: {},
      })
      await add(home, transitId, -home.amountCents, 'home')
      await add(away, transitId, -away.amountCents, 'away')
    }
    if (winner.reason === unknownReason || winner.reason === outsideReason) field('reason', winner.reason, null)
  }
  if (winner.kind === 'transfer' && !transfer && !booked && status === 'confirmed') {
    field('reason', winner.reason, 'confirmed_transfer_conflict')
  }
  const refund = (pair.kind ?? winner.kind) === 'refund'
  const parentCorrection = refund ? await tx.ownerCorrection.findFirst({
    where: { field: 'parent', eventId: { in: [winner.id, loser.id] } },
    orderBy: [{ updatedAt: 'desc' }, { eventId: 'desc' }],
  }) : null
  const parentId = parentCorrection?.value ?? pair.parentId ?? winner.parentId ?? loser.parentId
  if (refund && parentId) {
    field('parentId', winner.parentId, parentId)
    if (winner.reason === 'unlinked_refund') field('reason', winner.reason, null)
  }
  if (winner.originalCurrency === null && loser.originalCurrency) field('originalCurrency', null, loser.originalCurrency)
  if (winner.originalAmountCents === null && loser.originalAmountCents !== null) {
    field('originalAmountCents', null, loser.originalAmountCents.toString())
  }
  if (Object.keys(patch.after).length) {
    await tx.transaction.update({ where: { id: winner.id }, data: fieldData(patch.after) })
  }
  await tx.transaction.update({ where: { id: loser.id }, data: { mergedIntoId: winner.id } })
  patch.witness ??= patch.added[0] ?? null
  const data = { winnerId: winner.id, loserId: loser.id, status, patch: JSON.stringify(patch) }
  await tx.matchDecision.upsert({ where: { id }, update: data, create: { id, ...data } })
}
