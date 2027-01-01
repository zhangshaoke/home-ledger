import type { PaymentFlow } from '@ledger/shared'
import type { Prisma } from '../../generated/client'
import { accountLabel } from '../../ingest/people'
import { loanPrincipal, nodes } from '../categories/taxonomy'
import { evaluateLinks } from '../investments/links'
import { readLoans } from '../loans/books'
import { readAccounts, readPayments, shanghaiToday } from '../metrics/ledger'
import { journal, type Equity, type Line } from './journal'
import { figureSource } from './source'

const names: Partial<Record<Equity, string>> = { left: '账本以外', unknown_account: '账户不明', loan_principal: nodes.get(loanPrincipal)!.name, open: '未平' }

/** From where to where the money of payments went, by the entries of the journal. Empty while the figures come from the old sums. */
export async function paymentFlows(tx: Prisma.TransactionClient, ids: string[]): Promise<Map<string, PaymentFlow>> {
  const result = new Map<string, PaymentFlow>()
  if (!ids.length || await figureSource() === 'sums') return result
  const [[rows, legs], accounts, { valid: links }] = [await readPayments(tx, ids), await readAccounts(tx), await evaluateLinks(tx)]
  const loans = await readLoans(tx)
  const snapshots = loans.list.length ? await tx.balanceSnapshot.findMany({ where: { accountId: { in: loans.list.map(loan => loan.id) } }, orderBy: { effectiveAt: 'asc' } }) : []
  const labels = new Map(accounts.map(account => [account.id, accountLabel(account)]))
  const trades = new Map([...links.values()].flatMap(({ trade, eventIds }) => eventIds.filter(id => ids.includes(id)).map(id => [id, trade.holdingId])))
  const holdings = new Map((await tx.holding.findMany({ where: { id: { in: [...trades.values()] } }, select: { id: true, accountId: true } })).map(item => [item.id, item.accountId]))
  const fees = new Set(rows.filter(row => row.kind === 'fee').map(row => row.id))
  const places = new Map<string, Map<string, { name: string; cents: bigint }>>()
  const nameOf = (line: Line, id: string) => {
    if (line.book === 'account') return labels.get(line.id)!
    if (line.book === 'income' || line.book === 'expense') return nodes.get(line.id)?.name ?? (fees.has(id) ? '手续费' : '待分类')
    if (line.book === 'transit') return labels.get(holdings.get(trades.get(id) ?? '') ?? '') ?? '在途'
    if (line.book === 'equity') return line.of ? labels.get(line.of)! : names[line.id]
    return undefined
  }
  for (const { origin: { type, id }, lines } of journal({ rows, legs, accounts, links, snapshots, loans, positions: [], funds: [], today: shanghaiToday() })) {
    // What the payment did to a debt is not where the money went.
    if (type === 'loan') continue
    const sums = places.get(id) ?? new Map<string, { name: string; cents: bigint }>()
    for (const line of lines) {
      const name = nameOf(line, id)
      // A payment with two dates waits in between. That is no place.
      if (!name) continue
      // Two accounts can have one name.
      const key = [line.book, line.id, 'of' in line && line.of, line.currency].join(' ')
      sums.set(key, { name, cents: (sums.get(key)?.cents ?? 0n) + line.cents })
    }
    places.set(id, sums)
  }
  for (const [id, sums] of places) {
    const of = (sign: bigint) => [...new Set([...sums.values()].filter(({ cents }) => cents * sign > 0n).map(({ name }) => name))]
    const flow = { from: of(-1n), to: of(1n) }
    if (flow.from.length && flow.to.length) result.set(id, flow)
  }
  return result
}
