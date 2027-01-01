import type { Account, Channel, TransactionView } from '@ledger/shared'
import { Prisma } from '../../generated/client'
import { personOf, shownPeople } from '../../ingest/people'
import { bankOf, dailyPrefix, isShop } from '../../ingest/providers/index'
import { isCard } from './privacy'
import { loanPrincipal, nodes } from './taxonomy'

// For refunds, resolve the original through a merge before reading its category.
export const categoryJoins = Prisma.sql`
  LEFT JOIN transactions original ON t.kind = 'refund' AND original.id = t.parentId
  LEFT JOIN transactions root ON root.id = coalesce(original.mergedIntoId, original.id, t.id)
  LEFT JOIN transaction_annotations annotation ON annotation.transactionId = (
    SELECT a.transactionId FROM transaction_annotations a
    JOIN transactions e ON e.id = a.transactionId
    WHERE (e.id = root.id OR e.mergedIntoId = root.id) AND a.userCategory
    ORDER BY a.categoryEditedAt DESC, e.id DESC LIMIT 1
  )
  LEFT JOIN classifications classification ON classification.transactionId = root.id
`
export const categoryIdSql = Prisma.sql`
  CASE WHEN annotation.userCategory THEN annotation.categoryId ELSE classification.categoryId END
`
export const categorySourceSql = Prisma.sql`
  CASE WHEN annotation.userCategory THEN 'user' ELSE classification.source END
`

/** A repayment of loan principal, or money of it that came back. */
export const principalSql = Prisma.sql`(t.kind IN ('expense', 'refund') AND coalesce(annotation.categoryId, '') = ${loanPrincipal})`
/** The kind a row counts as. The stored kind stays, so the choice can be taken back. */
export const kindSql = Prisma.sql`CASE WHEN ${principalSql} THEN 'transfer' ELSE t.kind END`

export const guessedSql = Prisma.sql`(annotation.userCategory IS NULL AND coalesce(classification.guessed, 0))`

export const unbilledReason = 'foreign_unbilled'
/** A row of the daily card mail in another currency. The statement brings its amount in yuan. */
const isUnbilled = (sourceAccount: string | undefined, { state, currency }: { state: string; currency: string }) =>
  state === 'posted' && currency !== 'CNY' && Boolean(sourceAccount?.startsWith(dailyPrefix))

export async function transactionViews(db: Prisma.TransactionClient, ids: string[]): Promise<TransactionView[]> {
  if (!ids.length) return []
  const [entries, funds, annotations, people] = await Promise.all([
    db.transaction.findMany({
      where: { id: { in: ids } },
      include: {
        postings: { include: { account: true }, orderBy: [{ amountCents: 'asc' }, { accountId: 'asc' }] },
        sourceRecord: { select: { source: true, sourceAccount: true } },
        parent: { select: { sourceRecord: { select: { source: true } } } },
        mergedCopies: { orderBy: { id: 'asc' }, select: {
          id: true, counterparty: true, effectiveAt: true, amountCents: true, card: true, description: true, merchantRef: true, sourceRecord: { select: { source: true } },
        } },
      },
    }),
    db.holdingTrade.findMany({
      where: { cashTransactionId: { in: ids } }, select: { cashTransactionId: true, holding: { select: { account: true } } },
    }),
    db.$queryRaw<{ id: string; kind: string; categoryId: string | null; source: TransactionView['categorySource']; guessed: number; note: string | null }[]>`
      SELECT t.id, ${kindSql} AS kind, ${categoryIdSql} AS categoryId, ${categorySourceSql} AS source, ${guessedSql} AS guessed, (SELECT a.note FROM transaction_annotations a
        JOIN transactions e ON e.id = a.transactionId
        WHERE (e.id = t.id OR e.mergedIntoId = t.id) AND a.noteEditedAt IS NOT NULL
        ORDER BY a.noteEditedAt DESC, e.id DESC LIMIT 1) AS note
      FROM transactions t ${categoryJoins} WHERE t.id IN (${Prisma.join(ids)})
    `,
    shownPeople(db),
  ])
  const order = new Map(ids.map((id, i) => [id, i]))
  const fundAccounts = new Map(funds.map(trade => [trade.cashTransactionId, trade.holding.account]))
  const byId = new Map(annotations.map(item => [item.id, item]))
  return entries.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map(({ mergedCopies, sourceRecord, parent, ...entry }) => {
    const annotation = byId.get(entry.id)
    const node = nodes.get(annotation?.categoryId ?? '')
    const digits = entry.card ?? mergedCopies.find(copy => copy.card)?.card ?? null
    const unbilled = isUnbilled(sourceRecord?.sourceAccount, entry) && [null, 'unlinked_refund'].includes(entry.reason)
    const bought = [{ ...entry, sourceRecord }, ...mergedCopies].find(row => isShop(row.sourceRecord?.source))
    const fund = entry.reason === 'fund_in_transit' ? fundAccounts.get(entry.id) : undefined
    return {
      id: entry.id,
      effectiveAt: entry.effectiveAt,
      kind: annotation?.kind ?? entry.kind,
      state: entry.state,
      reason: fund ? null : unbilled ? unbilledReason : entry.reason,
      counterparty: entry.counterparty,
      description: entry.description,
      category: entry.category,
      currency: entry.currency,
      amountCents: cents(entry.amountCents),
      originalCurrency: entry.originalCurrency,
      originalAmountCents: entry.originalAmountCents === null ? null : cents(entry.originalAmountCents),
      postings: entry.postings.map(({ accountId, account, amountCents, currency, effectiveAt }) => ({
        ...(fund && account.kind === 'clearing' ? { accountId: fund.id, account: publicAccount(fund, people) } : { accountId, account: publicAccount(account, people) }), amountCents: cents(amountCents), currency, effectiveAt,
      })),
      categoryId: node?.id ?? null,
      categoryName: node?.name ?? null,
      parentCategoryName: node && node.root.id !== node.id ? node.root.name : null,
      categorySource: annotation?.source ?? null,
      categoryConfirmed: Boolean(node),
      categoryGuessed: Boolean(annotation?.guessed),
      note: annotation?.note ?? null,
      card: digits && !entry.postings.some(({ account }) => account.name.includes(digits)) ? digits : null,
      // A shop prints how it was paid. That is only worth a line while no account says it.
      method: isShop(sourceRecord?.source) && entry.postings.length ? null : entry.method,
      channel: channel(sourceRecord?.source ?? parent?.sourceRecord?.source),
      mergedCopies: mergedCopies.map(({ sourceRecord, id, counterparty, effectiveAt, amountCents }) => ({
        id, counterparty, effectiveAt, channel: channel(sourceRecord?.source), amountCents: cents(amountCents),
      })),
      ...(bought && { order: { shop: bankOf(bought.sourceRecord!.source)!.bank, seller: bought.counterparty, goods: bought.description, number: bought.merchantRef } }),
    }
  })
}

export function publicAccount({ id, name, kind, mode, personId }: Account & { personId: number }, people: Map<number, string>): Account {
  return { id, name, kind, mode, ...personOf({ kind, personId }, people) }
}

export function cents(value: bigint) {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new RangeError('Amount exceeds safe integer cents')
  return number
}

export function channel(source?: string): Channel {
  if (source === 'cmb-credit') return 'cmb_credit'
  return source === 'wechat' || source === 'alipay' || isCard(source) || isShop(source) ? source : 'manual'
}

export async function visibleId(db: Prisma.TransactionClient, id: string) {
  const seen = new Set<string>()
  let current: string | null = id
  while (current && !seen.has(current)) {
    seen.add(current)
    const row: { id: string; mergedIntoId: string | null } | null = await db.transaction.findUnique({
      where: { id: current }, select: { id: true, mergedIntoId: true },
    })
    if (!row || !row.mergedIntoId) return row?.id ?? null
    current = row.mergedIntoId
  }
  return null
}
