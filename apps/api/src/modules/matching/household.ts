import type { Prisma } from '../../generated/client'
import { otherPayer } from '../../ingest/ledger'
import { isWallet, sharedWallets } from '../../ingest/login-accounts'
import { type Event, type Graph, link, pairKey, type Pair, transitId } from './candidates'
import { merchant, sameMerchant } from './names'
import { project, restore } from './projection'

type Row = Pick<Event, 'id' | 'kind' | 'state' | 'currency' | 'amountCents' | 'effectiveAt' | 'category' | 'counterparty' | 'description' | 'merchantRef' | 'method' | 'source'> &
  { sourceAccount?: string; providerId?: string | null }
/** Rows of two people in the books, both of Alipay or both of WeChat. */
export const isHousehold = (a?: Pick<Row, 'source' | 'sourceAccount'>, b?: Pick<Row, 'source' | 'sourceAccount'>) =>
  Boolean(a && b && isWallet(a.source) && a.source === b.source && a.sourceAccount !== b.sourceAccount)

const seconds = (row: Row) => Date.parse(row.effectiveAt.replace(' ', 'T') + (row.effectiveAt.length > 10 ? 'Z' : '')) / 1000
const isPaidByOther = (row: Row) => otherPayer(row.source, row.method ?? '') !== null
const forFamily = (row: Row) => /亲情卡|亲友代付/.test(`${row.category} ${row.description}`)
/** Both wallets print one number for it. */
const sameNumber = (a: Row, b: Row) => Boolean(a.providerId && a.providerId === b.providerId || a.merchantRef && a.merchantRef === b.merchantRef)
const minute = 60
const day = 86_400

/** The one who paid first, or undefined when the two rows cannot be the same money. */
function sides(a: Row, b: Row): { winner: Row; loser: Row; kind: 'transfer' | 'paid' } | undefined {
  if (!isHousehold(a, b) || a.currency !== b.currency || a.amountCents !== b.amountCents || a.state === 'voided' || b.state === 'voided') return
  if (isPaidByOther(a) !== isPaidByOther(b)) {
    const [winner, loser] = isPaidByOther(a) ? [b, a] : [a, b]
    return winner.kind === loser.kind && ['expense', 'refund'].includes(winner.kind) ? { winner, loser, kind: 'paid' } : undefined
  }
  if (isPaidByOther(a) || a.state !== 'posted' || b.state !== 'posted') return
  const [winner, loser] = a.kind === 'expense' ? [a, b] : [b, a]
  return winner.kind === 'expense' && loser.kind === 'income' ? { winner, loser, kind: 'transfer' } : undefined
}

/**
 * How sure it is that two rows are the same money. Smaller is better, undefined is no evidence.
 * Names prove nothing between two people: nicknames differ and other people have the same name.
 */
function evidence({ winner, loser, kind }: NonNullable<ReturnType<typeof sides>>) {
  if (sameNumber(winner, loser)) return 0
  const gap = Math.abs(seconds(winner) - seconds(loser))
  if (kind === 'transfer') return gap <= minute && [winner, loser].every(row => /转账|红包/.test(row.category ?? '')) ? 1 + gap : undefined
  if (forFamily(winner) && gap <= day) return 1 + gap
  const name = (row: Row) => merchant(row.counterparty || row.description)
  return gap <= 5 * minute && sameMerchant(name(winner), name(loser)) ? 1 + day + gap : undefined
}

/** Whether the files alone show that the first row was paid by the other person with the second one. */
export function isPaidBy(row: Row, other: Row) {
  const pair = sides(row, other)
  return pair?.kind === 'paid' && pair.loser === row && evidence(pair) !== undefined
}

/** What the owner can join by hand: the same amount within the days a transfer or a payment by somebody else can take. */
export function linkHousehold(events: Iterable<Event>, graph: Graph) {
  const byAmount = new Map<string, Event[]>()
  for (const event of events) {
    if (!isWallet(event.source) || event.kind === 'transfer') continue
    const key = `${event.source} ${event.amountCents}`
    const list = byAmount.get(key)
    if (list) list.push(event)
    else byAmount.set(key, [event])
  }
  for (const list of byAmount.values()) {
    if (new Set(list.map(event => event.sourceAccount)).size < 2) continue
    for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) {
      const found = sides(a, b)
      if (found && Math.abs(seconds(a) - seconds(b)) <= 3 * day) link(graph, { id: pairKey(a.id, b.id), winner: found.winner as Event, loser: found.loser as Event, household: true })
    }
  }
}

const include = { postings: { orderBy: { id: 'asc' } }, sourceRecord: { select: { source: true, sourceAccount: true, providerId: true } } } as const
export async function householdDecisions(tx: Prisma.TransactionClient) {
  if (!(await sharedWallets(tx)).length) return []
  const all = await tx.matchDecision.findMany()
  const ids = [...new Set(all.flatMap(item => [item.winnerId, item.loserId]))]
  const rows = new Map<string, { source: string; sourceAccount: string }>()
  for (let i = 0; i < ids.length; i += 400) {
    for (const { id, sourceRecord } of await tx.transaction.findMany({ where: { id: { in: ids.slice(i, i + 400) } }, select: { id: true, sourceRecord: { select: { source: true, sourceAccount: true } } } })) {
      if (sourceRecord) rows.set(id, sourceRecord)
    }
  }
  return all.filter(item => isHousehold(rows.get(item.winnerId), rows.get(item.loserId)))
}

/** Every row stands alone again. joinHousehold decides anew, so the order of imports does not matter. */
export async function withdrawHousehold(tx: Prisma.TransactionClient) {
  const joined = new Map<string, string>()
  for (const decision of await householdDecisions(tx)) {
    if (decision.status === 'undone') continue
    if (decision.patch) {
      joined.set(decision.loserId, decision.winnerId)
      await restore(tx, await tx.transaction.findUnique({ where: { id: decision.winnerId } }) ?? undefined, decision)
    }
    if (decision.status === 'auto') await tx.matchDecision.delete({ where: { id: decision.id } })
    else await tx.matchDecision.update({ where: { id: decision.id }, data: { patch: null } })
  }
  return joined
}

/**
 * Money from one person to the other is one transfer, and a payment with the 亲情卡 of the other counts once, where it was paid.
 * Runs after all other pairs, on the rows as they are then.
 */
export async function joinHousehold(tx: Prisma.TransactionClient) {
  const joined = new Map<string, string>()
  const shared = await sharedWallets(tx)
  if (!shared.length) return joined
  // Prisma asks for the ordered postings with one parameter for each row, so the rows come in pages.
  const page = (after: string) => tx.transaction.findMany({
    where: { id: { gt: after }, mergedIntoId: null, state: { not: 'voided' }, kind: { in: ['expense', 'refund', 'income'] }, sourceRecord: { source: { in: shared } } }, include, orderBy: { id: 'asc' }, take: 400,
  })
  const found: Awaited<ReturnType<typeof page>> = []
  for (let next = await page(''); next.length; next = await page(next[next.length - 1].id)) found.push(...next)
  const rows = new Map(found.map(({ sourceRecord, postings, ...row }) => [row.id, { ...row, ...sourceRecord!,
    // The first leg tells later whether the row was read again. One that a match added would not.
    postings: postings.sort((a, b) => Number(a.id.startsWith('match:')) - Number(b.id.startsWith('match:'))) }]))
  const stored = await householdDecisions(tx)
  const undone = new Set(stored.filter(item => item.status === 'undone').map(item => item.id))
  const agreed = new Set(stored.filter(item => item.status === 'confirmed').map(item => item.id))
  const chosen = new Map((await tx.ownerCorrection.findMany({ where: { field: 'account' } })).map(item => [item.eventId, item.value]))
  /** The owner said that it was paid from another account than the file of the other person says. They are asked instead. */
  const contradicts = ({ winner, loser }: { winner: Row; loser: Row }) => chosen.has(loser.id) && !rows.get(winner.id)!.postings.some(leg => leg.accountId === chosen.get(loser.id))
  const byAmount = new Map<string, Row[]>()
  for (const row of rows.values()) {
    const key = `${row.source} ${row.amountCents}`
    const list = byAmount.get(key)
    if (list) list.push(row)
    else byAmount.set(key, [row])
  }
  const options: { pair: NonNullable<ReturnType<typeof sides>>; rank: number; id: string }[] = []
  for (const list of byAmount.values()) for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) {
    const pair = sides(a, b)
    const id = pair && pairKey(a.id, b.id)
    const confirmed = id && agreed.has(id)
    const rank = pair && (confirmed ? -1 : evidence(pair))
    if (pair && id && rank !== undefined && !undone.has(id) && (confirmed || !contradicts(pair))) options.push({ pair, rank, id })
  }
  options.sort((a, b) => a.rank - b.rank || a.pair.winner.effectiveAt.localeCompare(b.pair.winner.effectiveAt) || a.id.localeCompare(b.id))
  const winners = new Set<string>()
  for (const { pair, rank, id } of options) {
    const winner = rows.get(pair.winner.id)!
    const loser = rows.get(pair.loser.id)!
    if (joined.has(loser.id) || winners.has(winner.id)) continue
    let transfer: Pair['transfer']
    if (pair.kind === 'transfer') {
      const legs = (row: typeof winner) => row.postings.filter(leg => leg.accountId !== transitId && leg.amountCents !== 0n)
      const [[home, ...more], [away, ...others]] = [legs(winner), legs(loser)]
      if (!home || !away || more.length || others.length || home.amountCents !== -away.amountCents || home.accountId === away.accountId) continue
      transfer = { home, away }
    }
    await project(tx, { id, winner, loser, transfer, household: true, ...(transfer && { kind: 'transfer' }) }, rank < 0 ? 'confirmed' : 'auto')
    joined.set(loser.id, winner.id)
    winners.add(winner.id)
  }
  return joined
}
