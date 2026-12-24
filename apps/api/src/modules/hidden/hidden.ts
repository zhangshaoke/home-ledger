import { BadRequestException, NotFoundException } from '@nestjs/common'
import type { TransactionHiding } from '@ledger/shared'
import { Prisma } from '../../generated/client'
import type { EventStage } from '../../ports'
import { merchantKey, Merchants } from '../categories/merchants'

type Db = Prisma.TransactionClient

/** The one condition for rows that no page shows. Every figure still counts them. The transaction is named t. */
export const isHidden = Prisma.sql`EXISTS (SELECT 1 FROM hidden_transactions h WHERE h.transactionId = t.id AND h.hiddenAt IS NOT NULL)`

export async function hiddenIds(db: Db) {
  const rows = await db.hiddenTransaction.findMany({ where: { hiddenAt: { not: null } }, select: { transactionId: true } })
  return new Set(rows.map(row => row.transactionId))
}

/** A hidden row answers like one that does not exist, so the caller says how that is. */
export async function requireVisible(db: Db, ids: string[], unknown = new NotFoundException()) {
  if (await db.hiddenTransaction.count({ where: { transactionId: { in: ids }, hiddenAt: { not: null } } })) throw unknown
}

const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s/g, '')

/** Tells whether a text names a merchant that only hidden rows have. */
export async function hiddenNames(db: Db): Promise<(text: string) => boolean> {
  const ids = await hiddenIds(db)
  if (!ids.size) return () => false
  const { rows, merchants } = await Rows.load(db)
  const key = (text: string) => merchants.of(text) ?? plain(text)
  const visible = new Set(rows.filter(row => !ids.has(row.id)).map(row => key(row.counterparty)))
  const names = [...new Set(rows.filter(row => ids.has(row.id)).map(row => key(row.counterparty)))].filter(name => name && !visible.has(name))
  return text => !visible.has(key(text)) && names.some(name => name === key(text) || [...name].length > 1 && plain(text).includes(name))
}

type Row = { id: string; mergedIntoId: string | null; parentId: string | null; counterparty: string }

/** All rows with what belongs together: a payment with its copies, and its refunds and fees. */
class Rows {
  private readonly byId: Map<string, Row>
  private readonly groups = new Map<string, Row[]>()
  private readonly children = new Map<string, string[]>()

  private constructor(readonly rows: Row[], readonly merchants: Merchants) {
    this.byId = new Map(rows.map(row => [row.id, row]))
    const add = <T>(map: Map<string, T[]>, key: string, value: T) => { map.set(key, [...map.get(key) ?? [], value]) }
    for (const row of rows) {
      add(this.groups, this.root(row.id), row)
      if (row.parentId) add(this.children, this.root(row.parentId), this.root(row.id))
    }
  }

  static async load(db: Db) {
    const rows = await db.transaction.findMany({
      select: { id: true, mergedIntoId: true, parentId: true, counterparty: true, sourceRecord: { select: { source: true } } }, orderBy: { id: 'asc' },
    })
    return new Rows(rows, new Merchants(rows.map(row => ({ counterparty: row.counterparty, source: row.sourceRecord?.source ?? null }))))
  }

  /** The visible row of a payment. */
  root(id: string) {
    const seen = new Set<string>()
    for (let next = this.byId.get(id)?.mergedIntoId; next && !seen.has(next); next = this.byId.get(next)?.mergedIntoId) {
      seen.add(next)
      id = next
    }
    return id
  }

  members(root: string) { return this.groups.get(root) ?? [] }
  merchant(row: Row) { return this.merchants.of(row.counterparty) }

  find(id: string) {
    const row = this.byId.get(this.root(id))
    if (!row) throw new NotFoundException('Transaction not found')
    return row
  }

  /** The payments of these rows and everything that belongs to them, each by its visible row. */
  family(ids: string[]) {
    const roots = new Set(ids.map(id => this.root(id)))
    for (const root of roots) for (const child of this.children.get(root) ?? []) roots.add(child)
    return roots
  }
}

async function mark(tx: Db, ids: string[], hiddenAt: Date | null) {
  for (let start = 0; start < ids.length; start += 400) {
    const batch = ids.slice(start, start + 400)
    await tx.hiddenTransaction.deleteMany({ where: { transactionId: { in: batch } } })
    await tx.hiddenTransaction.createMany({ data: batch.map(transactionId => ({ transactionId, hiddenAt })) })
  }
}

/** What an import adds to a hidden payment or merchant is hidden before anyone can see it. */
export async function spreadHiding(tx: Db) {
  const [marks, automatic] = await Promise.all([tx.hiddenTransaction.findMany(), tx.hiddenMerchant.findMany()])
  if (!marks.length && !automatic.length) return
  const ledger = await Rows.load(tx)
  const state = new Map(marks.map(item => [item.transactionId, item.hiddenAt !== null]))
  const merchants = new Set(automatic.map(item => ledger.merchants.of(item.merchant)))
  const decided = new Map<string, boolean>()
  const decide = (root: string): boolean => {
    const before = decided.get(root)
    if (before !== undefined) return before
    decided.set(root, false)
    const members = ledger.members(root)
    const known = members.flatMap(row => state.get(row.id) ?? [])
    // What the owner said about a payment also holds for a new copy of it.
    const hidden = known.length ? known.includes(true)
      : members.some(row => merchants.has(ledger.merchant(row)) || row.parentId !== null && decide(ledger.root(row.parentId)))
    decided.set(root, hidden)
    return hidden
  }
  const hide: string[] = []
  const keep: string[] = []
  for (const { id } of ledger.rows) {
    const root = ledger.root(id)
    if (decide(root)) {
      if (!state.get(id)) hide.push(id)
    } else if (!state.has(id) && ledger.members(root).some(row => state.has(row.id))) keep.push(id)
  }
  await mark(tx, hide, new Date())
  await mark(tx, keep, null)
}

export const hidingStage: EventStage = {
  async run(tx, changedIds) {
    if (changedIds.length) await spreadHiding(tx)
    return changedIds
  },
}

/** Hides or shows a payment with everything that belongs to it, on request also all others of its merchant from now on. */
export async function setHidden(tx: Db, id: string, hidden: boolean, wholeMerchant: boolean) {
  const ledger = await Rows.load(tx)
  let ids = [ledger.find(id).id]
  if (wholeMerchant) {
    const merchant = ledger.merchant(ledger.find(id))
    if (!merchant) throw new BadRequestException('This row does not name a merchant')
    const same = (await tx.hiddenMerchant.findMany()).map(item => item.merchant).filter(item => ledger.merchants.of(item) === merchant)
    if (!hidden) await tx.hiddenMerchant.deleteMany({ where: { merchant: { in: same } } })
    else {
      if (!same.length) await tx.hiddenMerchant.create({ data: { merchant: merchantKey(merchant)! } })
      ids = ledger.rows.filter(row => ledger.merchant(row) === merchant).map(row => row.id)
    }
  }
  await mark(tx, [...ledger.family(ids)].flatMap(root => ledger.members(root).map(row => row.id)), hidden ? new Date() : null)
}

/** What the page has to say before it hides or shows a row. */
export async function describeHiding(tx: Db, id: string): Promise<TransactionHiding> {
  const [ledger, hidden, automatic] = await Promise.all([Rows.load(tx), hiddenIds(tx), tx.hiddenMerchant.findMany()])
  const row = ledger.find(id)
  const merchant = ledger.merchant(row)
  const own = ledger.family([row.id])
  const same = merchant ? ledger.rows.filter(item => ledger.merchant(item) === merchant && !hidden.has(item.id)).map(item => item.id) : []
  const others = new Set(same.map(item => ledger.root(item)).filter(root => !own.has(root)))
  return {
    along: own.size - 1, merchant: merchant && row.counterparty, others: others.size,
    automatic: merchant !== null && automatic.some(item => ledger.merchants.of(item.merchant) === merchant),
  }
}
