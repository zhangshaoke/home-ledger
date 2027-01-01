import type { Prisma } from '../../generated/client'
import { merchantKey } from '../categories/merchants'
import type { Account, Entry as Row, Leg } from '../metrics/ledger'
import type { BalanceSnapshot } from '../../generated/client'
import { falling, follow, type Course, type Loan, type Payment, type Rule } from './loan'

export interface Loans {
  list: Loan[]
  /** What the owner said about single payments: a loan, or null for none. */
  choices: Map<string, string | null>
}
export const noLoans: Loans = { list: [], choices: new Map() }

export async function readLoans(tx: Prisma.TransactionClient): Promise<Loans> {
  const loans = await tx.loan.findMany({ orderBy: { accountId: 'asc' } })
  if (!loans.length) return noLoans
  const [rates, rules, payments, choices] = await Promise.all([
    tx.loanRate.findMany({ orderBy: { from: 'asc' } }), tx.loanRule.findMany({ orderBy: [{ payee: 'asc' }, { amountCents: 'asc' }] }),
    tx.loanPayment.findMany({ orderBy: [{ date: 'asc' }, { id: 'asc' }] }),
    // An answer about a copy is one about the payment that it was merged into. The payment's own answer counts more.
    tx.$queryRaw<{ id: string; loanId: string | null }[]>`
      SELECT coalesce(t.mergedIntoId, t.id) AS id, c.loanId FROM loan_choices c JOIN transactions t ON t.id = c.transactionId ORDER BY t.mergedIntoId IS NULL, t.id`,
  ])
  const own = <T extends { loanId: string }>(items: T[], id: string) => items.filter(item => item.loanId === id)
  return { choices: new Map(choices.map(({ id, loanId }) => [id, loanId])), list: loans.map(({ accountId: id, dueDay, converted, previousGroup, previousRepaymentDay }): Loan => ({
    id, dueDay, converted, previousGroup, previousRepaymentDay, rates: own(rates, id).map(({ from, rate }) => ({ from, rate })),
    rules: own(rules, id).map(({ payee, amountCents, fallsFrom }) => ({ payee, cents: amountCents, fallsFrom })), outside: own(payments, id).map(({ id, date, amountCents }) => ({ id, date, cents: amountCents })),
  })) }
}

export interface LoanBooks { rows: Row[]; legs: Leg[]; accounts: Account[]; snapshots: BalanceSnapshot[]; loans: Loans }
export interface LoanState { loan: Loan; course?: Course }

/** What a bank writes for a repayment. Rent has the same category, but no such word. */
export const saysLoan = ({ counterparty, description }: Pick<Row, 'counterparty' | 'description'>) => /贷款还款|还贷|房贷|按揭/.test(counterparty + ' ' + description)
const abs = (value: bigint) => value < 0n ? -value : value

/** Every loan with its payments, and the payments that could belong to one. counted: which payment moves which loan. belongs: the same, also before the first typed principal. */
export function followLoans({ rows, legs, snapshots, loans: { list, choices } }: LoanBooks): { states: LoanState[]; counted: Map<string, string>; belongs: Map<string, string>; unclear: Row[] } {
  const counted = new Map<string, string>()
  const belongs = new Map<string, string>()
  if (!list.length) return { states: [], counted, belongs, unclear: [] }
  const ids = new Set(list.map(({ id }) => id))
  const starts = new Map(list.map(({ id }) => [id, snapshots.find(item => item.accountId === id)?.effectiveAt.slice(0, 10) ?? '9999']))
  const first = [...starts.values()].sort()[0]
  const payees = new Map<string, Loan[]>()
  for (const loan of list) for (const payee of new Set(loan.rules.map(rule => rule.payee))) payees.set(payee, [...payees.get(payee) ?? [], loan])
  const legsOf = new Map<string, Leg[]>()
  for (const leg of legs) {
    const own = legsOf.get(leg.transactionId)
    if (own) own.push(leg)
    else legsOf.set(leg.transactionId, [leg])
  }
  const keys = new Map<string, string | null>()
  const keyOf = (name: string) => {
    if (!keys.has(name)) keys.set(name, merchantKey(name))
    return keys.get(name)!
  }
  const payments = new Map<string, Payment[]>(list.map(loan => [loan.id, loan.outside.map(({ id, date, cents }) => ({ id, day: date, cents, kind: 'instalment', spending: false }))]))
  const unclear: Row[] = []
  /** What the payment took from the bank, and the day it did. */
  const paidBy = (row: Row) => {
    const own = legsOf.get(row.id) ?? []
    const into = own.find(leg => ids.has(leg.accountId))
    const moved = row.principal ? -own.reduce((sum, leg) => sum + leg.cents, 0n) : into ? into.cents : abs(row.cents)
    // Principal counts where the money left the bank, so that both sides of it are in one month.
    return { into, cents: moved || abs(row.cents), day: (row.kind === 'expense' ? row.date : own.map(leg => leg.date).sort()[0] ?? row.date).slice(0, 10) }
  }
  const lines = new Map<Rule, ReturnType<typeof falling>>()
  for (const { id, dueDay, rules } of list) for (const rule of rules) if (rule.fallsFrom) {
    const known = rows.filter(row => row.state === 'posted' && row.currency === 'CNY' && row.kind === 'expense' && !row.principal && keyOf(row.counterparty) === rule.payee && (!choices.has(row.id) || choices.get(row.id) === id))
    lines.set(rule, falling({ day: rule.fallsFrom, cents: rule.cents }, known.map(paidBy), dueDay ?? Number(rule.fallsFrom.slice(8))))
  }
  const fits = (rule: Rule, day: string, cents: bigint) => lines.get(rule)?.(day, cents) ?? rule.cents === cents
  const refunds: Row[] = []
  for (const row of rows) {
    if (row.state !== 'posted' || row.currency !== 'CNY') continue
    const { into, cents, day } = paidBy(row)
    if (row.kind !== 'expense' && !row.principal && !(row.kind === 'transfer' && into)) {
      if (row.kind === 'refund' && row.parentId) refunds.push(row)
      continue
    }
    const key = keyOf(row.counterparty)
    const known = payees.get(key ?? '') ?? []
    const fitting = known.filter(loan => row.principal || loan.rules.some(rule => rule.payee === key && fits(rule, day, cents)))
    const loan = choices.has(row.id) ? choices.get(row.id) : into ? into.accountId : fitting.length === 1 ? fitting[0].id : undefined
    if (loan && ids.has(loan)) {
      belongs.set(row.id, loan)
      const usual = list.find(({ id }) => id === loan)!.rules.some(rule => fits(rule, day, cents))
      payments.get(loan)!.push({ id: row.id, day, cents, kind: row.principal || into && !usual ? 'prepayment' : 'instalment', spending: row.kind === 'expense', ...usual && { usual },
        ...cents < 0n && row.parentId && { of: row.parentId } })
    } else if (loan === undefined && !row.hidden && cents > 0n && row.date.slice(0, 10) > first && (known.length || row.principal || saysLoan(row))) unclear.push(row)
  }
  for (const { id, parentId, date, cents } of refunds) {
    const loan = belongs.get(parentId!)
    if (loan) payments.get(loan)!.push({ id, day: date.slice(0, 10), cents: -abs(cents), kind: 'instalment', spending: true, of: parentId! })
  }
  const byId = new Map(rows.map(row => [row.id, row]))
  const states = list.map((loan): LoanState => {
    const typed = snapshots.filter(item => item.accountId === loan.id)
      .map(({ id, effectiveAt, balanceCents, acknowledged }) => ({ id, day: effectiveAt.slice(0, 10), cents: -balanceCents, accepted: acknowledged }))
      .sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0)
    const course = follow(loan, typed, payments.get(loan.id)!)
    for (const { payment } of course?.paid ?? []) counted.set(payment.id, loan.id)
    for (const { id } of course?.late ?? []) {
      const row = byId.get(id)
      if (row && !row.hidden && !choices.has(id)) unclear.push(row)
    }
    return { loan, course }
  })
  return { states, counted, belongs, unclear }
}

/**
 * The books as if no loan had been set up, for the old sums. An account that was there before is again what it was, with every typed balance.
 * One that only the loan made is not there. No payment can name such an account, so nothing else changes.
 */
export function hideLoans<T extends LoanBooks>(books: T): T {
  const { list } = books.loans
  if (!list.length) return books
  const converted = new Map(list.filter(loan => loan.converted).map(loan => [loan.id, loan]))
  const made = new Set(list.filter(loan => !loan.converted).map(({ id }) => id))
  return { ...books, loans: noLoans, snapshots: books.snapshots.filter(({ accountId }) => !made.has(accountId)), accounts: books.accounts.filter(({ id }) => !made.has(id)).map(account => {
    const loan = converted.get(account.id)
    return loan ? { ...account, dashboardGroup: loan.previousGroup, repaymentDay: loan.previousRepaymentDay } : account
  }) }
}
