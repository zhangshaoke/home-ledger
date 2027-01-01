import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { Prisma, type PrismaClient } from '../../generated/client'
import { retryWrite } from '../../database'
import type { EventPipeline, EventStage } from '../../ports'
import { cardDigits } from '../../ingest/cards'
import { exchangeContradicted, otherField } from '../../ingest/providers/booking'
import { funding } from '../../ingest/ledger'
import { accountPlacer } from '../../ingest/login-accounts'
import { isDebit, isShop } from '../../ingest/providers/index'
import type { BillRow } from '../../ingest/parser'
import { payee } from '../categories/person-name'
import { isCard, privateName, privateEvidence } from '../categories/privacy'
import { ambiguousReason, booking, candidates, complementary, contradictsOutside, type Event, type Graph, loadEvents, pairKey, settle, unknownReason, without } from './candidates'
import { isAdded, takeOver, withdrawAdded } from './added'
import { joinShops, linkShops, withdrawShops } from './shops'
import { applyCorrections } from './corrections'
import { markChosen } from './chosen'
import { assignCounterparts, withdrawCounterparts } from './counterparts'
import { dropExchange, exchangedRows, linkExchanged, withdrawDoubts } from './exchange'
import { householdDecisions, isHousehold, joinHousehold, linkHousehold, withdrawHousehold } from './household'
import { baseline, project, restore } from './projection'

export { ambiguousReason }
const batches = function* <T>(items: T[]) {
  for (let i = 0; i < items.length; i += 400) yield items.slice(i, i + 400)
}

async function graphState(tx: Prisma.TransactionClient) {
  const events = await loadEvents(tx)
  const decisions = await tx.matchDecision.findMany()
  const locked = new Set<string>()
  const undone = new Set<string>()
  for (const decision of decisions) {
    if (decision.status === 'undone') undone.add(decision.id)
    // These two are put on top of the pairs found here, so their payments stay free.
    const shared = isHousehold(events.get(decision.winnerId), events.get(decision.loserId)) || isShop(events.get(decision.loserId)?.source)
    if (decision.status === 'confirmed' && !shared) {
      locked.add(decision.winnerId)
      locked.add(decision.loserId)
    }
    if (decision.status === 'auto' || shared && decision.status === 'confirmed') {
      const event = events.get(decision.winnerId)
      if (event) events.set(event.id, baseline(event, decision))
    }
  }
  // Links found between card rows are derived again on every run. Only the owner's links are evidence.
  const ownerLinks = new Set((await tx.ownerCorrection.findMany({ where: { field: 'parent' }, select: { eventId: true } })).map(item => item.eventId))
  const linked = new Map<string, string>()
  for (const event of events.values()) {
    if (event.kind !== 'refund' || !isCard(event.source) || !event.parentId || ownerLinks.has(event.id)) continue
    linked.set(event.id, event.parentId)
    events.set(event.id, { ...event, parentId: null, reason: event.reason ?? 'unlinked_refund' })
  }
  // A settled card copy can corroborate a closed purchase only after independent funding evidence.
  const waiting = [...events.values()].filter(event => event.reason === 'closed_without_capture_evidence' &&
    event.kind === 'expense' && (event.source === 'wechat' || event.source === 'alipay'))
  const placers = new Map<string, Awaited<ReturnType<typeof accountPlacer>>>()
  for (const { sourceAccount } of waiting) if (!placers.has(sourceAccount!)) placers.set(sourceAccount!, await accountPlacer(tx, sourceAccount))
  for (const batch of batches(waiting)) {
    const rows = await tx.$queryRaw<{ id: string; payload: string }[]>(Prisma.sql`
      SELECT source.id, obs.payload FROM source_records source
      JOIN observations obs ON obs.id = (
        SELECT id FROM observations WHERE sourceRecordId = source.id ORDER BY exportedAt DESC, id ASC LIMIT 1
      )
      WHERE source.id IN (${Prisma.join(batch.map(event => event.id))})`)
    const methods = new Map(rows.map(row => [row.id, (JSON.parse(row.payload) as BillRow).method]))
    for (const event of batch) {
      const method = methods.get(event.id)
      if (!method || /[+＋、/&＆]|红包|优惠|立减/.test(method)) continue
      const account = funding(event.source === 'wechat' ? 'wechat' : 'alipay', method)
      if (account?.kind !== 'liability') continue
      const { id: accountId } = placers.get(event.sourceAccount!)!.place(account)
      event.card = cardDigits(account)
      event.captureLeg = {
        id: '', transactionId: event.id, accountId, amountCents: -event.amountCents,
        currency: event.currency, effectiveAt: event.effectiveAt,
      }
    }
  }
  const all = candidates(events.values())
  const graph: Graph = new Map([...all].map(([id, pairs]) => [id, pairs.filter(pair => !contradictsOutside(pair))]))
  linkHousehold(events.values(), graph)
  linkShops(events.values(), graph)
  const sides = await exchangedRows(tx)
  for (const id of locked) sides.delete(id)
  const against = linkExchanged(events, sides, graph)
  const available = without(graph, locked)
  return { events, decisions, graph, available, linked, against, sides, ...settle(without(available, new Set(sides.keys())), undone) }
}

type State = Awaited<ReturnType<typeof graphState>>

/** Rows of wallets and shops without a bank row of their own, beside an exchange that could be the same money. The owner is asked, and until then both count as they are. */
async function markDoubts(tx: Prisma.TransactionClient, { events, decisions, auto, questions, against }: State) {
  const marked = new Set<string>()
  if (!against.size) return marked
  const pairs = [...[...auto.values()].map(({ winner, loser }) => ({ winnerId: winner.id, loserId: loser.id })), ...decisions.filter(item => item.status === 'confirmed')]
  const explained = new Set([...questions.flat(), ...pairs.flatMap(({ winnerId, loserId }) => isDebit(events.get(loserId)?.source ?? '') ? [winnerId, loserId] : [loserId])])
  const undone = new Set(decisions.filter(item => item.status === 'undone').map(item => item.id))
  // The owner said already that the order is another payment than these.
  for (const { eventId, value } of await tx.ownerCorrection.findMany({ where: { field: { startsWith: otherField } } })) undone.add(pairKey(eventId, value))
  for (const [id, sides] of against) {
    if (explained.has(id) || sides.every(side => undone.has(pairKey(id, side)))) continue
    // An order that was joined with its payment, or that waits for another answer, is none.
    const reasons = ['unlinked_refund', ...isShop(events.get(id)!.source) ? ['unknown_funding_account', unknownReason] : []]
    const { count } = await tx.transaction.updateMany({ where: { id, mergedIntoId: null, state: 'posted', OR: [{ reason: null }, { reason: { in: reasons } }] }, data: { reason: exchangeContradicted } })
    if (count) marked.add(id)
  }
  return marked
}

// A card refund without a wallet row belongs to the only earlier purchase that prints the same text.
// known: refunds whose purchase a shop knows by the number of the order.
async function linkRefunds(tx: Prisma.TransactionClient, { events, decisions, auto, linked }: State, known: Set<string>) {
  const visible = new Map([...auto.values()].map(pair => [pair.loser.id, pair.winner.id]))
  for (const decision of decisions) if (decision.status === 'confirmed') visible.set(decision.loserId, decision.winnerId)
  // The daily mail's rows show the way of payment apart from the name.
  const key = (event: Event) => {
    const { name, method } = payee(event.counterparty)
    return JSON.stringify([event.source, event.postings[0].accountId, event.currency, name, event.method ?? method])
  }
  const settled = [...events.values()].filter(event => isCard(event.source) && event.state === 'posted' &&
    event.postings.length === 1 && event.counterparty.trim())
  const purchases = new Map<string, Event[]>()
  for (const event of settled) {
    if (event.kind !== 'expense') continue
    const same = purchases.get(key(event))
    if (same) same.push(event)
    else purchases.set(key(event), [event])
  }
  const targets = new Map<string, string>()
  for (const refund of settled) {
    if (refund.kind !== 'refund' || refund.reason !== 'unlinked_refund' || visible.has(refund.id)) continue
    const fits = (purchases.get(key(refund)) ?? []).filter(event =>
      event.effectiveAt.slice(0, 10) <= refund.effectiveAt.slice(0, 10) && event.amountCents >= refund.amountCents)
    if (fits.length === 1) targets.set(refund.id, visible.get(fits[0].id) ?? fits[0].id)
  }
  const changed: string[] = []
  for (const id of new Set([...linked.keys(), ...targets.keys()])) {
    const parentId = targets.get(id) ?? null
    if (known.has(id) || (linked.get(id) ?? null) === parentId) continue
    await tx.transaction.update({ where: { id }, data: { parentId, reason: parentId ? null : events.get(id)!.reason } })
    changed.push(id, ...[linked.get(id), parentId].filter(other => other != null))
  }
  return changed
}

// The wallet export can show that a payment went to a person while the card row prints the full name.
async function markPrivate(tx: Prisma.TransactionClient, events: Map<string, Event>, graph: Graph, decisions: State['decisions']) {
  const evidence = await tx.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT e.id FROM transactions e LEFT JOIN observations o ON o.sourceRecordId = e.sourceRecordId
    WHERE e.kind IN ('expense', 'refund', 'transfer', 'income') AND ${privateEvidence}`
  const own = new Set(evidence.map(row => row.id))
  for (const event of events.values()) if (privateName(event.counterparty, event.source)) own.add(event.id)
  const marked = new Set<string>()
  const spread = (a: string, b: string) => {
    if (own.has(a)) marked.add(b)
    if (own.has(b)) marked.add(a)
  }
  for (const pairs of graph.values()) for (const { winner, loser } of pairs) spread(winner.id, loser.id)
  for (const { status, winnerId, loserId } of decisions) if (status !== 'undone') spread(winnerId, loserId)
  // The AI job sends names, so one private card row keeps every card row with that name on this machine.
  const names = new Set([...events.values()].filter(event => isCard(event.source) && (own.has(event.id) || marked.has(event.id)))
    .map(event => event.counterparty))
  for (const event of events.values()) if (isCard(event.source) && names.has(event.counterparty)) marked.add(event.id)
  const changed: string[] = []
  for (const aiPrivate of [true, false]) {
    const ids = [...events.values()].filter(event => Boolean(event.aiPrivate) !== aiPrivate && marked.has(event.id) === aiPrivate).map(event => event.id)
    for (const batch of batches(ids)) await tx.transaction.updateMany({ where: { id: { in: batch } }, data: { aiPrivate } })
    changed.push(...ids)
  }
  return changed
}

/** Everything that was put on top of the pairs comes off, the last first. */
async function takeApart(tx: Prisma.TransactionClient) {
  const derived = await withdrawCounterparts(tx)
  const household = await withdrawHousehold(tx)
  const added = await withdrawAdded(tx)
  return { derived, household, added, shops: await withdrawShops(tx), doubts: await withdrawDoubts(tx) }
}

export class Matching implements EventStage {
  async run(tx: Prisma.TransactionClient, changedIds: string[]) {
    if (!changedIds.length) return changedIds
    const before = await takeApart(tx)
    const changed = new Set(changedIds)
    const needsRefresh = new Set<string>()
    for (const ids of batches(changedIds)) {
      const active = await tx.matchDecision.findMany({
        where: { status: { not: 'undone' }, patch: { not: null }, OR: [{ winnerId: { in: ids } }, { loserId: { in: ids } }] },
      })
      for (const decision of active) {
        if (needsRefresh.has(decision.id)) continue
        const winner = await tx.transaction.findUnique({ where: { id: decision.winnerId } })
        await restore(tx, winner ?? undefined, decision)
        await tx.matchDecision.update({ where: { id: decision.id }, data: { patch: null } })
        needsRefresh.add(decision.id)
        changed.add(decision.winnerId)
        changed.add(decision.loserId)
      }
    }

    for (const ids of batches([...changed])) {
      const corrections = await tx.ownerCorrection.findMany({ where: { eventId: { in: ids } }, distinct: ['eventId'], select: { eventId: true } })
      for (const { eventId } of corrections) await applyCorrections(tx, eventId)
    }
    return this.refresh(tx, changed, before)
  }

  /** Derive all pairs, refund links, clear counterparts and privacy marks from the stored rows and the owner's decisions. */
  async refresh(tx: Prisma.TransactionClient, changed = new Set<string>(), before?: Awaited<ReturnType<typeof takeApart>>) {
    before ??= await takeApart(tx)
    const state = await graphState(tx)
    const { events, decisions, graph, auto, questions } = state
    const installed = new Set<string>()
    for (const decision of decisions) {
      if (decision.status === 'undone' || before.shops.has(decision.loserId)) continue
      if (decision.status === 'auto' && !auto.has(decision.id)) {
        // Fetch the projection before reverting it. The graph uses the original evidence.
        const current = await tx.transaction.findUnique({ where: { id: decision.winnerId } })
        await restore(tx, current ?? undefined, decision)
        await tx.matchDecision.delete({ where: { id: decision.id } })
        changed.add(decision.winnerId)
        changed.add(decision.loserId)
      } else if (decision.patch !== null) installed.add(decision.id)
      else if (decision.status === 'confirmed') {
        const winner = events.get(decision.winnerId)
        const loser = events.get(decision.loserId)
        if (!winner || !loser || isHousehold(winner, loser) || isShop(loser.source)) continue
        const transfer = winner.kind === 'transfer' ? complementary(winner, loser) : undefined
        await project(tx, { id: decision.id, winner, loser, transfer, booked: booking(winner, loser) }, 'confirmed')
        changed.add(winner.id)
        changed.add(loser.id)
      }
    }
    for (const pair of auto.values()) {
      if (installed.has(pair.id)) continue
      await project(tx, pair, 'auto')
      changed.add(pair.winner.id)
      changed.add(pair.loser.id)
    }
    // After all pairs, so that a shop and then an added payment join the visible row.
    const shops = await joinShops(tx, new Set(state.sides.keys()))
    for (const id of shops.changed) changed.add(id)
    const { joined, assigned: completed } = await takeOver(tx)
    const household = await joinHousehold(tx)
    for (const [old, now] of [[before.shops, shops.joined], [before.added, joined], [before.household, household]]) for (const id of new Set([...old.keys(), ...now.keys()])) {
      if (old.get(id) !== now.get(id)) for (const other of [id, old.get(id), now.get(id)]) if (other) changed.add(other.split(' ')[0])
    }
    for (const id of await linkRefunds(tx, state, shops.linked)) changed.add(id)
    for (const id of await markPrivate(tx, events, graph, decisions)) changed.add(id)
    const ambiguous = new Set(questions.flat())
    const set: string[] = []
    const clear: string[] = []
    for (const event of events.values()) {
      if (ambiguous.has(event.id) && event.reason === null) set.push(event.id)
      if (!ambiguous.has(event.id) && event.reason === ambiguousReason) clear.push(event.id)
    }
    for (const ids of batches(set)) await tx.transaction.updateMany({
      where: { id: { in: ids }, reason: null }, data: { reason: ambiguousReason },
    })
    for (const ids of batches(clear)) await tx.transaction.updateMany({
      where: { id: { in: ids }, reason: ambiguousReason }, data: { reason: null },
    })
    const doubts = await markDoubts(tx, state)
    // What the owner took apart stays a question, or the same money could reach an account twice.
    const apart = decisions.filter(decision => decision.status === 'undone' && !isAdded(decision.loserId)).flatMap(decision => [decision.winnerId, decision.loserId])
    const assigned = new Map([...await assignCounterparts(tx, new Set([...ambiguous, ...apart])), ...completed])
    for (const id of new Set([...before.derived.keys(), ...assigned.keys()])) if (before.derived.get(id) !== assigned.get(id)) changed.add(id)
    const chosen = await markChosen(tx)
    for (const id of [...before.doubts, ...doubts, ...chosen]) if (before.doubts.has(id) !== (doubts.has(id) || chosen.has(id))) changed.add(id)
    const affected = new Set([...changed, ...set, ...clear])
    for (const ids of batches([...affected])) {
      const children = await tx.transaction.findMany({ where: { parentId: { in: ids } }, select: { id: true } })
      for (const child of children) affected.add(child.id)
    }
    return [...affected]
  }

  /** Payments that could be the same. Without the hidden ones only a question that still has two sides is left. */
  async groups(tx: Prisma.TransactionClient, hidden = new Set<string>()) {
    const { events, questions, available } = await graphState(tx)
    return questions.map(ids => ids.filter(id => !hidden.has(id)))
      .filter((ids, i) => ids.length === questions[i].length || ids.some(id => available.get(id)?.some(pair => pair.winner.id === id && ids.includes(pair.loser.id))))
      .map(ids => ids.map(id => events.get(id)!))
  }

  async peers(tx: Prisma.TransactionClient, id: string) {
    const { available, events } = await graphState(tx)
    if (!events.has(id)) throw new NotFoundException()
    return (available.get(id) ?? []).map(({ winner, loser }) => winner.id === id ? loser.id : winner.id)
  }

  async confirm(tx: Prisma.TransactionClient, id: string, other: string) {
    if (id === other) throw new BadRequestException('Choose another transaction')
    if (isAdded(id) || isAdded(other)) throw new ConflictException('手动补记的流水会在账单到来时自动合并，不能手动合并')
    const key = pairKey(id, other)
    const { events, decisions, available } = await graphState(tx)
    if (!events.has(id) || !events.has(other)) throw new NotFoundException()
    const existing = decisions.find(decision => decision.id === key && decision.status !== 'undone')
    if (existing) {
      await tx.matchDecision.update({ where: { id: key }, data: { status: 'confirmed' } })
      return [existing.winnerId, existing.loserId]
    }
    const pair = available.get(id)?.find(candidate => candidate.id === key)
    if (!pair) throw new ConflictException('These transactions are no longer eligible to merge')
    const data = { winnerId: pair.winner.id, loserId: pair.loser.id, status: 'confirmed', patch: null }
    await tx.matchDecision.upsert({ where: { id: key }, update: data, create: { id: key, ...data } })
    return [pair.winner.id, pair.loser.id, ...await dropExchange(tx, [pair.winner.id, pair.loser.id])]
  }

  async undo(tx: Prisma.TransactionClient, id: string, other?: string) {
    const active = await tx.matchDecision.findFirst({
      where: {
        status: { not: 'undone' },
        ...(other ? { winnerId: id, loserId: other } : { OR: [{ winnerId: id }, { loserId: id }] }),
      },
    })
    if (!active) throw new NotFoundException('No match to undo')
    if (!(await householdDecisions(tx)).some(item => item.id === active.id)) await withdrawHousehold(tx)
    const source = (await tx.transaction.findUnique({ where: { id: active.loserId }, select: { sourceRecord: { select: { source: true } } } }))?.sourceRecord?.source
    if (!isShop(source)) await withdrawShops(tx)
    const winner = await tx.transaction.findUnique({ where: { id: active.winnerId } })
    await restore(tx, winner ?? undefined, active)
    await tx.matchDecision.update({ where: { id: active.id }, data: { status: 'undone', patch: null } })
    // The refunds that only the shop has stay with its own purchase.
    if (isShop(source)) await tx.transaction.updateMany({ where: { parentId: active.winnerId, sourceRecord: { source } }, data: { parentId: active.loserId } })
    return [active.winnerId, active.loserId]
  }
}

export async function matchWrite(
  db: PrismaClient, pipeline: EventPipeline, operation: (tx: Prisma.TransactionClient) => Promise<string[]>,
) {
  return retryWrite(() => db.$transaction(async tx => {
    const changed = await operation(tx)
    await pipeline.run(tx, changed)
    return changed[0]
  }, { timeout: 30_000 }))
}
