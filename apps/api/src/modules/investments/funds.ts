import type { DailyPrice, FundEvent, Prisma, Security } from '../../generated/client'
import { isFundTransitDescription } from '../../ingest/ledger'
import { type Login, ownAccount, ownId } from '../../ingest/login-accounts'
import { lastScheduledClose, weekday } from '../../market/schedule'
import type { EventStage } from '../../ports'
import { shanghaiDay, shiftDay } from './dates'
import { automatic, isAutomatic } from './identity'
import { marketCents } from './numbers'
import { priceAt, signedShares } from './valuation'

const fundAccount = { id: 'alipay-invest', name: '支付宝基金', kind: 'invest', institution: '支付宝' }
/** What a login has of its own starts with its name. The ids of the first one have none. */
const scoped = (login: Login, key: string) => (login === ownLogin ? '' : login + ':') + key
const ownLogin = 'alipay'
const holdingId = (login: Login, code: string) => automatic + scoped(login, code)
/** The holdings of a fund that count the rows of this login: its automatic one, and those the owner entered, but not in the account of another person. */
const holdingsOf = <T extends { id: string; accountId: string }>(login: Login, code: string, holdings: T[]) => holdings.filter(({ id, accountId }) =>
  isAutomatic(id) ? id === holdingId(login, code) : !accountId.startsWith(fundAccount.id) || accountId === ownId(login, fundAccount.id))

export type FundRow = { id: string; kind: 'buy' | 'sell' | 'dividend'; name: string; at: string; cash: number }
type OwnerTrade = { id: string; type: string; date: string; shares: bigint; targetShares: bigint | null }
type PlannedTrade = { id: string; type: string; date: string; shares: bigint; amountCents: bigint; feeCents: bigint; cashTransactionId: string | null }
type Market = Pick<Security, 'code' | 'navFrom' | 'navTo' | 'purchaseFee'> & { prices: DailyPrice[]; events: FundEvent[] }

// Shares are counted in ten-thousandths, as stored. Funds publish them with two decimals.
const wholeShares = (value: number) => Math.round(value / 100) * 100
const sharesFor = (cents: number, price: number) => cents * 1_000_000 / price
const closingShare = 0.03

type Step = { date: string; rank: number; id: string } & (
  | { kind: 'dividend'; row: FundRow; shares: number | null; rounding: number }
  | { kind: 'split'; ratio: number }
  | { kind: 'owner'; trade: OwnerTrade }
  | { kind: 'sell'; row: FundRow; shares: number }
  | { kind: 'buy'; row: FundRow; shares: number; amount: number }
)

function dividendSteps(rows: FundRow[], events: FundEvent[], onMissing: (row: FundRow) => void): Step[] {
  const dividends = events.filter(event => event.kind === 'dividend')
  const steps: Step[] = []
  const paid = new Map<string, { row: FundRow; value: number }[]>()
  for (const row of rows) {
    const day = row.at.slice(0, 10)
    const event = dividends.filter(event => event.date < day && event.date >= shiftDay(day, -10)).at(-1)
    if (event) paid.set(event.date, [...paid.get(event.date) ?? [], { row, value: Number(event.value) }])
    else {
      onMissing(row)
      steps.push({ kind: 'dividend', date: day, rank: 0, id: row.id, row, shares: null, rounding: 0 })
    }
  }
  for (const [date, list] of paid) {
    const cash = list.reduce((total, item) => total + item.row.cash, 0)
    const { value } = list[0]
    const shares = sharesFor(cash, value)
    for (const [index, { row }] of list.entries()) {
      // The cash is rounded to a cent and the published value to a ten-thousandth.
      steps.push({ kind: 'dividend', date, rank: 0, id: row.id, row, shares: index ? null : shares, rounding: sharesFor(1, value) + shares / value })
    }
  }
  return steps
}

/** All trades of one fund, computed from its cash rows, the published values and the owner's own entries. */
export function planFund(rows: FundRow[], market: Market, owner: OwnerTrade[], { statementStart, now }: { statementStart: string; now: Date }, login: Login = ownLogin) {
  const { code, navFrom, navTo, events } = market
  const fee = market.purchaseFee ?? 0
  const closed = lastScheduledClose(now)
  const today = shanghaiDay(now)
  // Some funds also publish a value for the last day of a half-year on a weekend.
  const tradingDays = market.prices.filter(price => ![0, 6].includes(weekday(price.date)))
  const published = tradingDays.at(-1)?.date ?? ''
  const waiting: string[] = []
  let due = false
  const wait = (row: FundRow, from: string) => {
    waiting.push(row.id)
    due ||= from <= closed
  }
  const steps: Step[] = []
  const usable = rows.filter(row => {
    if (navFrom && row.at.slice(0, 10) >= shiftDay(navFrom, 20)) return true
    waiting.push(row.id)
    due = true
    return false
  })
  steps.push(...dividendSteps(usable.filter(row => row.kind === 'dividend'), events, row => {
    due ||= (navTo ?? '') < row.at.slice(0, 10) && (navTo ?? '') < closed
  }))
  for (const row of usable) {
    const day = row.at.slice(0, 10)
    if (row.kind === 'buy') {
      const from = row.at.slice(11, 16) >= '15:00' ? shiftDay(day, 1) : day
      const quote = tradingDays.find(price => price.date >= from)
      if (!quote) { wait(row, from); continue }
      const amount = Math.round(-row.cash * 1_000_000 / (1_000_000 + fee))
      steps.push({ kind: 'buy', date: quote.date, rank: 4, id: row.id, row, amount, shares: wholeShares(sharesFor(amount, Number(quote.price))) })
    } else if (row.kind === 'sell') {
      // Without a value for the payout day, the last known day may not be the day before it.
      if (published < day && day > shiftDay(today, -10)) { wait(row, day); continue }
      const quote = tradingDays.filter(price => price.date < day).at(-2)
      if (!quote) { wait(row, day); continue }
      steps.push({ kind: 'sell', date: quote.date, rank: 3, id: row.id, row, shares: wholeShares(sharesFor(row.cash, Number(quote.price))) })
    }
  }
  steps.push(...owner.map(trade => ({ kind: 'owner' as const, date: trade.date, rank: trade.targetShares === null ? 2 : 1, id: trade.id, trade })))
  const dates = [...steps.map(step => step.date), ...usable.map(row => row.at.slice(0, 10))].sort()
  const first = dates[0]
  if (first === undefined || !steps.length) return { trades: [], targets: [], waiting, due, held: 0, mayMissShares: false }
  for (const event of events) {
    if (event.kind === 'split' && event.date >= first) steps.push({ kind: 'split', date: event.date, rank: 2, id: event.date, ratio: Number(event.value) / 1_000_000 })
  }
  steps.sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.id.localeCompare(b.id))
  const openingDate = shiftDay(first, -1)
  const openingPrice = priceAt(market.prices, openingDate)

  function simulate(opening: number, closing: boolean) {
    const trades: PlannedTrade[] = []
    const targets: { id: string; shares: bigint }[] = []
    const proofs: { missing: number; tolerance: number }[] = []
    let held = opening
    let most = opening
    let factor = 1
    let corrected = false
    let soldOut = false
    const add = (id: string, type: string, date: string, shares: number, row?: FundRow, amount = Math.abs(row?.cash ?? 0)) => trades.push({
      id: automatic + id, type, date, shares: BigInt(shares), amountCents: BigInt(amount),
      feeCents: BigInt(row?.kind === 'buy' ? -row.cash - amount : 0), cashTransactionId: row?.id ?? null,
    })
    for (const step of steps) {
      if (step.kind === 'dividend') {
        if (step.shares !== null && !corrected) {
          proofs.push({ missing: (step.shares - held) / factor, tolerance: (Math.max(step.shares, most) / 100 + step.rounding) / factor })
        }
        add(step.id, 'dividend', step.date, 0, step.row)
      } else if (step.kind === 'split') {
        const extra = wholeShares(held * (step.ratio - 1))
        if (extra && closing) add(`split:${scoped(login, code)}:${step.date}`, 'reinvest', step.date, extra)
        held += extra
        factor *= step.ratio
      } else if (step.kind === 'owner') {
        if (step.trade.targetShares !== null) {
          targets.push({ id: step.id, shares: step.trade.targetShares - BigInt(held) })
          held = Number(step.trade.targetShares)
          corrected = true
        } else held += Number(signedShares(step.trade))
      } else if (step.kind === 'buy') {
        held += step.shares
        soldOut = false
        add(step.id, 'buy', step.date, step.shares, step.row, step.amount)
      } else {
        const left = held - step.shares
        if (closing && !corrected && openingPrice && left < -closingShare * held) return { missing: -left / factor }
        soldOut = left < closingShare * held
        const shares = closing && soldOut ? Math.max(held, 0) : step.shares
        held -= shares
        add(step.id, 'sell', step.date, shares, step.row)
      }
      most = Math.max(most, held)
    }
    return { trades, targets, proofs, held, corrected, soldOut }
  }

  // Without rounding a sale up to the whole holding, every dividend shows the same number of missing shares.
  const { proofs = [] } = simulate(0, false)
  const best = proofs.reduce<typeof proofs[number] | undefined>((best, proof) => best && best.tolerance <= proof.tolerance ? best : proof, undefined)
  const agree = best && proofs.every(proof => Math.abs(proof.missing - best.missing) <= proof.tolerance + best.tolerance)
  let opening = agree && openingPrice && best.missing > best.tolerance ? wholeShares(best.missing) : 0
  let result = simulate(opening, true)
  while ('missing' in result) {
    opening += Math.max(100, wholeShares(result.missing!))
    result = simulate(opening, true)
  }
  const { trades, targets, held, corrected, soldOut } = result
  trades.unshift({ id: `${automatic}opening:${scoped(login, code)}`, type: 'opening', date: openingDate, shares: BigInt(opening),
    amountCents: openingPrice ? marketCents(BigInt(opening), openingPrice.price) : 0n, feeCents: 0n, cashTransactionId: null })
  const earliest = rows.reduce((day, row) => row.at.slice(0, 10) < day ? row.at.slice(0, 10) : day, '9999')
  const mayMissShares = held > 0 && !corrected && opening === 0 &&
    (best ? !agree : earliest <= shiftDay(statementStart, 6) && !soldOut)
  return { trades, targets, waiting, due, held, mayMissShares }
}

/** The recognised fund rows of the statements, by fund. Rows the owner linked to a trade of their own are left out. */
export async function loadFunds(tx: Prisma.TransactionClient) {
  const entries = await tx.transaction.findMany({
    where: { kind: 'transfer', state: 'posted', mergedIntoId: null,
      category: '投资理财', sourceRecord: { source: 'alipay' }, OR: [{ description: { endsWith: '-买入' } }, { description: { endsWith: '至余额宝' } }] },
    select: { id: true, description: true, effectiveAt: true, sourceRecord: { select: { sourceAccount: true } } }, orderBy: [{ effectiveAt: 'asc' }, { id: 'asc' }],
  })
  const found = entries.filter(entry => isFundTransitDescription(entry.description))
  if (!found.length) return []
  const legs = await tx.$queryRaw<{ id: string; cash: bigint | number }[]>`
    SELECT coalesce(owner.id, t.id) AS id, sum(p.amountCents) AS cash
    FROM postings p JOIN accounts a ON a.id = p.accountId JOIN transactions t ON t.id = p.transactionId
    LEFT JOIN transactions owner ON owner.id = t.parentId AND t.kind IN ('fee', 'transfer')
    JOIN transactions root ON root.id = coalesce(owner.id, t.id)
    WHERE root.category = '投资理财' AND root.kind = 'transfer' AND t.state = 'posted' AND t.mergedIntoId IS NULL
      AND a.kind NOT IN ('invest', 'clearing') AND p.currency = 'CNY'
    GROUP BY coalesce(owner.id, t.id)`
  const cash = new Map(legs.map(leg => [leg.id, Number(leg.cash)]))
  const entered = await tx.holdingTrade.findMany({
    where: { cashTransactionId: { not: null }, NOT: { id: { startsWith: automatic } } }, select: { cashTransactionId: true },
  })
  const linked = new Set(entered.map(trade => trade.cashTransactionId!))
  if (linked.size) {
    const merged = await tx.transaction.findMany({ where: { mergedIntoId: { not: null }, id: { in: [...linked] } }, select: { mergedIntoId: true } })
    for (const { mergedIntoId } of merged) linked.add(mergedIntoId!)
  }
  const lookups = new Map((await tx.fundLookup.findMany()).map(item => [item.name, item]))
  const funds = new Map<string, { login: Login; name: string; code: string | null; type: string | null; known: boolean; rows: FundRow[] }>()
  for (const { id, description, effectiveAt, sourceRecord } of found) {
    const row = fundRow(id, description, effectiveAt, cash.get(id) ?? 0)
    if (!row || linked.has(id)) continue
    const lookup = lookups.get(row.name)
    const code = lookup?.status === 'matched' ? lookup.code : null
    const login = sourceRecord!.sourceAccount
    const key = `${login} ${code ?? 'name:' + row.name}`
    const fund = funds.get(key) ?? { login, name: row.name, code, type: lookup?.type ?? null, known: Boolean(lookup), rows: [] }
    fund.rows.push(row)
    funds.set(key, fund)
  }
  return [...funds.values()]
}

const fundText = /^(?:蚂蚁财富-)?(.+)-(买入|卖出至余额宝|现金分红至余额宝)$/
export const fundName = (description: string) => isFundTransitDescription(description) ? fundText.exec(description)![1] : null

function fundRow(id: string, description: string, at: string, cash: number): FundRow | undefined {
  const [, name, action] = fundText.exec(description)!
  const kind = action === '买入' ? 'buy' : action === '卖出至余额宝' ? 'sell' : 'dividend'
  // A refunded purchase leaves no cash.
  if (kind === 'buy' ? cash < 0 : cash > 0) return { id, kind, name, at, cash }
}

export const securityType = (listed: string) => /QDII|海外/.test(listed) ? 'qdii'
  : /^债券型|^指数型-固收/.test(listed) ? 'bond' : /^指数型/.test(listed) ? 'broad_index' : /^货币型/.test(listed) ? 'money' : 'mixed'

const fundInclude = {
  prices: { orderBy: { date: 'asc' } }, events: { orderBy: { date: 'asc' } }, holdings: { include: { trades: true } },
} satisfies Prisma.SecurityInclude

/**
 * Bring the automatic holdings in line with the cash rows, the stored values and the owner's entries.
 * Every run computes the whole result again, so import order, repeats and interrupted runs do not matter.
 * Returns the funds whose published values must be read before the rest can follow.
 */
export async function syncFunds(tx: Prisma.TransactionClient, now = new Date()) {
  const funds = (await loadFunds(tx)).filter(fund => fund.code)
  const stored = await tx.security.findMany({
    where: { market: 'fund', OR: [{ code: { in: funds.map(fund => fund.code!) } }, { holdings: { some: { id: { startsWith: automatic } } } }] }, include: fundInclude,
  })
  const securities = new Map(stored.map(security => [security.code, security]))
  if (!funds.length && !stored.length) return []
  // The first login comes first, so that a trade that moved to another one leaves its old holding before.
  const logins = (await tx.sourceRecord.groupBy({ by: ['sourceAccount'], where: { source: 'alipay' }, orderBy: { sourceAccount: 'asc' } })).map(item => item.sourceAccount)
  if (!logins.includes(ownLogin)) logins.unshift(ownLogin)
  const needs = new Map<string, { securityId: string; code: string; type: string; from: string }>()
  for (const login of logins) {
    const statement = await tx.transaction.findFirst({
      where: { sourceRecord: { source: 'alipay', sourceAccount: login } }, orderBy: { effectiveAt: 'asc' }, select: { effectiveAt: true },
    })
    const clock = { statementStart: statement?.effectiveAt.slice(0, 10) ?? '', now }
    for (const code of new Set([...funds.map(fund => fund.code!), ...securities.keys()])) {
      const fund = funds.find(fund => fund.login === login && fund.code === code)
      let security = securities.get(code)
      if (!security) {
        const { name, type } = funds.find(fund => fund.code === code)!
        security = await tx.security.create({ data: { market: 'fund', code, name, type: securityType(type ?? '') }, include: fundInclude })
        securities.set(code, security)
      }
      const holdings = holdingsOf(login, code, security.holdings)
      const holding = holdings.find(item => isAutomatic(item.id))
      if (!holding && (holdings.length || !fund)) continue
      const rows = fund?.rows ?? []
      const owner = holding?.trades.filter(trade => !isAutomatic(trade.id)) ?? []
      const plan = planFund(rows, security, owner, clock, login)
      if (rows.length && (plan.due || plan.held > 0 && (security.navTo ?? '') < lastScheduledClose(now))) {
        const start = shiftDay(rows.reduce((day, row) => row.at < day ? row.at : day, '9999-01-01').slice(0, 10), -31)
        const from = [start, security.navFrom, needs.get(code)?.from].filter(day => day != null).sort()[0]
        needs.set(code, { securityId: security.id, code, type: security.type, from })
      }
      await storePlan(tx, login, security, holding, plan)
    }
  }
  return [...needs.values()]
}

async function storePlan(
  tx: Prisma.TransactionClient, login: Login, { id: securityId, code }: Security,
  holding: Prisma.HoldingGetPayload<{ include: { trades: true } }> | undefined, plan: ReturnType<typeof planFund>,
) {
  const id = holdingId(login, code)
  const { trades, targets, mayMissShares } = plan
  const existing = new Map((holding?.trades ?? []).filter(trade => isAutomatic(trade.id)).map(trade => [trade.id, trade]))
  const planned = new Set(trades.map(trade => trade.id))
  const obsolete = [...existing.keys()].filter(trade => !planned.has(trade))
  for (let i = 0; i < obsolete.length; i += 400) await tx.holdingTrade.deleteMany({ where: { id: { in: obsolete.slice(i, i + 400) } } })
  if (!trades.length) {
    if (holding) await tx.holding.delete({ where: { id } })
    return
  }
  if (!holding) {
    const account = ownAccount(login, fundAccount)
    await tx.account.upsert({ where: { id: account.id }, create: account, update: {} })
    await tx.holding.create({ data: { id, accountId: account.id, securityId, mayMissShares } })
  } else if (holding.mayMissShares !== mayMissShares) await tx.holding.update({ where: { id }, data: { mayMissShares } })
  const fresh: Prisma.HoldingTradeCreateManyInput[] = []
  for (const trade of trades) {
    const current = existing.get(trade.id)
    if (!current) fresh.push({ holdingId: id, ...trade })
    else if ((Object.keys(trade) as (keyof PlannedTrade)[]).some(key => current[key] !== trade[key])) {
      await tx.holdingTrade.update({ where: { id: trade.id }, data: trade })
    }
  }
  for (let i = 0; i < fresh.length; i += 100) await tx.holdingTrade.createMany({ data: fresh.slice(i, i + 100) })
  for (const { id: trade, shares } of targets) {
    if (holding?.trades.find(item => item.id === trade)?.shares !== shares) await tx.holdingTrade.update({ where: { id: trade }, data: { shares } })
  }
}

/** Follows imports and corrections with the values that are already stored. The worker reads missing ones. */
export const fundStage: EventStage = {
  async run(tx, changedIds) {
    if (changedIds.length) await syncFunds(tx)
    return changedIds
  },
}

/** What the fund rows without an automatic holding leave in transit, and what the page says about them. */
export async function unassignedFunds(tx: Prisma.TransactionClient) {
  const funds = await loadFunds(tx)
  // Money that has to be explained by something other than a trade, on the day it is explained.
  const entries: { id: string; date: string; cents: number }[] = []
  const purchases: { id: string; name: string; date: string; state: 'waiting' | 'unknown' }[] = []
  const kept: { name: string; date: string; ids: string[] }[] = []
  if (!funds.length) return { entries, purchases, kept }
  const holdings = await tx.holding.findMany({
    where: { security: { market: 'fund', code: { in: funds.flatMap(fund => fund.code ?? []) } } },
    include: { security: { select: { code: true, name: true } }, trades: { orderBy: { date: 'asc' } } },
  })
  const start = await tx.transaction.findFirst({ where: { state: 'posted' }, orderBy: { effectiveAt: 'asc' }, select: { effectiveAt: true } })
  for (const { login, name, code, known, rows } of funds) {
    const own = code ? holdingsOf(login, code, holdings.filter(holding => holding.security.code === code)) : []
    const auto = own.find(holding => isAutomatic(holding.id))
    if (auto) {
      const done = new Set(auto.trades.map(trade => trade.cashTransactionId))
      for (const row of rows) if (row.kind === 'buy' && !done.has(row.id)) purchases.push({ id: row.id, name, date: row.at.slice(0, 10), state: 'waiting' })
      continue
    }
    if (own.length) kept.push({ name: own[0].security.name, date: rows[0].at.slice(0, 10), ids: rows.map(row => row.id) })
    const updates = own.flatMap(holding => holding.trades)
      .filter(trade => !['dividend', 'reinvest'].includes(trade.type) && !trade.cashTransactionId).map(trade => trade.date).sort()
    let balance = 0
    let missing = 0
    for (const row of rows) {
      const date = row.at.slice(0, 10)
      if (row.kind === 'dividend') entries.push({ id: row.id, date, cents: row.cash })
      else if (own.length) {
        // The next number the owner entered for this holding already contains the row.
        const update = updates.find(update => update >= date)
        if (update) entries.push({ id: row.id, date: update, cents: row.cash })
      } else {
        balance -= row.cash
        missing = Math.max(missing, -balance)
        if (row.kind === 'buy') purchases.push({ id: row.id, name, date, state: known && !code ? 'unknown' : 'waiting' })
      }
    }
    // More money came back than was paid in, so the rest was held before the books begin.
    if (missing) entries.push({ id: rows[0].id, date: start!.effectiveAt.slice(0, 10), cents: missing })
  }
  return { entries, purchases, kept }
}
