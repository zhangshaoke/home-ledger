import { Prisma } from '../../generated/client'
import { bookedKind } from '../../ingest/providers/booking'
import { bankOf, debitSources } from '../../ingest/providers/index'
import { groupOf, MetricsService } from '../metrics/metrics.service'
import { ambiguousReason, derivedPrefix, transitId, unknownReason } from './candidates'

/** Starts the id of the automatic account for the certificates of deposit and time deposits of one bank. */
export const depositPrefix = 'deposit:'

function* batches<T>(items: T[]) {
  for (let i = 0; i < items.length; i += 400) yield items.slice(i, i + 400)
}

/** The last four digits a bank statement printed for the other account, by event. */
export async function printedDigits(tx: Prisma.TransactionClient, ids: string[]) {
  const result = new Map<string, string>()
  for (const batch of batches(ids)) {
    const rows = await tx.$queryRaw<{ id: string; peer: string }[]>`
      SELECT sourceRecordId AS id, max(json_extract(payload, '$.peer')) AS peer FROM observations
      WHERE sourceRecordId IN (${Prisma.join(batch)}) AND json_extract(payload, '$.peer') IS NOT NULL GROUP BY sourceRecordId`
    for (const { id, peer } of rows) result.set(id, peer)
  }
  return result
}

/** Puts every derived leg back in transit, as imported. Returns the accounts they had, by event. */
export async function withdrawCounterparts(tx: Prisma.TransactionClient) {
  const legs = await tx.posting.findMany({ where: { id: { startsWith: derivedPrefix } }, select: { transactionId: true, accountId: true } })
  if (!legs.length) return new Map<string, string>()
  await tx.$executeRaw`UPDATE postings SET id = substr(id, ${derivedPrefix.length + 1}), accountId = ${transitId}
    WHERE substr(id, 1, ${derivedPrefix.length}) = ${derivedPrefix}`
  for (const batch of batches(legs.map(leg => leg.transactionId))) await tx.transaction.updateMany({
    where: { id: { in: batch }, OR: [{ reason: null }, { reason: ambiguousReason }] }, data: { reason: unknownReason },
  })
  return new Map(legs.map(leg => [leg.transactionId, leg.accountId]))
}

/**
 * Gives the bank rows that no other row explains their other account, where only one answer is possible:
 * the bank's only credit card, its deposits, or the one account with the printed last four digits.
 * An account whose own rows explain its balances before and after the transfer did not receive it.
 * It is derived again on every run, so a statement imported later can still pair with the row.
 */
export async function assignCounterparts(tx: Prisma.TransactionClient, open: Set<string>) {
  const result = new Map<string, string>()
  const rows = (await tx.transaction.findMany({
    where: { kind: 'transfer', state: 'posted', mergedIntoId: null, reason: unknownReason, sourceRecord: { source: { in: debitSources } } },
    select: { id: true, effectiveAt: true, kind: true, category: true, description: true, counterparty: true, sourceRecord: { select: { source: true } },
      postings: { select: { id: true, accountId: true, amountCents: true, currency: true } } },
  })).filter(row => !open.has(row.id))
  if (!rows.length) return result
  const accounts = (await tx.account.findMany({ orderBy: { id: 'asc' } })).filter(account => account.kind !== 'clearing')
  const digits = await printedDigits(tx, rows.map(row => row.id))
  const metrics = new MetricsService(tx)
  const checks = new Map<string, Promise<number | null>>()
  const isExplained = async (accountId: string, date: string) => {
    const account = accounts.find(account => account.id === accountId)!
    const after = await tx.balanceSnapshot.findFirst({ where: { accountId, effectiveAt: { gte: date.length === 10 ? date + ' 23:59:59.999' : date } }, orderBy: { effectiveAt: 'asc' } })
    if (!after || account.mode === 'manual') return false
    if (!checks.has(after.id)) checks.set(after.id, metrics.snapshotCheck(account, after).then(check => check.differenceCents))
    return await checks.get(after.id) === 0
  }
  const legs: { id: string; leg: string; accountId: string }[] = []
  for (const { id, effectiveAt, sourceRecord, postings, ...row } of rows) {
    const bank = bankOf(sourceRecord!.source)!.bank
    const transit = postings.find(leg => leg.accountId === transitId && !leg.id.startsWith('match:'))
    const card = postings.find(leg => leg.accountId.startsWith(`bank:${bank}:`))
    if (!transit || !card) continue
    const kind = bookedKind({ ...row, source: sourceRecord!.source, out: card.amountCents < 0n })
    // An amount only fits an account in its own currency. The older cards have their dollars in an account that says yuan.
    const fitting = accounts.filter(account => account.currency === card.currency && (card.currency !== 'CNY' || !account.id.endsWith(':USD')))
    let accountId: string | undefined
    if (kind === 'deposit') {
      // The account of the deposits is in yuan. A deposit in another currency stays open.
      if (card.currency !== 'CNY') continue
      accountId = depositPrefix + bank
      await tx.account.upsert({ where: { id: accountId }, update: {}, create: { id: accountId, name: `${bank} 大额存单`, kind: 'bank', institution: bank } })
    } else if (kind === 'repayment') {
      const cards = fitting.filter(account => groupOf(account) === 'credit' && (account.id.startsWith(`bank:${bank}:`) || account.institution === bank || account.name.includes(bank)))
      // Bill rows without a card number have an account of their own, which is no second card.
      const numbered = cards.filter(account => !account.id.endsWith(':billing'))
      const only = numbered.length ? numbered : cards
      if (only.length === 1) accountId = only[0].id
    } else if (kind === 'self' && digits.has(id)) {
      const fits = fitting.filter(account => account.id !== card.accountId && (account.last4 ?? /:(\d{4})(?::[A-Z]{3})?$/.exec(account.id)?.[1]) === digits.get(id))
      if (fits.length === 1) accountId = fits[0].id
    }
    if (!accountId || accountId === card.accountId || kind !== 'deposit' && await isExplained(accountId, effectiveAt)) continue
    legs.push({ id, leg: transit.id, accountId })
  }
  for (const { id, leg, accountId } of legs) {
    await tx.posting.update({ where: { id: leg }, data: { id: derivedPrefix + leg, accountId } })
    await tx.transaction.update({ where: { id }, data: { reason: null } })
    result.set(id, accountId)
  }
  return result
}
