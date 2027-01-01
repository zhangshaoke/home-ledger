import type { AccountGroupKey, AdviceDistribution, AdvicePartKey, HoldingView } from '@ledger/shared'
import type { Prisma, PrismaClient } from '../../generated/client'
import { isWallet } from '../../ingest/login-accounts'
import { debitBanks, depositText, isDebit } from '../../ingest/parsers/debit'
import { accountLabel, loginNames } from '../../ingest/people'
import { nodes } from '../categories/taxonomy'
import { cents } from '../categories/transaction-view'
import { hiddenNames } from '../hidden/hidden'
import { shiftDay } from '../investments/dates'
import type { InvestmentsService } from '../investments/service'
import { depositPrefix } from '../matching/counterparts'
import { groupOf, monthEnd, monthOffset, type LedgerMetrics, type MetricsService } from '../metrics/metrics.service'
import { limits } from './limits'

export const partNames: Record<AdvicePartKey, string> = {
  ready: '活钱', broker: '证券账户现金', deposit: '定期', money: '货币基金', bond: '债券型基金', broad_index: '指数型基金', mixed: '混合型基金', qdii: '海外基金',
  stock: '股票', transit: '在途', unfilled: '没填余额账户的流水', debt: '负债', loan: '贷款',
}
const partKeys = Object.keys(partNames) as AdvicePartKey[]

export interface AccountFact { id: string; name: string; part: 'ready' | 'broker' | 'deposit' | 'debt' | 'loan'; group: AccountGroupKey; cents: number | null; filled: boolean }
export interface Line { id: string; parentId: string | null; date: string; cents: number; category: string; name: string; hidden?: boolean }
export interface MonthFact { month: string; income: number; lines: Line[] }
/** behind: the statement of last month is not complete yet. */
export interface SourceFact { name: string; to: string; card: boolean; behind: boolean; missing: string[] }
/** A regular charge the owner entered. */
export interface RecordedCharge { id: string; name: string; category: string; cents: number; currency: string; yearly: boolean; hidden?: boolean }
export interface Facts {
  today: string
  distribution: AdviceDistribution
  accounts: AccountFact[]
  holdings: Pick<HoldingView, 'id' | 'code' | 'name' | 'type' | 'marketValue'>[]
  /** The latest months that every statement covers completely, oldest first. */
  months: MonthFact[]
  sources: SourceFact[]
  /** Money that went into deposits, and with a minus sign what came back. */
  deposits: { date: string; cents: number }[]
  charges: RecordedCharge[]
  /** Rows the owner can see. The page names their number. */
  foreignRows: number
  unresolvedRows: number
  savingsTarget: number
}

/** Thousandths that add up to exactly 1. The largest remainders get what rounding leaves. */
export function sharesOf(values: number[]) {
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return values.map(() => null)
  const exact = values.map(value => value * 1000 / total)
  const rounded = exact.map(Math.floor)
  const order = exact.map((value, i) => [value - rounded[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  for (let left = 1000 - rounded.reduce((sum, value) => sum + value, 0), i = 0; left > 0; left--, i++) rounded[order[i][1]]++
  return rounded.map(value => value / 1000)
}

type HoldingsAt = Pick<InvestmentsService, 'holdingsAt'>

export async function distributionAt(ledger: LedgerMetrics, investments: HoldingsAt, month: string) {
  // The accounts page reads the end of the month too.
  const date = monthEnd(month)
  const [worth, holdings] = await Promise.all([ledger.netWorth(date), investments.holdingsAt(date)])
  const sums = new Map<AdvicePartKey, number>()
  const add = (key: AdvicePartKey, value: number | null) => sums.set(key, (sums.get(key) ?? 0) + (value ?? 0))
  const accounts = worth.balances.map(({ account, cents, filled }): AccountFact => {
    const group = groupOf(account)
    const deposit = group === 'bank' && (account.id.startsWith(depositPrefix) || depositText.test(account.name))
    const part = group === 'loan' ? 'loan' : group === 'credit' && (cents === null || cents <= 0) ? 'debt' : /证券/.test(account.name + (account.institution ?? '')) ? 'broker' : deposit ? 'deposit' : 'ready'
    add(filled ? part : 'unfilled', cents)
    return { id: account.id, name: accountLabel(account), part, group, cents, filled }
  })
  for (const { type, marketValue } of holdings) add(type, marketValue.cents)
  add('transit', worth.onTheWay)
  const kept = partKeys.filter(key => sums.get(key))
  const isDebt = (key: AdvicePartKey) => key === 'debt' || key === 'loan'
  const assets = kept.filter(key => !isDebt(key))
  const shares = sharesOf(assets.map(key => sums.get(key)!))
  const assetsCents = assets.reduce((sum, key) => sum + sums.get(key)!, 0)
  const distribution: AdviceDistribution = { month, totalCents: worth.total.cents, assetsCents, parts: kept.map(key => ({
    key, name: partNames[key], cents: sums.get(key)!,
    share: isDebt(key) ? assetsCents > 0 ? Math.round(sums.get(key)! / assetsCents * 1000) / 1000 : null : shares[assets.indexOf(key)],
  })) }
  return { distribution, accounts, holdings }
}

/** The months before the current one that the findings look at, oldest first. */
const lastMonths = (today: string) => Array.from({ length: limits.window }, (_, i) => monthOffset(today.slice(0, 7), i - limits.window))

type SourceRow = { key: string; source: string; month: string; count: bigint; first: string; last: string }
const sourceNames: Record<string, string> = { cmb_credit: '招商银行信用卡' }

const rootOf = (category: string | null) => nodes.get(category ?? '')?.root.id ?? ''
export const recordedCharge = ({ id, name, categoryId, amountCents, currency, cycle }: { id: string; name: string; categoryId: string | null; amountCents: number | bigint; currency: string; cycle: string }): RecordedCharge =>
  ({ id, name, category: rootOf(categoryId), cents: Number(amountCents), currency, yearly: cycle === 'yearly' })

/** Which months each statement covers. A merged copy still proves that its statement was imported. */
async function readSources(db: PrismaClient | Prisma.TransactionClient, today: string) {
  const [rows, exports] = await Promise.all([
    db.$queryRaw<SourceRow[]>`
      SELECT CASE WHEN s.source = 'cmb_credit' THEN s.source ELSE s.sourceAccount END AS key, s.source AS source,
        substr(t.effectiveAt, 1, 7) AS month, count(*) AS count,
        min(substr(t.effectiveAt, 1, 10)) AS first, max(substr(t.effectiveAt, 1, 10)) AS last
      FROM source_records s JOIN transactions t ON t.sourceRecordId = s.id GROUP BY 1, 2, 3 ORDER BY 1, 3`,
    db.$queryRaw<{ key: string; until: string | null }[]>`
      SELECT CASE WHEN s.source = 'cmb_credit' THEN s.source ELSE s.sourceAccount END AS key, max(substr(o.exportedAt, 1, 10)) AS until
      FROM observations o JOIN source_records s ON s.id = o.sourceRecordId GROUP BY 1`,
  ])
  const logins = await loginNames(db, rows.flatMap(row => isWallet(row.source) ? row.key : []))
  const current = today.slice(0, 7)
  const candidates = lastMonths(today)
  return [...new Set(rows.map(row => row.key))].map(key => {
    const own = rows.filter(row => row.key === key)
    const { source, first } = own[0]
    const last = own[own.length - 1].last
    const until = exports.find(row => row.key === key)?.until ?? last
    // Bank statements print the end of their period. A wallet export only has the time it was made, so its last row counts.
    const wallet = source === 'wechat' || source === 'alipay'
    const to = wallet || until < last ? last : until
    const covered = wallet ? shiftDay(to, limits.quietDays) : to
    const counts = new Map(own.map(row => [row.month, Number(row.count)]))
    const hole = (month: string) => !counts.has(month) &&
      Math.min(counts.get(monthOffset(month, -1)) ?? 0, counts.get(monthOffset(month, 1)) ?? 0) >= limits.holeRows
    const missing = candidates.filter(hole)
    return {
      name: isDebit(source) ? `${debitBanks[source]}储蓄卡 ${key.slice(-4)}` : isWallet(source) ? logins.get(key)! : sourceNames[source] ?? source, to, missing,
      card: source === 'cmb_credit', behind: covered < monthEnd(monthOffset(current, -1)),
      ended: covered < monthEnd(monthOffset(current, -limits.endedMonths)),
      covers: (month: string) => first <= month + '-05' && covered >= monthEnd(month) && !hole(month),
    }
  })
}

/** Tells whether a month is over and every statement in use covers it. All averages rest on such months only. */
function completeness(sources: Awaited<ReturnType<typeof readSources>>, today: string) {
  const active = sources.filter(source => !source.ended)
  return (month: string) => month < today.slice(0, 7) && active.length > 0 && active.every(source => source.covers(month))
}
export const completeMonths = async (db: PrismaClient, today: string) => completeness(await readSources(db, today), today)

export function monthFact(ledger: LedgerMetrics, month: string): MonthFact {
  const range = { from: month + '-01', to: monthEnd(month) }
  return { month, income: ledger.categoryTotals(range, 'income').total.cents!, lines: ledger.counted(range, 'expense').map(row => ({
    id: row.id, parentId: row.parentId, date: row.date.slice(0, 10), cents: cents(row.money), category: rootOf(row.categoryId), name: row.counterparty, hidden: Boolean(row.hidden),
  })) }
}

/** What the findings need besides the figures of the ledger. */
export async function readAround(db: PrismaClient | Prisma.TransactionClient, today: string) {
  const [sources, settings, recurring, nameIsHidden] = await Promise.all([
    readSources(db, today), db.dashboardSettings.findUnique({ where: { id: 1 } }), db.recurringCharge.findMany(), hiddenNames(db),
  ])
  return { sources, savingsTarget: settings?.savingsTarget ?? 0.5, charges: recurring.map(charge => ({ ...recordedCharge(charge), hidden: nameIsHidden(charge.name) })) }
}

export async function factsOf(ledger: LedgerMetrics, { sources, charges, savingsTarget }: Awaited<ReturnType<typeof readAround>>, investments: HoldingsAt, today: string) {
  const month = today.slice(0, 7)
  const history = await Promise.all(Array.from({ length: limits.window }, (_, i) =>
    distributionAt(ledger, investments, monthOffset(month, i + 1 - limits.window))))
  const { distribution, accounts, holdings } = history[history.length - 1]
  const complete = lastMonths(today).filter(completeness(sources, today))
  const months = complete.map(month => monthFact(ledger, month))
  const inWindow = ledger.rows.filter(row => complete.includes(row.date.slice(0, 7)))
  const depositIds = new Set(accounts.filter(account => account.part === 'deposit').map(account => account.id))
  const facts: Facts = {
    today, distribution, accounts, holdings, months,
    sources: sources.map(({ name, to, card, behind, missing }) => ({ name, to, card, behind, missing })),
    deposits: [...depositIds].flatMap(id => ledger.legs.get(id) ?? []).filter(leg => leg.currency === 'CNY')
      .map(leg => ({ date: leg.date.slice(0, 10), cents: cents(leg.cents) })),
    charges,
    foreignRows: inWindow.filter(row => !row.hidden && ledger.eligible(row) && row.currency !== 'CNY').length,
    unresolvedRows: inWindow.filter(row => !row.hidden && row.state === 'unresolved').length,
    savingsTarget,
  }
  return { facts, history: history.map(item => item.distribution) }
}

export async function readFacts(db: PrismaClient, metrics: MetricsService, investments: InvestmentsService, today: string) {
  const [ledger, around] = await Promise.all([metrics.read(), readAround(db, today)])
  return factsOf(ledger, around, investments, today)
}
