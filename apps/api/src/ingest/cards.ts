import type { Prisma } from '../generated/client'
import { dailyPrefix, oneBill } from './providers/index'

export type CardAccount = { id: string; name: string; kind: string }

const base = `bank:${oneBill.bank}:`
const nameOf = (card: string) => `${oneBill.bank}信用卡 ${card}`
const billing = 'billing'
const usd = ':USD'
const isCredit = ({ id, kind }: CardAccount) => id.startsWith(base) && kind === 'liability'

/** The last four digits in the id of a credit card of the bank with one bill, or null for any other account. */
export const cardDigits = (account: CardAccount) => {
  const digits = isCredit(account) ? account.id.slice(base.length, base.length + 4) : ''
  return /^\d{4}$/.test(digits) ? digits : null
}

/**
 * This bank sends one statement for all credit cards of a person, and the balance the owner enters is that of all cards together.
 * So the rows of every card belong to the one account there is. Only a ledger without any gets a new one.
 */
export async function cardAccounts(db: Prisma.TransactionClient) {
  const accounts: CardAccount[] = await db.account.findMany({ where: { id: { startsWith: base } }, select: { id: true, name: true, kind: true }, orderBy: { id: 'asc' } })
  const known = new Set(accounts.map(account => account.id))
  const all = accounts.filter(account => isCredit(account) && !account.id.endsWith(usd))
  // Rows without a card number once had an account of their own, which is no second card.
  const numbered = all.filter(cardDigits)
  const cards = numbered.length ? numbered : all
  if (cards.length > 1) {
    const [last] = await db.$queryRaw<{ id: string }[]>`
      SELECT p.accountId AS id FROM observations o JOIN transactions t ON t.sourceRecordId = o.sourceRecordId JOIN postings p ON p.transactionId = t.id
      JOIN source_records r ON r.id = o.sourceRecordId
      WHERE r.source = ${oneBill.source} AND o.exportedAt IS NOT NULL AND p.accountId IN (SELECT id FROM accounts WHERE kind = 'liability' AND substr(id, 1, ${base.length}) = ${base})
        AND substr(p.accountId, -4) GLOB '[0-9][0-9][0-9][0-9]'
      GROUP BY o.exportedAt, p.accountId ORDER BY o.exportedAt DESC, count(*) DESC, p.accountId LIMIT 1`
    cards.sort((a, b) => Number(b.id === last?.id) - Number(a.id === last?.id))
  }
  const place = <T extends CardAccount>(account: T): T | CardAccount => {
    if (!isCredit(account) || known.has(account.id)) return account
    const foreign = account.id.endsWith(usd)
    const own = foreign ? { ...account, id: account.id.slice(0, -usd.length), name: account.name.replace(/ USD$/, '') } : account
    if (!cards.length) {
      cards.push(own)
      known.add(own.id)
    }
    const target = known.has(own.id) ? own : cards[0]
    return foreign ? { ...target, id: target.id + usd, name: `${target.name} USD` } : target
  }
  return {
    place,
    /** The first account is named after the card with the most rows, whatever row comes first. */
    prefer(digits: (string | null)[]) {
      if (cards.length) return
      const counts = new Map<string, number>()
      for (const item of digits) if (item) counts.set(item, (counts.get(item) ?? 0) + 1)
      const [first] = [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      if (first) place({ id: base + first[0], name: nameOf(first[0]), kind: 'liability' })
    },
  }
}

export const creditCard = (digits: string, foreign: boolean): CardAccount => ({
  id: `${base}${digits || billing}${foreign ? usd : ''}`, name: nameOf(digits || '账单账户') + (foreign ? ' USD' : ''), kind: 'liability',
})

/** Accounts that only the daily mail made for a further card of the same person. Their rows go to the account of the statements. */
export async function foldDailyAccounts(db: Prisma.TransactionClient) {
  const cards = (await db.account.findMany({
    where: { id: { startsWith: base }, kind: 'liability' }, orderBy: { id: 'asc' }, include: { _count: { select: { snapshots: true, holdings: true, postings: true } } },
  })).filter(account => !account.id.endsWith(usd))
  if (cards.length < 2) return
  const made: typeof cards = []
  for (const card of cards) {
    const { _count: count } = card
    if (!count.postings || count.snapshots || count.holdings || card.mode !== 'auto' || card.dashboardGroup || card.repaymentDay !== null) continue
    const [others, corrections, charges] = await Promise.all([
      db.posting.count({ where: { accountId: card.id, transaction: { NOT: { sourceRecord: { is: { sourceAccount: { startsWith: dailyPrefix } } } } } } }),
      db.ownerCorrection.count({ where: { value: card.id } }),
      db.recurringCharge.count({ where: { accountId: card.id } }),
    ])
    if (!others && !corrections && !charges) made.push(card)
  }
  if (made.length === cards.length) made.sort((a, b) => b._count.postings - a._count.postings || a.id.localeCompare(b.id)).shift()
  const target = cards.find(card => !made.includes(card) && cardDigits(card)) ?? cards.find(card => !made.includes(card))!
  for (const { id } of made) {
    await db.posting.updateMany({ where: { accountId: id }, data: { accountId: target.id } })
    await db.account.delete({ where: { id } })
  }
}
