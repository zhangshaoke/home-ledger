import { Prisma, type Posting, type Transaction } from '../../generated/client'
import { digest } from '../../ingest/archive'
import { unconfirmedReason } from '../../ingest/daily'
import { isAlipayWallet, isWallet, sharedWallets } from '../../ingest/login-accounts'
import { quickPayment, quickRefund, walletMove } from '../../ingest/parsers/debit'
import { bookedKind } from '../../ingest/providers/booking'
import { bankOf, debitSources, isCredit, isDebit, isShop } from '../../ingest/providers/index'
import { isCard } from '../categories/privacy'
import { merchant, sameMerchant } from './names'

export const transitId = 'in-transit'
export const ambiguousReason = 'unmatched_candidates'
export const unknownReason = 'unknown_transfer_counterpart'
/** The owner said that the other account is not in the books. */
export const outsideReason = 'outside_account'
/** Starts the id of a transit leg that was given its account by assignCounterparts. */
export const derivedPrefix = 'derived:'
const dayMs = 86_400_000
const day = (date: string) => Math.floor(Date.parse(date.slice(0, 10)) / dayMs)
export const pairKey = (a: string, b: string) => digest(JSON.stringify([a, b].sort()))
const priority = (source: string) => ['wechat', 'alipay'].includes(source) ? 0 : isCredit(source) ? 1 : 2

export type Event = Transaction & { source: string; sourceAccount?: string; postings: Posting[]; captureLeg?: Posting; chosen?: string; outside?: boolean }
// chosen is the account that the owner chose for the row, outside their answer that the other one is not in the books.
// group names the card, channel, kind, day and amount of a card row that was paid through a wallet.
// move marks an ordinary debit card row for money moved between the card and a wallet, and how clearly its text says so.
// own marks a transfer between two debit cards of the owner, booked by both banks.
// booked marks a debit card statement's row for a wallet payment: the wallet's card leg takes the bank's date.
export type Pair = {
  id: string; winner: Event; loser: Event; transfer?: { home: Posting; away: Posting }; group?: string
  booked?: { wallet: Posting; bank: Posting }
  move?: 'likely' | 'possible'
  own?: true
  /** money of two people in the books, see household.ts */
  household?: true
  /** a payment and what a shop lists about it, see shops.ts */
  shop?: true
  /** the kind that the visible row gets, because the other one knows better */
  kind?: string
  /** the purchase that the other row knows for a refund */
  parentId?: string
}
export type Graph = Map<string, Pair[]>

export async function loadEvents(tx: Prisma.TransactionClient) {
  // Money that arrived in a wallet can only be the other side of something when two people have one.
  const sources = [...debitSources, ...await sharedWallets(tx)]
  const rows = await tx.$queryRaw<(Transaction & { source: string })[]>`
    SELECT t.*, COALESCE(s.source, 'manual') AS source, s.sourceAccount FROM transactions t
    LEFT JOIN source_records s ON s.id = t.sourceRecordId
    WHERE t.kind IN ('expense', 'refund', 'transfer') OR (t.kind = 'income' AND s.source IN (${Prisma.join(sources)}))`
  const byId = new Map<string, Event>(rows.map(row => [row.id, { ...row, postings: [] }]))
  const postings = await tx.posting.findMany({ where: { transaction: { OR: [
    { kind: { in: ['expense', 'refund', 'transfer'] } }, { kind: 'income', sourceRecord: { source: { in: sources } } },
  ] } } })
  for (const { eventId, field, value } of await tx.ownerCorrection.findMany({ where: { field: { in: ['account', 'counterpart'] } } })) {
    const event = byId.get(eventId)
    if (event && field === 'account') event.chosen = value
    else if (event) event.outside = true
  }
  for (const posting of postings) {
    const event = byId.get(posting.transactionId)
    if (!event) continue
    if (posting.id.startsWith(derivedPrefix)) {
      // Pairs are decided on what the statements say, not on what was derived from them.
      if (event.reason === null || event.reason === ambiguousReason) event.reason = unknownReason
      event.postings.push({ ...posting, id: posting.id.slice(derivedPrefix.length), accountId: transitId })
    } else event.postings.push(posting)
  }
  return byId
}

/** The wallet a card row names in its text. */
export function paidThrough(event: Event) {
  if (!isCard(event.source)) return undefined
  const way = event.method ?? /^\s*(支付宝|财付通)\s*[-—]/u.exec((event.counterparty || event.description).normalize('NFKC'))?.[1]
  return way === '支付宝' ? 'alipay' : way === '财付通' || way === '微信支付' ? 'wechat' : undefined
}

const realLegs = (event: Event) => event.postings.filter(p => p.accountId !== transitId && p.amountCents !== 0n)
/** A file that has the other side of a transfer, although the owner said that it is not in the books. They are asked before the two are joined. */
export const contradictsOutside = ({ winner, loser }: Pair) => [[winner, loser], [loser, winner]].some(([row, other]) =>
  row.outside && realLegs(other).some(leg => !row.postings.some(own => own.accountId === leg.accountId)))
const isInside = (event: Event) => {
  const legs = realLegs(event)
  return legs.length === 2 && legs.every(leg => isAlipayWallet(leg.accountId))
}
function observed(event: Event) {
  const legs = realLegs(event)
  if (legs.length === 1) return legs[0]
  // The leg that the bank has booked is the one that the owner did not choose.
  if (legs.length === 2 && event.chosen && isCard(event.source)) return legs.find(leg => leg.accountId !== event.chosen)
  if (legs.length !== 2 || priority(event.source) !== 0) return undefined
  const wallet = legs.filter(leg => leg.accountId.startsWith(`${event.source}-`) || /^huabei(?::|$)/.test(leg.accountId))
  if (wallet.length === 1) return wallet[0]
  // A move between the pockets of Alipay names the pocket it belongs to. Its other half can be a row of its own.
  if (isInside(event)) return legs.find(leg => leg.amountCents > 0n === /转入|攒入|充值/.test(event.description))
  // Bank-funded wallet operations still have an independently observed wallet sign.
  return undefined
}

const bankText = (bank: Event, leg: Posting) =>
  ({ type: bank.description, counterparty: bank.counterparty, direction: leg.amountCents < 0n ? '支出' : '收入' })
const kindOf = (bank: Event, leg: Posting) => bookedKind({ ...bank, out: leg.amountCents < 0n })

/** The card's own leg of a debit card row that moves money to or from another account of the holder. */
function ownLeg(event: Event) {
  if (!isDebit(event.source) || event.kind !== 'transfer' || event.state !== 'posted') return undefined
  const card = `bank:${bankOf(event.source)!.bank}:`
  const legs = realLegs(event).filter(leg => leg.accountId.startsWith(card))
  return legs.length === 1 && kindOf(event, legs[0]) === 'self' ? legs[0] : undefined
}

/** Both sides of one transfer between two debit cards of the owner. */
function ownTransfer(a: Event, b: Event) {
  const home = ownLeg(a)
  const away = home && ownLeg(b)
  if (!away || home.accountId === away.accountId || home.amountCents !== -away.amountCents || home.currency !== away.currency) return
  // A counterpart that the owner chose must be the other card.
  const agrees = (event: Event, leg: Posting, other: Posting) =>
    realLegs(event).every(item => item.id === leg.id || item.accountId === other.accountId)
  if (agrees(a, home, away) && agrees(b, away, home)) return { home, away }
}

export function complementary(a: Event, b: Event) {
  const own = ownTransfer(a, b)
  if (own) return own
  const home = observed(a)
  const away = observed(b)
  const reference = a.source === b.source && a.sourceAccount === b.sourceAccount && Boolean(a.merchantRef) && a.merchantRef === b.merchantRef
  // Alipay can print the two pockets of one move as two rows with the same order number.
  const pockets = reference && home && isAlipayWallet(home.accountId) && !(isInside(a) && isInside(b))
  if (!home || !away || home.accountId === away.accountId && !pockets || home.amountCents !== -away.amountCents ||
      home.currency !== away.currency) return
  const left = realLegs(a)
  const right = realLegs(b)
  if (left.length === 1 && right.length === 1) {
    // Two unknown counterparts need corroboration beyond any opposite amounts.
    const label = (event: Event) => `${event.category ?? ''} ${event.description}`
    const families = [/信用卡.*还款|还款|repay/i, /提现|withdraw/i, /充值|top.?up/i]
    if (!reference && !families.some(family => family.test(label(a)) && family.test(label(b)))) return
  }
  const agrees = (legs: Posting[], leg: Posting, other: Posting) =>
    legs.every(p => p.id === leg.id || p.accountId === other.accountId && p.amountCents === other.amountCents)
  if (agrees(left, home, away) && agrees(right, away, home)) return { home, away }
}

function ordered(a: Event, b: Event) {
  return (priority(a.source) - priority(b.source) || (a.sourceRecordId ?? a.id).localeCompare(b.sourceRecordId ?? b.id)) <= 0
    ? [a, b] : [b, a]
}

/** A debit card row the bank books for a payment or refund made through another app. */
const isBooking = (event: Event) => isDebit(event.source) &&
  (quickPayment.test(event.description) || quickRefund.test(event.description) || Boolean(event.method))

export function booking(winner: Event, loser: Event): Pair['booked'] {
  if (!isWallet(winner.source) || !isBooking(loser)) return
  const bank = realLegs(loser).find(leg => leg.accountId.startsWith('bank:'))
  const wallet = bank && realLegs(winner).find(leg => leg.accountId === bank.accountId && leg.amountCents === bank.amountCents)
  if (bank && wallet) return { wallet, bank }
}

// The bank books a wallet payment on the same card for the same amount, at most three days later.
function linkBookings(events: Event[], graph: Graph) {
  const key = (leg: Posting, date: number) => JSON.stringify([leg.accountId, String(leg.amountCents), leg.currency, date])
  const wallets = new Map<string, Event[]>()
  for (const event of events) {
    if (!isWallet(event.source)) continue
    for (const leg of realLegs(event)) {
      if (!leg.accountId.startsWith('bank:')) continue
      const at = key(leg, day(leg.effectiveAt))
      const list = wallets.get(at)
      if (list) list.push(event)
      else wallets.set(at, [event])
    }
  }
  for (const bank of events) {
    if (!isBooking(bank)) continue
    const channel = paidThrough(bank)
    for (const leg of realLegs(bank)) {
      for (let before = 0; before <= 3; before++) {
        for (const wallet of wallets.get(key(leg, day(leg.effectiveAt) - before)) ?? []) {
          if (channel && wallet.source !== channel) continue
          link(graph, { id: pairKey(wallet.id, bank.id), winner: wallet, loser: bank, transfer: wallet.kind === 'transfer' ? complementary(wallet, bank) : undefined,
            booked: booking(wallet, bank) })
        }
      }
    }
  }
}

/** The card's leg of a wallet transfer that has its other leg in that wallet. */
function movedLeg(event: Event) {
  if (!isWallet(event.source) || event.kind !== 'transfer') return undefined
  const legs = realLegs(event)
  return legs.length === 2 && legs.some(leg => leg.accountId.startsWith(`${event.source}-`))
    ? legs.find(leg => leg.accountId.startsWith('bank:')) : undefined
}
const isMove = (wallet: Event, bank: Event) => isDebit(bank.source) && !isBooking(bank) && Boolean(movedLeg(wallet))

// Withdrawals and top-ups that the bank prints as ordinary rows, at most three days after the wallet row.
function linkMoves(events: Event[], graph: Graph) {
  const key = (leg: Posting, date: number) => JSON.stringify([leg.accountId, String(leg.amountCents), leg.currency, date])
  const wallets = new Map<string, Event[]>()
  for (const event of events) {
    const leg = movedLeg(event)
    if (!leg) continue
    const at = key(leg, day(leg.effectiveAt))
    const list = wallets.get(at)
    if (list) list.push(event)
    else wallets.set(at, [event])
  }
  if (!wallets.size) return
  for (const bank of events) {
    if (!isDebit(bank.source) || isBooking(bank)) continue
    const [leg] = realLegs(bank)
    if (!leg) continue
    const text = bankText(bank, leg)
    const kind = kindOf(bank, leg)
    for (let before = 0; before <= 3; before++) {
      for (const wallet of wallets.get(key(leg, day(leg.effectiveAt) - before)) ?? []) {
        const move = walletMove(text, wallet.source as 'alipay' | 'wechat', kind)
        const transfer = move && complementary(wallet, bank)
        if (transfer) link(graph, { id: pairKey(wallet.id, bank.id), winner: wallet, loser: bank, transfer, move })
      }
    }
  }
}

// A transfer between two own cards, booked by both banks at most three days apart. The sending row stays visible.
function linkOwn(events: Event[], graph: Graph) {
  const incoming = new Map<string, Event[]>()
  const outgoing: { event: Event; leg: Posting }[] = []
  for (const event of events) {
    const leg = ownLeg(event)
    if (!leg) continue
    if (leg.amountCents < 0n) {
      outgoing.push({ event, leg })
      continue
    }
    const list = incoming.get(String(leg.amountCents))
    if (list) list.push(event)
    else incoming.set(String(leg.amountCents), [event])
  }
  for (const { event, leg } of outgoing) {
    for (const other of incoming.get(String(-leg.amountCents)) ?? []) {
      if (Math.abs(day(event.effectiveAt) - day(other.effectiveAt)) > 3) continue
      const transfer = ownTransfer(event, other)
      if (transfer) link(graph, { id: pairKey(event.id, other.id), winner: event, loser: other, transfer, own: true })
    }
  }
}

type Room = { left: number }

// Equal amounts are interchangeable for every total, so no question is needed. room limits rows that a wallet may also explain.
function settleOwn(pairs: Pair[], undone: Set<string>, room: Map<string, Room>) {
  const separated = new Set(pairs.filter(pair => undone.has(pair.id)).flatMap(pair => [pair.winner.id, pair.loser.id]))
  const gap = ({ winner, loser }: Pair) => Math.abs(day(winner.effectiveAt) - day(loser.effectiveAt))
  const byDate = (a: Pair, b: Pair) => stable(a.winner, b.winner) || stable(a.loser, b.loser)
  const pick = (options: Pair[]) => {
    const taken = new Set<string>()
    const spent = new Map<Room, number>()
    return options.filter(({ winner, loser }) => {
      const ids = [winner.id, loser.id]
      const limits = ids.flatMap(id => room.get(id) ?? [])
      if (ids.some(id => taken.has(id)) || limits.some(limit => (spent.get(limit) ?? 0) >= limit.left)) return false
      for (const id of ids) taken.add(id)
      for (const limit of limits) spent.set(limit, (spent.get(limit) ?? 0) + 1)
      return true
    })
  }
  const free = pairs.filter(pair => !separated.has(pair.winner.id) && !separated.has(pair.loser.id))
  const chosen: Pair[] = []
  for (const ids of components(graphOf(free))) {
    const members = new Set(ids)
    const options = free.filter(pair => members.has(pair.winner.id)).sort(byDate)
    // In date order the most rows find a partner. That matters only when the closest days would leave some alone.
    const inOrder = pick(options)
    const closest = pick([...options].sort((a, b) => gap(a) - gap(b) || byDate(a, b)))
    const best = inOrder.length > closest.length ? inOrder : closest
    chosen.push(...best)
    for (const { winner, loser } of best) for (const id of [winner.id, loser.id]) {
      const limit = room.get(id)
      if (limit) limit.left--
    }
  }
  const used = new Set(chosen.flatMap(pair => [pair.winner.id, pair.loser.id]))
  // As for wallet rows, what the owner took apart is only offered again as a question.
  const open = pairs.filter(pair => !undone.has(pair.id) && !used.has(pair.winner.id) && !used.has(pair.loser.id) &&
    separated.has(pair.winner.id) !== separated.has(pair.loser.id))
  return { chosen, open }
}

function settleMoves(pairs: Pair[], undone: Set<string>) {
  const separated = new Set(pairs.filter(pair => undone.has(pair.id)).flatMap(pair => [pair.winner.id, pair.loser.id]))
  const free = pairs.filter(pair => !separated.has(pair.winner.id) && !separated.has(pair.loser.id))
  const byId = new Map(free.map(pair => [pair.id, pair]))
  const events = new Map(free.flatMap(({ winner, loser }) => [[winner.id, winner], [loser.id, loser]]))
  const chosen: Pair[] = []
  const used = new Set<string>()
  const room = new Map<string, Room>()
  for (const ids of components(graphOf(free.filter(pair => pair.move === 'likely')))) {
    const members = ids.map(id => events.get(id)!).sort(stable)
    const banks = members.filter(event => isDebit(event.source))
    const wallets = members.filter(event => !isDebit(event.source))
    if (banks.length !== wallets.length) {
      const limit = { left: Math.max(0, banks.length - wallets.length) }
      for (const bank of banks) room.set(bank.id, limit)
      continue
    }
    const matched = wallets.flatMap((wallet, i) => byId.get(pairKey(wallet.id, banks[i].id)) ?? [])
    if (matched.length !== wallets.length) continue
    chosen.push(...matched)
    for (const id of ids) used.add(id)
  }
  const open = pairs.filter(pair => !undone.has(pair.id) && !used.has(pair.winner.id) && !used.has(pair.loser.id) &&
    !(separated.has(pair.winner.id) && separated.has(pair.loser.id)))
  return { chosen, open, room }
}

// Equal amounts are interchangeable, so each bank row takes the earliest wallet row still free.
function settleBookings(pairs: Pair[], undone: Set<string>) {
  const separated = new Set(pairs.filter(pair => undone.has(pair.id)).flatMap(pair => [pair.winner.id, pair.loser.id]))
  const byBank = new Map<Event, Pair[]>()
  for (const pair of pairs) {
    const list = byBank.get(pair.loser)
    if (list) list.push(pair)
    else byBank.set(pair.loser, [pair])
  }
  const booked = (pair: Pair) => day(pair.booked!.wallet.effectiveAt)
  const sameName = (pair: Pair) => Number(sameMerchant(merchant(pair.winner.counterparty || pair.winner.description),
    merchant(pair.loser.counterparty || pair.loser.description)))
  const banks = [...byBank].sort(([a, [x]], [b, [y]]) =>
    day(x.booked!.bank.effectiveAt) - day(y.booked!.bank.effectiveAt) || (a.sourceRecordId ?? a.id).localeCompare(b.sourceRecordId ?? b.id))
  const chosen: Pair[] = []
  const used = new Set<string>()
  for (const [bank, options] of banks) {
    if (separated.has(bank.id)) continue
    const [pair] = options.filter(({ winner }) => !used.has(winner.id) && !separated.has(winner.id)).sort((a, b) =>
      booked(a) - booked(b) || sameName(b) - sameName(a) || (a.winner.sourceRecordId ?? '').localeCompare(b.winner.sourceRecordId ?? ''))
    if (!pair) continue
    chosen.push(pair)
    used.add(pair.winner.id).add(bank.id)
  }
  // As for card groups, what the owner took apart is only offered again as a question.
  const open = pairs.filter(pair => !undone.has(pair.id) && !used.has(pair.winner.id) && !used.has(pair.loser.id) &&
    separated.has(pair.winner.id) !== separated.has(pair.loser.id))
  return { chosen, open }
}

// Every possible pair, including rows that are settled already. Auto-merged rows arrive with their projection reversed.
export function candidates(events: Iterable<Event>): Graph {
  const byDay = new Map<string, Map<number, Map<string, Event[]>>>()
  const refs = new Map<string, Event[]>()
  const clean = new Map<string, string>()
  const channels = new Map<string, string>()
  const members: { event: Event; key: string; sign: number; date: number; reference: string | null }[] = []
  const eligible: Event[] = []
  for (const event of events) {
    if ((event.state !== 'posted' && !event.captureLeg) || !event.sourceRecordId || isShop(event.source) ||
        event.reason === 'ambiguous_no_id_repeat' || event.kind === 'income' && isWallet(event.source)) continue
    eligible.push(event)
    if (event.kind === 'income') continue
    const { currency, kind, source } = event
    let signature: string
    let posting: Posting | undefined
    if (kind === 'transfer') {
      posting = observed(event)
      if (!posting) continue
      signature = `${currency}/transfer/${posting.amountCents < 0n ? -posting.amountCents : posting.amountCents}`
    } else {
      posting = event.captureLeg ?? (event.postings.length === 1 ? event.postings[0] : undefined)
      if (!posting) continue
      // The cards of one person share an account, but a payment is made with one of them.
      const card = event.card ?? /^bank:.+:(\d{4})$/u.exec(posting.accountId)?.[1] ?? ''
      signature = `${currency}/${kind}/${posting.accountId}/${card}/${posting.amountCents}`
      clean.set(event.id, merchant(event.counterparty || event.description))
    }
    const sign = kind === 'transfer' ? (posting.amountCents < 0n ? -1 : 1) : 0
    const date = day(kind === 'transfer' ? posting.effectiveAt : event.effectiveAt)
    if (!Number.isFinite(date)) continue
    const channel = paidThrough(event)
    if (channel) channels.set(event.id, channel)
    const reference = kind === 'transfer' && event.merchantRef ? JSON.stringify([event.sourceAccount ?? source, signature, event.merchantRef, sign]) : null
    if (reference) {
      const entries = refs.get(reference) ?? []
      if (!refs.has(reference)) refs.set(reference, entries)
      entries.push(event)
    }
    const key = `${signature}/${sign}`
    const dates = byDay.get(key) ?? new Map()
    if (!byDay.has(key)) byDay.set(key, dates)
    const sources = dates.get(date) ?? new Map()
    if (!dates.has(date)) dates.set(date, sources)
    const entries = sources.get(source) ?? []
    if (!sources.has(source)) sources.set(source, entries)
    entries.push(event)
    members.push({ event, key: signature, sign, date, reference })
  }
  const result: Graph = new Map()
  linkBookings(eligible, result)
  linkMoves(eligible, result)
  linkOwn(eligible, result)
  for (const { event, key, sign, date, reference } of members) {
    const dated = byDay.get(`${key}/${-sign}`)
    const bound = sign ? 5 : 3
    const options: { other: Event; offset: number }[] = []
    for (let offset = -bound; dated && offset <= bound; offset++) {
      for (const [source, entries] of dated.get(date + offset) ?? []) {
        if (source !== event.source) for (const other of entries) options.push({ other, offset })
      }
    }
    if (reference && event.merchantRef) {
      for (const other of refs.get(JSON.stringify([event.sourceAccount ?? event.source, key, event.merchantRef, -sign])) ?? []) options.push({ other, offset: 0 })
    }
    for (const { other, offset } of options) {
      // A closed order was only paid if the bank kept the charge.
      if (event.captureLeg && other.reason === unconfirmedReason || other.captureLeg && event.reason === unconfirmedReason) continue
      if (event.id >= other.id ||
          (event.captureLeg && !isCredit(other.source)) ||
          (other.captureLeg && !isCredit(event.source))) continue
      // Payments booked by the debit card are paired by linkBookings, on amount and date alone.
      if (!sign && (isWallet(event.source) && isDebit(other.source) || isWallet(other.source) && isDebit(event.source))) continue
      if (isMove(event, other) || isMove(other, event) || ownTransfer(event, other)) continue
      const card = channels.has(event.id) ? event : other
      const counterpart = card === event ? other : event
      const channel = channels.get(card.id)
      if (channel && counterpart.source !== channel && (!sign || priority(counterpart.source) === 0)) continue
      // The card statement prints the trade date of a wallet payment, so the name is not needed as evidence.
      const sameDay = Boolean(channel) && !sign && isCredit(card.source)
      if (sameDay && offset !== 0) continue
      const [winner, loser] = ordered(event, other)
      const transfer = sign ? complementary(winner, loser) : undefined
      if (sign ? !transfer : !sameDay && !sameMerchant(clean.get(winner.id)!, clean.get(loser.id)!)) continue
      link(result, { id: pairKey(event.id, other.id), winner, loser, transfer, ...(sameDay && { group: `${channel}/${key}/${date}` }) })
    }
  }
  return result
}

export function link(graph: Graph, pair: Pair) {
  for (const member of [pair.winner, pair.loser]) {
    const matches = graph.get(member.id)
    if (matches) matches.push(pair)
    else graph.set(member.id, [pair])
  }
}
const pairsOf = (graph: Graph) => new Set([...graph.values()].flat())
function graphOf(pairs: Iterable<Pair>) {
  const graph: Graph = new Map()
  for (const pair of pairs) link(graph, pair)
  return graph
}

export const without = (graph: Graph, ids: Set<string>) =>
  ids.size ? graphOf([...pairsOf(graph)].filter(pair => !ids.has(pair.winner.id) && !ids.has(pair.loser.id))) : graph

function uniquePairs(graph: Graph) {
  const result = new Map<string, Pair>()
  for (const edges of graph.values()) {
    if (edges.length !== 1) continue
    const pair = edges[0]
    if (graph.get(pair.winner.id)?.length === 1 && graph.get(pair.loser.id)?.length === 1) result.set(pair.id, pair)
  }
  return result
}

const stable = (a: Event, b: Event) => a.effectiveAt.localeCompare(b.effectiveAt) || a.id.localeCompare(b.id)

// Rows of one group are interchangeable for every total. Only different row counts can leave a question.
function settleGroup(pairs: Pair[], undone: Set<string>) {
  const separated = new Set(pairs.filter(pair => undone.has(pair.id)).flatMap(pair => [pair.winner.id, pair.loser.id]))
  const byId = new Map(pairs.map(pair => [pair.id, pair]))
  const members = (side: 'winner' | 'loser') =>
    [...new Map(pairs.map(pair => [pair[side].id, pair[side]])).values()].filter(event => !separated.has(event.id)).sort(stable)
  const cards = members('loser')
  const wallets = members('winner')
  // An abandoned order only competes when the paid ones cannot explain every card row.
  const paid = wallets.filter(event => !event.captureLeg)
  const pool = cards.length <= paid.length ? paid : wallets
  const names = new Map([...cards, ...pool].map(event => [event.id, merchant(event.counterparty || event.description)]))
  const chosen: Pair[] = []
  const used = new Set<string>()
  const take = (wallet: Event, card: Event) => {
    chosen.push(byId.get(pairKey(wallet.id, card.id))!)
    used.add(wallet.id).add(card.id)
  }
  const waiting = new Map<string, Event[]>()
  for (const wallet of pool) {
    const name = names.get(wallet.id)!
    const queue = waiting.get(name)
    if (queue) queue.push(wallet)
    else waiting.set(name, [wallet])
  }
  for (const card of cards) {
    const wallet = names.get(card.id) ? waiting.get(names.get(card.id)!)?.shift() : undefined
    if (wallet) take(wallet, card)
  }
  const rest = () => ({ wallets: pool.filter(event => !used.has(event.id)), cards: cards.filter(event => !used.has(event.id)) })
  const similar: Graph = new Map()
  const left = rest()
  for (const wallet of left.wallets) for (const card of left.cards) {
    if (sameMerchant(names.get(wallet.id)!, names.get(card.id)!)) link(similar, byId.get(pairKey(wallet.id, card.id))!)
  }
  for (const { winner, loser } of uniquePairs(similar).values()) take(winner, loser)
  if (pool.length === cards.length) {
    const { wallets, cards } = rest()
    wallets.forEach((wallet, i) => take(wallet, cards[i]))
  }
  const eligible = new Set(pool.map(event => event.id))
  const open = pairs.filter(pair => !undone.has(pair.id) && !used.has(pair.winner.id) && !used.has(pair.loser.id) &&
    (eligible.has(pair.winner.id) || separated.has(pair.winner.id)) &&
    !(separated.has(pair.winner.id) && separated.has(pair.loser.id)))
  return { chosen, open }
}

/** Decide the pairs that need no owner, and the ones that stay a question. */
export function settle(graph: Graph, undone: Set<string>) {
  const auto = new Map<string, Pair>()
  const groups = new Map<string, Pair[]>()
  const pairs = pairsOf(graph)
  for (const pair of pairs) {
    if (!pair.group) continue
    const group = groups.get(pair.group)
    if (group) group.push(pair)
    else groups.set(pair.group, [pair])
  }
  const paired = new Set<string>()
  const undecided: Pair[] = []
  const bookings = settleBookings([...pairs].filter(pair => pair.booked), undone)
  for (const pair of bookings.chosen) {
    auto.set(pair.id, pair)
    paired.add(pair.winner.id).add(pair.loser.id)
  }
  undecided.push(...bookings.open)
  for (const group of groups.values()) {
    const { chosen, open } = settleGroup(group, undone)
    for (const pair of chosen) {
      auto.set(pair.id, pair)
      paired.add(pair.winner.id).add(pair.loser.id)
    }
    undecided.push(...open)
  }
  const free = (kind: 'move' | 'own') => [...pairs].filter(pair => pair[kind] && !paired.has(pair.winner.id) && !paired.has(pair.loser.id))
  const take = (chosen: Pair[]) => {
    for (const pair of chosen) {
      auto.set(pair.id, pair)
      paired.add(pair.winner.id).add(pair.loser.id)
    }
  }
  // A wallet names the card, so it goes first. Own transfers can then explain the bank rows that were too many.
  const moves = settleMoves(free('move'), undone)
  take(moves.chosen)
  const own = settleOwn(free('own'), undone, moves.room)
  take(own.chosen)
  const rest = settleMoves(free('move'), undone)
  take(rest.chosen)
  undecided.push(...rest.open, ...own.open.filter(pair => !paired.has(pair.winner.id) && !paired.has(pair.loser.id)))
  for (const pair of pairs) {
    if (!pair.group && !pair.booked && !pair.move && !pair.own && !pair.household && !pair.shop && !undone.has(pair.id) && !paired.has(pair.winner.id) && !paired.has(pair.loser.id)) undecided.push(pair)
  }
  const open = graphOf(undecided)
  for (const pair of uniquePairs(open).values()) {
    if (pair.group || pair.booked || pair.move || pair.own) continue
    auto.set(pair.id, pair)
    open.delete(pair.winner.id)
    open.delete(pair.loser.id)
  }
  return { auto, questions: components(open) }
}

function components(graph: Graph) {
  const seen = new Set<string>()
  const groups: string[][] = []
  for (const id of graph.keys()) {
    if (seen.has(id)) continue
    const group = [id]
    seen.add(id)
    for (const member of group) {
      for (const { winner, loser } of graph.get(member) ?? []) {
        const peer = member === winner.id ? loser.id : winner.id
        if (seen.has(peer)) continue
        seen.add(peer)
        group.push(peer)
      }
    }
    groups.push(group.sort())
  }
  return groups.sort((a, b) => a[0].localeCompare(b[0]))
}
