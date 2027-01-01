import type { Channel, TransactionView } from '@ledger/shared'
import type { PrismaClient } from '../../generated/client'
import type { TransactionViews } from '../../ports'
import { isShop } from '../../ingest/providers/index'
import { isCard } from '../categories/privacy'

const channel = (source: string | undefined): Channel =>
  source === 'wechat' || source === 'alipay' || isCard(source) || isShop(source) ? source : 'manual'

// Plain views for matching on its own. The service uses those of the categories, which know categories and edits of the owner.
export function localViews(db: PrismaClient): TransactionViews {
  const include = {
    postings: { include: { account: true } },
    sourceRecord: { select: { source: true } },
    mergedCopies: {
      select: { id: true, sourceRecord: { select: { source: true } }, counterparty: true, effectiveAt: true, amountCents: true },
    },
  } as const
  return {
    async byIds(ids: string[]) {
      if (!ids.length) return []
      const inputs = await db.transaction.findMany({ where: { id: { in: ids } }, select: { id: true, mergedIntoId: true } })
      const visible = [...new Set(inputs.map(row => row.mergedIntoId ?? row.id))]
      const rows = await db.transaction.findMany({ where: { id: { in: visible } }, include })
      return rows.map(({ sourceRecord, mergedCopies, originalAmountCents, ...row }): TransactionView => ({
        ...row, amountCents: Number(row.amountCents), originalAmountCents: originalAmountCents === null ? null : Number(originalAmountCents),
        postings: row.postings.map(posting => ({ ...posting, amountCents: Number(posting.amountCents) })),
        note: null, categoryId: null, categoryName: row.category, parentCategoryName: null,
        categorySource: row.category ? 'provider' : null, categoryConfirmed: Boolean(row.category), categoryGuessed: false, channel: channel(sourceRecord?.source),
        mergedCopies: mergedCopies.map(({ sourceRecord: copy, amountCents, ...entry }) => ({
          ...entry, channel: channel(copy?.source), amountCents: Number(amountCents),
        })),
      }))
    },
  }
}
