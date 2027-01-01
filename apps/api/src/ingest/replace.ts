import type { Replacement } from '@ledger/shared'
import type { Prisma } from '../generated/client'
import { hiddenIds } from '../modules/hidden/hidden'
import { digest, type ParsedFile } from './archive'
import { deleteTransaction, observationId, rebuildRows, reconcile, recordsOf, storeRows } from './ledger'
import type { StoredCoverage } from './logins'
import type { BillRow } from './parser'
import { loanField, otherField } from './providers/booking'
import { type Earlier, type Exchange, exchangeFor, withholdCovered } from './providers/overlap'

// The days that a file covers completely are booked from it, instead of from another format of the same account. A payment that
// both have keeps its transaction, and with it everything the owner said. Only what the file does not have goes.

type Tx = Prisma.TransactionClient
const batched = function* <T>(items: T[], size = 400) { for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size) }

interface Plan extends Exchange {
  ids: Map<BillRow, string>
  /** removed records whose payment the daily mail also has, with its record. It has the payment again. */
  daily: Map<string, string>
  shown: Replacement
}

/** What the owner said about a payment, in the words of the page. another: that it is not the same as the one it was asked about, onlyState: that no other correction is there. */
async function saidAbout(tx: Tx, id: string) {
  const [note, decisions, corrections, refunds, trades] = await Promise.all([
    tx.transactionAnnotation.findUnique({ where: { transactionId: id } }),
    tx.matchDecision.count({ where: { OR: [{ winnerId: id }, { loserId: id }], status: { not: 'auto' } } }),
    tx.ownerCorrection.findMany({ where: { eventId: id } }),
    tx.ownerCorrection.count({ where: { field: 'parent', value: id } }),
    tx.holdingTrade.count({ where: { cashTransactionId: id } }),
  ])
  const lost = [note?.userCategory && '分类', note?.note && '备注', decisions && '合并', corrections.length > 0 && '账户或状态的更正', refunds && '关联的退款', trades && '关联的基金交易']
    .filter(item => typeof item === 'string')
  return { lost, another: corrections.some(item => item.field === 'state' && item.value === 'posted'), onlyState: corrections.every(item => item.field === 'state') }
}

export async function planReplacement(tx: Tx, { hash, statement }: ParsedFile, earlier: Earlier[]): Promise<Plan> {
  const ids = new Map(recordsOf(statement).map(({ row, record }) => [row, record.id]))
  const exchange = await exchangeFor(tx, statement, earlier, ids)
  const daily = new Map<string, string>()
  for (const batch of batched(exchange.removed)) {
    for (const { id, confirmedById } of await tx.sourceRecord.findMany({ where: { confirmedById: { in: batch } }, select: { id: true, confirmedById: true } })) daily.set(confirmedById!, id)
  }
  const gone = exchange.removed.filter(id => !daily.has(id))
  // The question about these records had a payment of its own. The file shows that it is the same as the other one, which stays.
  const repeated = [...exchange.repeated].filter(([id]) => !daily.has(id))
  const asked = new Map([...exchange.pairs.flatMap(({ row, asked, card }) => asked ? [[ids.get(row)!, card] as const] : []), ...repeated])
  const hidden = await hiddenIds(tx)
  const shown: Replacement = { plan: '', kept: exchange.pairs.length + repeated.length + daily.size, added: exchange.added.length + exchange.questions.length + exchange.settled.length, removed: [], hidden: 0, once: [], onceHidden: 0 }
  for (const batch of batched([...new Set([...gone, ...asked.keys()])])) {
    for (const row of await tx.transaction.findMany({ where: { sourceRecordId: { in: batch } }, orderBy: [{ effectiveAt: 'asc' }, { id: 'asc' }] })) {
      const { lost, another, onlyState } = await saidAbout(tx, row.id)
      const payment = { date: row.effectiveAt.slice(0, 10), name: row.counterparty || row.description, cents: Number(row.amountCents), currency: row.currency, lost }
      const card = asked.get(row.sourceRecordId!)
      if (card !== undefined && another) {
        if (hidden.has(row.id)) shown.onceHidden++
        else shown.once.push({ ...payment, card, lost: onlyState ? lost.filter(item => item !== '账户或状态的更正') : lost })
        continue
      }
      if (card !== undefined && !lost.some(item => item !== '账户或状态的更正')) continue
      if (hidden.has(row.id)) shown.hidden++
      else shown.removed.push(payment)
    }
  }
  for (const list of [shown.removed, shown.once]) list.sort((a, b) => a.date.localeCompare(b.date))
  // The owner agrees to this and to nothing else. Whatever changes in between is shown first.
  const { pairs, added, questions, settled, removed } = exchange
  shown.plan = digest(JSON.stringify([hash, pairs.map(({ row, from }) => [ids.get(row), from]), [added, questions, settled].map(rows => rows.map(row => ids.get(row))), removed, [...daily], shown]))
  return { ...exchange, ids, daily, shown }
}

/** Takes a transaction out of the books. Returns the others that it can have changed, which have to be read again from their files. */
async function discard(tx: Tx, id: string) {
  const others = new Set<string>()
  for (const { winnerId, loserId } of await tx.matchDecision.findMany({ where: { OR: [{ winnerId: id }, { loserId: id }] } })) others.add(winnerId).add(loserId)
  for (const { id: child } of await tx.transaction.findMany({ where: { OR: [{ parentId: id }, { mergedIntoId: id }] }, select: { id: true } })) others.add(child)
  for (const { eventId } of await tx.ownerCorrection.findMany({ where: { field: 'parent', value: id } })) others.add(eventId)
  await tx.ownerCorrection.deleteMany({ where: { OR: [{ eventId: id }, { OR: [{ field: 'parent' }, { field: { startsWith: otherField } }, { field: { startsWith: loanField } }], value: id }] } })
  await tx.transactionAnnotation.deleteMany({ where: { transactionId: id } })
  // A hidden payment stays hidden if it ever comes back.
  await deleteTransaction(tx, id)
  others.delete(id)
  return others
}

async function deleteRecord(tx: Tx, id: string) {
  await tx.observation.deleteMany({ where: { sourceRecordId: id } })
  await tx.sourceRecord.delete({ where: { id } })
}

/** The other files say from now on how many of their rows this one replaced, so the owner can take them back in the same way. */
async function countReplaced(tx: Tx, records: string[], removed: Set<string>) {
  const files = new Map<string, { batchId: string; rows: Set<string> }>()
  for (const batch of batched(records)) {
    for (const { statementHash, batchId, sourceRecordId } of await tx.observation.findMany({ where: { sourceRecordId: { in: batch } } })) {
      const key = `${batchId} ${statementHash}`
      files.set(key, { batchId, rows: (files.get(key)?.rows ?? new Set<string>()).add(sourceRecordId) })
    }
  }
  for (const [key, { batchId, rows }] of files) {
    const { coverage } = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId } })
    const items = JSON.parse(coverage ?? '[]') as StoredCoverage[]
    for (const item of items) {
      if (key !== `${batchId} ${item.hash}`) continue
      const { rows: before, unmatched, unclear } = item.overlap ?? { rows: 0, unmatched: 0, unclear: 0 }
      item.overlap = { rows: before + rows.size, unmatched: unmatched + [...rows].filter(id => removed.has(id)).length, unclear }
    }
    await tx.importBatch.update({ where: { id: batchId }, data: { coverage: JSON.stringify(items) } })
  }
}

/** Returns the changed transactions. answered: how many questions of the file are gone. */
export async function replaceFormat(tx: Tx, batchId: string, file: ParsedFile, plan: Plan, earlier: Earlier[]) {
  const { ids, pairs, added, questions, settled, removed, daily } = plan
  const { statement } = file
  const { source } = statement
  const others = new Set<string>()
  const transactionOf = (sourceRecordId: string) => tx.transaction.findUnique({ where: { sourceRecordId }, select: { id: true } })
  async function dropPayment(record: string) {
    const row = await transactionOf(record)
    if (row) for (const id of await discard(tx, row.id)) others.add(id)
    await deleteRecord(tx, record)
  }
  await countReplaced(tx, [...pairs.map(pair => pair.from), ...removed], new Set(removed))
  for (const { row, asked } of pairs) if (asked) await dropPayment(ids.get(row)!)
  for (const row of settled) {
    const id = ids.get(row)!
    // Nothing is left to compare it with, so the answer that it is the same payment would lose it.
    const payment = await transactionOf(id)
    if (payment) await tx.ownerCorrection.deleteMany({ where: { eventId: payment.id, field: 'state' } })
    for (const { id: old, ...item } of await tx.observation.findMany({ where: { sourceRecordId: id } })) {
      const payload = JSON.stringify({ ...JSON.parse(item.payload), unclear: undefined })
      const now = { ...item, payload, id: observationId(item.statementHash, id, payload) }
      await tx.observation.delete({ where: { id: old } })
      await tx.observation.upsert({ where: { id: now.id }, create: now, update: {} })
    }
  }
  const fresh = new Set([...pairs.map(pair => pair.row), ...added, ...questions])
  const unclear = new Set(questions)
  await storeRows(tx, batchId, file, recordsOf(statement).filter(({ row }) => fresh.has(row))
    .map(item => unclear.has(item.row) ? { ...item, payload: JSON.stringify({ ...item.row, unclear: true }) } : item))
  for (const { row, from } of pairs) {
    const id = ids.get(row)!
    await tx.transaction.update({ where: { sourceRecordId: from }, data: { sourceRecordId: id } })
    await tx.sourceRecord.updateMany({ where: { confirmedById: from }, data: { confirmedById: id } })
    await deleteRecord(tx, from)
  }
  for (const id of removed) {
    const mail = daily.get(id)
    if (!mail) {
      await dropPayment(id)
      continue
    }
    await tx.transaction.update({ where: { sourceRecordId: id }, data: { sourceRecordId: mail } })
    await tx.sourceRecord.update({ where: { id: mail }, data: { confirmedById: null } })
    await deleteRecord(tx, id)
  }
  const changed = await reconcile(tx, source, new Set([...[...fresh, ...settled].map(row => ids.get(row)!), ...daily.values()]))
  const left = (await tx.transaction.findMany({ where: { id: { in: [...others] } }, select: { id: true } })).map(row => row.id)
  changed.push(...left, ...await rebuildRows(tx, left))
  // The same count as after an import, for the days that stay with the other format.
  const { overlap } = await withholdCovered(tx, statement, earlier, ids)
  return { changed, overlap, answered: settled.length + pairs.filter(pair => pair.asked).length - questions.length }
}
