import { BadRequestException, NotFoundException } from '@nestjs/common'
import type { InboxItem } from '@ledger/shared'
import type { HoldingTrade, Posting, Prisma, PrismaClient } from '../../generated/client'
import type { EventStage, InboxContributor, TransactionViews } from '../../ports'
import { hiddenIds } from '../hidden/hidden'
import { isDay } from './dates'
import { netBought } from './valuation'
import { safeNumber } from './numbers'

function* batches<T>(items: T[]) {
  for (let i = 0; i < items.length; i += 400) yield items.slice(i, i + 400)
}

export async function evaluateLinks(tx: Prisma.TransactionClient) {
  const trades = await tx.holdingTrade.findMany({ where: { cashTransactionId: { not: null } }, orderBy: { id: 'asc' } })
  type Event = { id: string; mergedIntoId: string | null; kind: string; state: string; currency: string }
  const events = new Map<string, Event | undefined>()
  const load = async (ids: string[]) => {
    for (const batch of batches(ids.filter(id => !events.has(id)))) {
      for (const id of batch) events.set(id, undefined)
      for (const event of await tx.transaction.findMany({
        where: { id: { in: batch } }, select: { id: true, mergedIntoId: true, kind: true, state: true, currency: true },
      })) events.set(event.id, event)
    }
  }
  let next = trades.map(trade => trade.cashTransactionId!)
  while (next.length) {
    await load(next)
    next = next.flatMap(id => events.get(id)?.mergedIntoId ?? []).filter(id => !events.has(id))
  }
  const groups = new Map<string, { trades: HoldingTrade[]; event: Event; aliases: Set<string> }>()
  const issues: { trade: HoldingTrade; eventId: string; reason: string }[] = []
  for (const trade of trades) {
    let id = trade.cashTransactionId
    const seen = new Set<string>()
    while (id && !seen.has(id)) {
      seen.add(id)
      const event = events.get(id)
      if (!event) break
      if (event.mergedIntoId) {
        id = event.mergedIntoId
        continue
      }
      const group = groups.get(id) ?? { trades: [], event, aliases: new Set<string>() }
      group.trades.push(trade)
      for (const alias of seen) group.aliases.add(alias)
      groups.set(id, group)
      id = null
    }
    if (id) issues.push({ trade, eventId: id, reason: '关联流水无法解析' })
  }

  const valid = new Map<string, { trade: HoldingTrade; eventIds: string[]; legs: Map<string, bigint> }>()
  const relatedIds: string[][] = []
  const children = new Map<string, { id: string; currency: string }[]>()
  const posted = new Map<string, Posting[]>()
  for (const batch of batches([...groups.keys()])) {
    // A refunded part of a fund purchase is a transfer that belongs to the purchase.
    for (const child of await tx.transaction.findMany({
      where: { parentId: { in: batch }, kind: { in: ['fee', 'transfer'] }, mergedIntoId: null, state: 'posted' },
      select: { id: true, currency: true, parentId: true },
    })) children.set(child.parentId!, [...children.get(child.parentId!) ?? [], child])
  }
  for (const batch of batches([...groups.keys(), ...[...children.values()].flat().map(child => child.id)])) {
    for (const posting of await tx.posting.findMany({
      where: { transactionId: { in: batch }, accountId: { not: 'in-transit' }, account: { kind: { notIn: ['invest', 'clearing'] } } },
    })) posted.set(posting.transactionId, [...posted.get(posting.transactionId) ?? [], posting])
  }
  for (const { trades: linkedTrades, event, aliases } of groups.values()) {
    const fees = children.get(event.id) ?? []
    const eventIds = [event.id, ...fees.map(fee => fee.id)]
    relatedIds.push([...eventIds, ...aliases])
    const postings = eventIds.flatMap(id => posted.get(id) ?? [])
    const legs = new Map<string, bigint>()
    let total = 0n
    let verified = event.state === 'posted' && event.kind !== 'fee' && event.currency === 'CNY'
      && fees.every(fee => fee.currency === 'CNY') && postings.length > 0
    for (const posting of postings) {
      const date = posting.effectiveAt.slice(0, 10)
      if (posting.currency !== 'CNY' || !isDay(date)) verified = false
      total += posting.amountCents
      legs.set(date, (legs.get(date) ?? 0n) + posting.amountCents)
    }
    for (const trade of linkedTrades) {
      if (linkedTrades.length > 1) issues.push({ trade, eventId: event.id, reason: '同一流水关联了多笔交易' })
      else if (!verified || total !== -netBought(trade)) issues.push({ trade, eventId: event.id, reason: '流水现金腿与交易净额不符' })
      else valid.set(trade.id, { trade, eventIds, legs })
    }
  }
  return { valid, issues, relatedIds }
}

export const tradeLinkStage: EventStage = {
  async run(tx, changedIds) {
    const { relatedIds } = await evaluateLinks(tx)
    const affected = new Set(changedIds)
    for (const ids of relatedIds) if (ids.some(id => affected.has(id))) for (const id of ids) affected.add(id)
    return [...affected]
  },
}

export function createTradeLinkInbox(db: PrismaClient, views: TransactionViews): InboxContributor {
  return {
    types: ['trade_link'],
    async list() {
      const [{ issues }, hidden] = await db.$transaction(async tx => [await evaluateLinks(tx), await hiddenIds(tx)] as const)
      return Promise.all(issues.filter(issue => !hidden.has(issue.eventId)).map(async ({ trade, eventId, reason }): Promise<InboxItem> => ({
        id: 'trade_link:' + trade.id, type: 'trade_link', title: '核对投资交易关联', detail: reason,
        month: trade.date.slice(0, 7), createdAt: trade.date + 'T00:00:00+08:00',
        transactions: await views.byIds([eventId]), batchId: null, accountId: null,
        actions: [{ id: 'unlink', label: '取消关联', input: 'none', suggestion: null }],
      })))
    },
    async act(id, input) {
      if (input.action !== 'unlink') throw new BadRequestException('Invalid trade link action')
      const key = id.replace(/^trade_link:/, '')
      await db.$transaction(async tx => {
        const { issues } = await evaluateLinks(tx)
        if (!issues.some(issue => issue.trade.id === key)) throw new NotFoundException('Trade link issue not found')
        await tx.holdingTrade.update({ where: { id: key }, data: { cashTransactionId: null } })
      })
    },
  }
}

export function clearingEntries(links: Awaited<ReturnType<typeof evaluateLinks>>['valid']) {
  return [...links.values()].flatMap(({ trade, legs }) => [
    ...[...legs].sort(([a], [b]) => a.localeCompare(b)).map(([date, cash]) => ({ date, cents: safeNumber(-cash) })),
    { date: trade.date, cents: safeNumber([...legs.values()].reduce((total, cash) => total + cash, 0n)) },
  ])
}
