import { BadRequestException, NotFoundException } from '@nestjs/common'
import type { InboxAction, InboxItem } from '@ledger/shared'
import { retryWrite } from '../../database'
import type { PrismaClient } from '../../generated/client'
import type { InboxContributor } from '../../ports'
import { merchantKey } from '../categories/merchants'
import { transactionViews } from '../categories/transaction-view'
import { JournalLedger } from '../journal/figures'
import type { LedgerMetrics, MetricsService } from '../metrics/metrics.service'
import type { LoansService } from './service'

const yuan = (cents: bigint) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' }).format(Number(cents < 0n ? -cents : cents) / 100)
const action = (id: string, label: string): InboxAction => ({ id, label, input: 'none', suggestion: null })

/** Payments that could belong to a loan, and figures of the bank that do not fit the payments. */
export function loansInbox(db: PrismaClient, metrics: MetricsService, loans: LoansService): InboxContributor {
  const types: InboxContributor['types'] = ['loan_payment', 'loan_check']

  async function list(reading?: Promise<LedgerMetrics>) {
    if (!await db.loan.count()) return []
    const ledger = await (reading ?? metrics.read())
    if (!(ledger instanceof JournalLedger)) return []
    const nameOf = (id: string) => ledger.accounts.find(account => account.id === id)!.name
    const late = new Map(ledger.loans.flatMap(({ loan, course }) => (course?.late ?? []).map(payment => [payment.id, loan.id])))
    const items: InboxItem[] = []
    const views = new Map<string, Awaited<ReturnType<typeof transactionViews>>[number]>()
    const ids = ledger.unclear.map(({ id }) => id)
    for (let start = 0; start < ids.length; start += 100) for (const view of await transactionViews(db, ids.slice(start, start + 100))) views.set(view.id, view)
    for (const row of ledger.unclear) {
      const view = views.get(row.id)
      if (!view) continue
      const gone = late.get(row.id)
      items.push({ id: 'loan_payment:' + row.id, type: 'loan_payment', title: view.counterparty || view.description || '一笔还款', month: row.date.slice(0, 7), createdAt: row.date,
        detail: gone ? `「${nameOf(gone)}」已经还清，这笔钱是之后付的。如果还没还清，请在「账户」里填新的剩余本金。` : `${row.date.slice(0, 10)} 付了 ${yuan(row.cents)}，可能是还贷款：金额和平时不一样，或者不止一笔贷款对得上。`,
        transactions: [view], batchId: null, accountId: null, actions: [
          ...gone ? [] : ledger.loans.flatMap(({ loan }) => [action('loan:' + loan.id, `是「${nameOf(loan.id)}」的还款`),
            ...row.principal || !merchantKey(row.counterparty) ? [] : [action('usual:' + loan.id, `是「${nameOf(loan.id)}」的还款，以后每月都是这个金额`), action('falling:' + loan.id, `是「${nameOf(loan.id)}」的还款，以后每月递减`)]]),
          action('none', '不是还贷款'),
        ] })
    }
    for (const { loan, course } of ledger.loans) {
      const states = await loans.states(ledger, loan.id)
      for (const stretch of course?.stretches ?? []) if (states.get(stretch) === 'question') {
        const less = stretch.interest < (stretch.expected ?? 0n)
        items.push({ id: 'loan_check:' + stretch.to.id, type: 'loan_check', title: nameOf(loan.id), month: stretch.to.day.slice(0, 7), createdAt: stretch.to.day, transactions: [], batchId: null, accountId: loan.id,
          detail: `${stretch.from.day} 到 ${stretch.to.day}，剩余本金和还款对不上，差 ${yuan(stretch.open)}。` + (less ? '可能少记了一笔还款，比如公积金还的，可以在「账户」里补上。' : '可能利率变了，或者有一笔不是还这笔贷款的。') + '也可能是剩余本金填错了。',
          actions: [action('accept', '剩余本金没填错，就这样算')] })
      }
    }
    return items
  }

  return {
    types, list,
    async act(id, input) {
      const item = (await list()).find(item => item.id === id)
      if (!item) throw new NotFoundException('Inbox item not found')
      if (!item.actions.some(action => action.id === input.action)) throw new BadRequestException('Invalid inbox action')
      const key = id.slice(id.indexOf(':') + 1)
      if (item.type === 'loan_check') {
        await retryWrite(() => db.balanceSnapshot.update({ where: { id: key }, data: { acknowledged: true } }))
        return
      }
      const [view] = item.transactions
      const loanId = input.action === 'none' ? null : input.action.slice(input.action.indexOf(':') + 1)
      await retryWrite(() => db.$transaction(async tx => {
        if (/^(usual|falling):/.test(input.action)) {
          const rule = { payee: merchantKey(view.counterparty)!, amountCents: BigInt(Math.abs(view.amountCents)) }
          const known = await tx.loanRule.findUnique({ where: { payee_amountCents: rule } })
          if (!known) {
            await tx.loanRule.create({ data: { ...rule, loanId: loanId!, fallsFrom: input.action.startsWith('falling:') ? item.createdAt.slice(0, 10) : null } })
            return
          }
        }
        await tx.loanChoice.upsert({ where: { transactionId: key }, create: { transactionId: key, loanId }, update: { loanId } })
      }))
    },
  }
}
