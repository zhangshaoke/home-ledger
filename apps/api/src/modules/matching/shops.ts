import type { Prisma } from '../../generated/client'
import { contradictedReason, loanContradicted, loanField, loanKept, otherField, possiblySameReason } from '../../ingest/providers/booking'
import { isShop, type ShopSource, sourcesOf } from '../../ingest/providers/index'
import type { BillRow } from '../../ingest/parser'
import { bankName } from '../../ingest/login-accounts'
import { namesShop, shopCredit, shopWallet } from '../../ingest/shops'
import { isCard } from '../categories/privacy'
import { followLoans, readLoans } from '../loans/books'
import { readRows } from '../metrics/ledger'
import { type Event, type Graph, link, type Pair, pairKey, paidThrough, transitId, unknownReason } from './candidates'
import { merchant, sameMerchant } from './names'
import { project, restore } from './projection'

const dayMs = 86_400_000
const day = (date: string) => Math.floor(Date.parse(date.slice(0, 10)) / dayMs)
const seconds = (date: string) => Date.parse(date.replace(' ', 'T') + (date.length > 10 ? 'Z' : '')) / 1000
/** A bank books a payment up to three days later. A refund can take two weeks from the shop to the card. */
const latest = (kind: string) => kind === 'refund' ? 15 : 3
const earliest = -1

/** refused: the owner said that it is not to be counted, so what the shop lists about it is not either. */
type Row = Event & { sourceRecordId: string; refused?: boolean }
/** A payment of the wallets and banks: its visible row first, then the copies. */
type Payment = Row[]
/** shop: it names the shop itself. named: it names the shop or the seller. */
type Found = { days: number; gap: number; shop: boolean; named: boolean }

const textOf = (row: Event) => `${row.counterparty} ${row.description}`
const legsOf = (row: Event) => row.postings.filter(leg => leg.accountId !== transitId && leg.amountCents !== 0n)
/** The account that the shop says was paid from. Undefined if it names none. */
function paidFrom(row: Event) {
  const credit = shopCredit(row.source as ShopSource).id
  return legsOf(row).find(leg => row.kind !== 'transfer' || leg.accountId !== credit)?.accountId
}
/** Kinds under which a wallet or a bank can have a row of a shop. A bank prints neither a refund nor a repayment to a shop as such. */
const kinds: Record<string, string[]> = { expense: ['expense'], refund: ['refund', 'income'], transfer: ['expense', 'transfer'], income: ['income'] }

/** How a payment fits to what a shop lists, or undefined if they cannot be the same. Only the amount and the name may differ. */
export function compare(row: Event, payment: (Event & { refused?: boolean })[]): Found | undefined {
  const source = row.source as ShopSource
  const [root] = payment
  if (!kinds[row.kind]?.includes(root.kind) || root.currency !== row.currency || root.state === 'voided' && !root.refused || root.reason === 'closed_without_capture_evidence') return
  const known = new Set(payment.flatMap(legsOf).map(leg => leg.accountId))
  const account = paidFrom(row)
  if (account && known.size && !known.has(account)) return
  const wallet = shopWallet(row.method ?? '')
  if (wallet && !payment.some(item => item.source === wallet || paidThrough(item) === wallet) &&
      !payment.every(item => isCard(item.source) && !paidThrough(item))) return
  if (row.kind === 'transfer') {
    // What the bank knows as a transfer already has to lead to this debt, or nowhere yet.
    const others = legsOf(root).filter(leg => leg.accountId !== shopCredit(source).id)
    if (others.length !== 1 || others[0].amountCents >= 0n) return
  }
  const offsets = payment.flatMap(item => [item.effectiveAt, ...item.postings.map(leg => leg.effectiveAt)]).map(date => day(date) - day(row.effectiveAt))
    .filter(days => days >= earliest && days <= latest(row.kind))
  if (!offsets.length) return
  const shop = payment.some(item => namesShop(source, textOf(item)))
  const named = shop || payment.some(item => sameMerchant(merchant(item.counterparty || item.description), merchant(row.counterparty)))
  const timed = payment.filter(item => item.effectiveAt.length > 10 && row.effectiveAt.length > 10).map(item => Math.abs(seconds(item.effectiveAt) - seconds(row.effectiveAt)))
  return { days: Math.min(...offsets.map(Math.abs)), gap: timed.length ? Math.min(...timed) : dayMs, shop, named }
}

/** Whether the shop says or allows that this row of a debit card paid. What names another bank, a credit card or another way of paying does not. */
export function couldPay(row: Event, bank: Event) {
  if (!compare(row, [bank])) return false
  if (paidFrom(row)) return true
  const method = (row.method ?? '').normalize('NFKC').replace(/\s/g, '').replace(/^(?:微信支付|微信|财付通|支付宝)[-—]?/, '')
  const [, printed, credit] = /^([\p{Script=Han}]{2,30}?银行)(信用卡)?/u.exec(method) ?? []
  return printed ? !credit && legsOf(bank).some(leg => leg.accountId.split(':')[1] === bankName(printed)) : /^(?:未知|[-/]|银行卡|储蓄卡|借记卡)?$/.test(method)
}

/**
 * What the owner answered about a row of a shop. joinShops turns an answer into what lasts, because it knows the payments:
 * other: another payment than all in the books that it could be. They are noted, and none of them is joined with the row unasked.
 * apart: still another one, although a later file says that it is the same. They stay apart like what the owner took apart.
 * same: the same one after all. They are joined as if the owner had done it by hand.
 * loan: the payment repays a loan, although the shop shows it as the repayment of its own debt. Then the row of the shop is no money of its own.
 */
export const answerField = 'shop_answer'
export type ShopAnswer = 'other' | 'apart' | 'same' | 'loan'

/** What the owner can join by hand. The pairs themselves are found by joinShops. */
export function linkShops(events: Iterable<Event>, graph: Graph) {
  const all = [...events]
  const shops = all.filter(event => isShop(event.source) && isLive(event))
  if (!shops.length) return
  const byAmount = new Map<bigint, Event[]>()
  for (const event of all) if (!isShop(event.source) && event.sourceRecordId) byAmount.set(event.amountCents, [...byAmount.get(event.amountCents) ?? [], event])
  for (const row of shops) for (const other of byAmount.get(row.amountCents) ?? []) {
    if (compare(row, [other])) link(graph, { id: pairKey(row.id, other.id), winner: other, loser: row, shop: true })
  }
}

/** Whether a row of a shop is a payment. One that waits for an answer of the owner is, until they say that it is not. */
export const isLive = (row: Pick<Event, 'state' | 'reason'>) => row.state === 'posted' || row.state === 'unresolved' && [possiblySameReason, loanContradicted].includes(row.reason ?? '') || row.state === 'voided' && row.reason === loanKept

const changesNothing = (patch: string) => {
  const { after, legs, added } = JSON.parse(patch) as { after: object; legs: unknown[]; added: unknown[] }
  return !Object.keys(after).length && !legs.length && !added.length
}

const ofShop = { sourceRecord: { source: { in: sourcesOf('shop') } } }
export type Joined = Map<string, string>

/**
 * Takes back what the rows of shops changed in the payments they belong to, so that all other pairs are found as if there were no shops.
 * A row that changed nothing stays where it is, because joinShops compares it with the new result. Returns the payment of every row.
 */
export async function withdrawShops(tx: Prisma.TransactionClient): Promise<Joined> {
  const joined: Joined = new Map()
  for (const { id, mergedIntoId } of await tx.transaction.findMany({ where: { ...ofShop, mergedIntoId: { not: null } }, select: { id: true, mergedIntoId: true } })) joined.set(id, mergedIntoId!)
  if (!joined.size) return joined
  for (const decision of await tx.matchDecision.findMany({ where: { status: { not: 'undone' }, patch: { not: null } } })) {
    if (!joined.has(decision.loserId) || changesNothing(decision.patch!)) continue
    joined.set(decision.loserId, `${decision.winnerId} ${decision.patch}`)
    await restore(tx, await tx.transaction.findUnique({ where: { id: decision.winnerId } }) ?? undefined, decision)
    if (decision.status === 'auto') await tx.matchDecision.delete({ where: { id: decision.id } })
    else await tx.matchDecision.update({ where: { id: decision.id }, data: { patch: null } })
  }
  return joined
}

async function load(tx: Prisma.TransactionClient, where: Prisma.TransactionWhereInput) {
  const rows: Row[] = []
  for (let after = ''; ;) {
    const page = await tx.transaction.findMany({ where: { AND: [where, { id: { gt: after }, sourceRecordId: { not: null } }] }, orderBy: { id: 'asc' }, take: 400,
      include: { postings: { orderBy: { id: 'asc' } }, sourceRecord: { select: { source: true } } } })
    for (const { sourceRecord, ...row } of page) rows.push({ ...row, sourceRecordId: row.sourceRecordId!, source: sourceRecord!.source,
      // The first leg tells later whether the row was read again. One that a match added would not.
      postings: row.postings.sort((a, b) => Number(a.id.startsWith('match:')) - Number(b.id.startsWith('match:'))) })
    if (page.length < 400) return rows
    after = page[page.length - 1].id
  }
}

/** The payments that repay a loan, by what the owner said, with the loan. */
async function ofLoans(tx: Prisma.TransactionClient) {
  const loans = await readLoans(tx)
  if (!loans.list.length) return new Map<string, string>()
  const [rows, legs, accounts, snapshots] = await readRows(tx)
  return followLoans({ rows, legs, accounts, snapshots, loans }).belongs
}

/** The payments of wallets and banks near these rows of shops, by their visible row. */
async function paymentsNear(tx: Prisma.TransactionClient, rows: Row[]) {
  const payments = new Map<string, Payment>()
  if (!rows.length) return payments
  const days = rows.map(row => row.effectiveAt.slice(0, 10)).sort()
  const shift = (date: string, by: number) => new Date(Date.parse(date) + by * dayMs).toISOString().slice(0, 10)
  // A copy can be a few days from its payment.
  const near = await load(tx, { NOT: ofShop, kind: { in: ['expense', 'refund', 'income', 'transfer'] }, effectiveAt: { gte: shift(days[0], -10), lt: shift(days[days.length - 1], 30) } })
  const byId = new Map(near.map(row => [row.id, row]))
  for (const row of near) if (!row.mergedIntoId) payments.set(row.id, [row])
  for (const row of near) if (row.mergedIntoId) payments.get(rootOf(row, byId))?.push(row)
  return payments
}

type Option = Found & { row: Row; payment: Payment }
const byTime = (a: Option, b: Option) => a.row.effectiveAt.localeCompare(b.row.effectiveAt) || a.payment[0].effectiveAt.localeCompare(b.payment[0].effectiveAt) ||
  a.row.id.localeCompare(b.row.id) || a.payment[0].id.localeCompare(b.payment[0].id)
const byDistance = (a: Option, b: Option) => a.days - b.days || a.gap - b.gap || Number(b.payment[0].state === 'posted') - Number(a.payment[0].state === 'posted') || byTime(a, b)
function pick(options: Option[]) {
  const taken = new Set<string>()
  return options.filter(({ row, payment: [root] }) => {
    if (taken.has(row.id) || taken.has(root.id)) return false
    taken.add(row.id).add(root.id)
    return true
  })
}

/**
 * Joins what a shop lists with the payment that a wallet or a bank already has. The payment stays the visible row with everything the
 * owner said about it, and the row of the shop becomes a copy that adds the goods and the order. A row without such a payment counts by
 * itself. If there is one that could be it, but for another amount or without the name of the shop, the owner is asked and the row does not
 * count before. Runs after the pairs of the wallets and banks and decides everything anew, so the order of imports does not matter.
 * Returns the payment of every row, and the refunds that now have their purchase from the shop.
 * exchanged: rows of a bank that the owner called an exchange. Whether the shop has the same money is a question of its own.
 */
export async function joinShops(tx: Prisma.TransactionClient, exchanged = new Set<string>()) {
  const joined: Joined = new Map()
  const linked = new Set<string>()
  const changed = new Set<string>()
  const all = await load(tx, ofShop)
  if (!all.length) return { joined, linked, changed }
  const rows = all.filter(isLive)
  const payments = await paymentsNear(tx, rows)
  const corrected = await tx.ownerCorrection.findMany({ where: { field: 'state' } })
  const refused = new Set(corrected.flatMap(item => item.value === 'voided' ? [item.eventId] : []))
  for (const row of [...payments.values()].flat()) row.refused = refused.has(row.id)

  const ids = new Set(all.map(row => row.id))
  const decisions = (await tx.matchDecision.findMany()).filter(item => ids.has(item.loserId))
  const apart = new Set(decisions.filter(item => item.status === 'undone').map(item => `${item.winnerId} ${item.loserId}`))
  const active = new Map(decisions.filter(item => item.status !== 'undone').map(item => [item.loserId, item]))
  // A refund points to the visible row of its purchase. Here it is the row of the shop again.
  const shown = new Map([...active.values()].map(item => [item.winnerId, item.loserId]))
  const purchaseOf = ({ parentId }: Row) => parentId && !ids.has(parentId) ? shown.get(parentId) ?? parentId : parentId
  const said = new Map(corrected.filter(item => ids.has(item.eventId)).map(item => [item.eventId, item.value]))

  const answers = new Map<string, string>()
  const others = new Map<string, Set<string>>()
  /** Payments that stay with their loan, whatever the row of the shop says. */
  const kept = new Map<string, Set<string>>()
  for (const { eventId, field, value } of await tx.ownerCorrection.findMany({ where: { OR: [{ field: answerField }, { field: { startsWith: otherField } }, { field: { startsWith: loanField } }] } })) {
    if (field === answerField) answers.set(eventId, value)
    else if (field.startsWith(loanField)) kept.set(eventId, (kept.get(eventId) ?? new Set()).add(value))
    else others.set(eventId, (others.get(eventId) ?? new Set()).add(value))
  }
  for (const row of rows) {
    if (answers.get(row.id) !== 'other') continue
    const fits = [...payments.values()].filter(payment => payment[0].amountCents === row.amountCents || compare(row, payment)?.named)
    const ids = fits.flat().map(member => member.id).filter(id => !exchanged.has(id))
    await tx.ownerCorrection.deleteMany({ where: { eventId: row.id, field: { startsWith: otherField } } })
    if (ids.length) await tx.ownerCorrection.createMany({ data: ids.map((value, i) => ({ eventId: row.id, field: otherField + i, value })) })
    others.set(row.id, new Set(ids))
  }

  const result = new Map<string, Payment>()
  const used = new Set<string>()
  const take = ({ row, payment }: Pick<Option, 'row' | 'payment'>) => { result.set(row.id, payment); used.add(payment[0].id) }
  for (const row of rows) {
    const decision = active.get(row.id)
    if (decision?.status !== 'confirmed') continue
    const payment = [...payments.values()].find(members => members.some(member => member.id === decision.winnerId))
    if (!payment || used.has(payment[0].id)) continue
    take({ row, payment })
    // The owner said that it repays the debt at the shop, so it repays no loan.
    if (row.kind === 'transfer') await dropLoan(tx, payment)
  }
  const loans = rows.some(row => row.kind === 'transfer' && !result.has(row.id)) ? await ofLoans(tx) : new Map<string, string>()
  const byAmount = new Map<bigint, Payment[]>()
  for (const payment of payments.values()) byAmount.set(payment[0].amountCents, [...byAmount.get(payment[0].amountCents) ?? [], payment])
  const wasParted = (row: Row, payment: Payment) => payment.some(member => apart.has(`${member.id} ${row.id}`))
  const groups = new Map<string, Option[]>()
  /** What speaks against the answer that a row is another payment, the closest first. */
  const against = new Map<string, Option[]>()
  /** The same for the answer that a payment repays a loan. */
  const lent = new Map<string, Option[]>()
  for (const row of rows) if (!result.has(row.id)) for (const payment of byAmount.get(row.amountCents) ?? []) {
    const found = used.has(payment[0].id) || wasParted(row, payment) ? undefined : compare(row, payment)
    if (!found) continue
    // What the owner said about the loan holds, also when no file names the shop any more.
    const stays = row.kind === 'transfer' && loans.has(payment[0].id) && payment.some(member => kept.get(row.id)?.has(member.id))
    if (!found.named && !stays) continue
    // A shop that names the account says that it was paid after all, which is a question.
    if (payment[0].refused && (paidFrom(row) || others.get(row.id)?.has(payment[0].id))) continue
    if (payment.some(member => others.get(row.id)?.has(member.id))) {
      against.set(row.id, [...against.get(row.id) ?? [], { ...found, row, payment }].sort(byDistance))
      continue
    }
    if (row.kind === 'transfer' && loans.has(payment[0].id)) {
      lent.set(row.id, [...lent.get(row.id) ?? [], { ...found, row, payment }].sort(byDistance))
      continue
    }
    const key = `${row.source} ${row.amountCents}`
    groups.set(key, [...groups.get(key) ?? [], { ...found, row, payment }])
  }
  for (const [id, options] of [...against, ...[...lent].filter(([id]) => !against.has(id))]) {
    const answer = answers.get(id)
    if (answer === 'same') {
      const option = options.find(({ payment }) => !used.has(payment[0].id))
      if (!option) continue
      const data = { winnerId: option.payment[0].id, loserId: id, status: 'confirmed', patch: null }
      active.set(id, await tx.matchDecision.upsert({ where: { id: pairKey(id, data.winnerId) }, update: data, create: { id: pairKey(id, data.winnerId), ...data } }))
      take(option)
      if (option.row.kind === 'transfer') await dropLoan(tx, option.payment)
    } else if (answer === 'loan') {
      const ids = options.flatMap(option => option.payment).map(member => member.id).filter(member => !kept.get(id)?.has(member))
      const first = kept.get(id)?.size ?? 0
      await tx.ownerCorrection.createMany({ data: ids.map((value, i) => ({ eventId: id, field: loanField + (first + i), value })) })
      kept.set(id, new Set([...kept.get(id) ?? [], ...ids]))
    } else if (answer === 'apart') {
      for (const { id: winnerId } of options.flatMap(option => option.payment)) {
        const data = { winnerId, loserId: id, status: 'undone', patch: null }
        await tx.matchDecision.upsert({ where: { id: pairKey(id, winnerId) }, update: data, create: { id: pairKey(id, winnerId), ...data } })
      }
      against.delete(id)
      lent.delete(id)
    }
  }
  if (answers.size) await tx.ownerCorrection.deleteMany({ where: { field: answerField } })
  for (const options of groups.values()) {
    // In the order of time the most rows find their payment. That matters only if the closest days would leave some alone.
    const free = options.filter(({ payment }) => !used.has(payment[0].id))
    const [closest, inOrder] = [pick([...free].sort(byDistance)), pick([...free].sort(byTime))]
    for (const option of inOrder.length > closest.length ? inOrder : closest) take(option)
  }

  const named = new Map<string, Payment[]>()
  for (const payment of payments.values()) if (!used.has(payment[0].id)) for (const source of sourcesOf('shop') as ShopSource[]) {
    if (payment.some(item => namesShop(source, textOf(item)))) named.set(source, [...named.get(source) ?? [], payment])
  }
  /** Rows that do not count: what the shop lists is the money of a loan, as the owner said, or may be. */
  const withheld = new Map<string, string>()
  for (const [id, options] of lent) {
    const free = result.has(id) || against.has(id) ? [] : options.filter(({ payment }) => !used.has(payment[0].id))
    // As long as the payment of the answer is there, the row stays with it, whatever else it could be.
    if (free.length) withheld.set(id, free.some(({ payment }) => payment.some(member => kept.get(id)?.has(member.id))) ? loanKept : loanContradicted)
  }
  const unclear = new Set<string>()
  for (const row of [...rows].sort((a, b) => Number(a.kind === 'refund') - Number(b.kind === 'refund'))) {
    if (result.has(row.id) || said.has(row.id) || withheld.get(row.id) === loanContradicted) continue
    const parent = purchaseOf(row)
    // What is not counted as paid cannot count as returned.
    const waits = row.kind === 'refund' && parent && (unclear.has(parent) || said.get(parent) === 'voided')
    const near = (payment: Payment) => used.has(payment[0].id) || wasParted(row, payment) || payment.some(member => kept.get(row.id)?.has(member.id)) && loans.has(payment[0].id) ? undefined : compare(row, payment)
    const like = () => (byAmount.get(row.amountCents) ?? []).some(payment => { const found = near(payment); return found && (found.named || found.days <= 1) }) ||
      row.kind !== 'transfer' && (named.get(row.source) ?? []).some(near)
    if (waits || like()) {
      unclear.add(row.id)
      withheld.delete(row.id)
    }
  }
  const contradicted = new Set([...against].filter(([id, options]) => !result.has(id) && options.some(({ payment }) => !used.has(payment[0].id))).map(([id]) => id))

  for (const row of all) {
    const payment = result.get(row.id)
    const old = active.get(row.id)
    const purchase = purchaseOf(row)
    const parentId = purchase && (result.get(purchase)?.[0].id ?? purchase)
    const pair = payment && pairOf(row, payment[0], parentId)
    const stays = pair && old?.winnerId === pair.winner.id && old.patch !== null && row.mergedIntoId === pair.winner.id && !pair.transfer && !pair.kind &&
      (!pair.parentId || pair.parentId === pair.winner.parentId)
    if (old && !stays) {
      await restore(tx, await tx.transaction.findUnique({ where: { id: old.winnerId } }) ?? undefined, old)
      if (old.status === 'auto') await tx.matchDecision.delete({ where: { id: old.id } })
      else await tx.matchDecision.update({ where: { id: old.id }, data: { patch: null } })
    } else if (!old && row.mergedIntoId) await tx.transaction.update({ where: { id: row.id }, data: { mergedIntoId: null } })
    const open = unclear.has(row.id) ? possiblySameReason : withheld.get(row.id)
    if (isLive(row) && (open ? row.reason !== open || row.state === 'posted' : row.state !== 'posted')) {
      await tx.transaction.update({ where: { id: row.id }, data: open ? { state: open === loanKept ? 'voided' : 'unresolved', reason: open } : { state: 'posted', reason: reasonOf(row) } })
      changed.add(row.id)
    } else if (contradicted.has(row.id) !== (row.reason === contradictedReason)) {
      await tx.transaction.update({ where: { id: row.id }, data: { reason: contradicted.has(row.id) ? contradictedReason : reasonOf(row) } })
      changed.add(row.id)
    }
    if (parentId !== row.parentId) {
      await tx.transaction.update({ where: { id: row.id }, data: { parentId } })
      changed.add(row.id)
    }
    if (!pair) continue
    if (!stays) await project(tx, { ...pair, id: old?.status === 'confirmed' ? old.id : pair.id }, old?.status === 'confirmed' ? 'confirmed' : 'auto')
    const { patch } = await tx.matchDecision.findUniqueOrThrow({ where: { id: old && stays || old?.status === 'confirmed' ? old.id : pair.id } })
    joined.set(row.id, changesNothing(patch!) ? pair.winner.id : `${pair.winner.id} ${patch}`)
    if (pair.parentId) linked.add(pair.winner.id)
  }
  return { joined, linked, changed }
}

/** What the owner said about a loan goes, with every copy of the payment. */
const dropLoan = (tx: Prisma.TransactionClient, payment: Payment) => tx.loanChoice.deleteMany({ where: { transactionId: { in: payment.map(member => member.id) }, loanId: { not: null } } })

/** For rows of a shop that speak against a loan: the payment, the name of the loan, the file, and whether the owner has hidden the payment. */
export async function loanDoubts(tx: Prisma.TransactionClient, ids: string[], hidden: Set<string>) {
  const result = new Map<string, { file: string | null; loan: string; debt: string; paymentId: string; hidden: boolean }>()
  if (!ids.length) return result
  const rows = await load(tx, { id: { in: ids } })
  const [payments, loans] = [await paymentsNear(tx, rows), await ofLoans(tx)]
  const kept = new Set((await tx.ownerCorrection.findMany({ where: { eventId: { in: ids }, field: { startsWith: loanField } } })).map(item => `${item.eventId} ${item.value}`))
  const apart = new Set((await tx.matchDecision.findMany({ where: { loserId: { in: ids }, status: 'undone' } })).map(item => `${item.loserId} ${item.winnerId}`))
  for (const row of rows) {
    const [option] = [...payments.values()].flatMap((payment): Option[] => {
      const found = loans.has(payment[0].id) && payment[0].amountCents === row.amountCents && !payment.some(member => kept.has(`${row.id} ${member.id}`) || apart.has(`${row.id} ${member.id}`)) ? compare(row, payment) : undefined
      return found?.named ? [{ ...found, row, payment }] : []
    }).sort(byDistance)
    if (!option) continue
    const account = await tx.account.findUniqueOrThrow({ where: { id: loans.get(option.payment[0].id)! } })
    const first = await tx.observation.findFirst({ where: { sourceRecordId: row.sourceRecordId }, orderBy: [{ batch: { createdAt: 'asc' } }, { id: 'asc' }], select: { batch: { select: { filename: true } } } })
    result.set(row.id, { file: first?.batch.filename ?? null, loan: account.name, debt: shopCredit(row.source as ShopSource).name, paymentId: option.payment[0].id, hidden: option.payment.some(member => hidden.has(member.id)) })
  }
  return result
}

/** What is open about a row that counts by itself. */
export const reasonOf = (row: Pick<Event, 'kind' | 'parentId' | 'postings'>) => row.kind === 'transfer' ? row.postings.some(leg => leg.accountId === transitId) ? unknownReason : null
  : !row.postings.length ? 'unknown_funding_account' : row.kind === 'refund' && !row.parentId ? 'unlinked_refund' : null

/** For rows whose answer a later file contradicts: that file, and whether the owner has hidden the payment it speaks of. */
export async function contradictions(tx: Prisma.TransactionClient, ids: string[], hidden: Set<string>) {
  const result = new Map<string, { file: string | null; hidden: boolean; loan: string | null }>()
  const loans = ids.length ? await ofLoans(tx) : new Map<string, string>()
  for (const id of ids) {
    const row = await tx.transaction.findUniqueOrThrow({ where: { id }, include: { sourceRecord: { select: { source: true } } } })
    const members = new Set((await tx.ownerCorrection.findMany({ where: { eventId: id, field: { startsWith: otherField } } })).map(item => item.value))
    // The copies of a payment point to its visible row, in one or more steps.
    for (let size = 0; size < members.size;) {
      size = members.size
      for (const item of await tx.transaction.findMany({ where: { NOT: ofShop, OR: [{ id: { in: [...members] } }, { mergedIntoId: { in: [...members] } }] }, select: { id: true, mergedIntoId: true } })) {
        members.add(item.id)
        if (item.mergedIntoId) members.add(item.mergedIntoId)
      }
    }
    const names = (text: { counterparty: string; description: string }) => namesShop(row.sourceRecord!.source as ShopSource, `${text.counterparty} ${text.description}`) ||
      sameMerchant(merchant(text.counterparty || text.description), merchant(row.counterparty))
    const payments = await tx.transaction.findMany({ where: { id: { in: [...members] }, amountCents: row.amountCents }, select: { id: true, sourceRecordId: true } })
    const observed = await tx.observation.findMany({ where: { sourceRecordId: { in: payments.flatMap(item => item.sourceRecordId ?? []) } }, include: { batch: { select: { filename: true, createdAt: true } } } })
    const first = observed.filter(item => names(JSON.parse(item.payload) as BillRow)).sort((a, b) => a.batch.createdAt.getTime() - b.batch.createdAt.getTime() || a.id.localeCompare(b.id)).at(0)
    const loan = payments.flatMap(item => loans.get(item.id) ?? [])[0]
    result.set(id, { file: first?.batch.filename ?? null, hidden: payments.some(item => hidden.has(item.id)), loan: row.kind === 'transfer' && loan ? (await tx.account.findUniqueOrThrow({ where: { id: loan } })).name : null })
  }
  return result
}

/** parentId: the visible row of the purchase that a refund belongs to. */
function pairOf(row: Row, winner: Row, parentId: string | null): Pair {
  const pair: Pair = { id: pairKey(row.id, winner.id), winner, loser: row, shop: true, ...(row.kind === 'refund' && parentId && { parentId }) }
  if (row.kind !== 'transfer') return row.kind === winner.kind ? pair : { ...pair, kind: row.kind }
  const credit = shopCredit(row.source as ShopSource).id
  const home = legsOf(winner).find(leg => leg.accountId !== credit)!
  return { ...pair, kind: 'transfer', transfer: { home, away: row.postings.find(leg => leg.accountId === credit)! } }
}

function rootOf(row: Row, byId: Map<string, Row>) {
  const seen = new Set<string>()
  let id = row.id
  for (let next = row.mergedIntoId; next && !seen.has(next); next = byId.get(next)?.mergedIntoId ?? null) {
    seen.add(next)
    id = next
  }
  return id
}
