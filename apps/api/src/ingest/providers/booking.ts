import { creditCard } from '../cards'
import type { Account } from '../login-accounts'
import type { BillRow } from '../parser'
import { type DebitKind, debitKind } from '../parsers/debit'
import type { Role } from './contract'
import { bankOf, oneBill, storedFormat } from './index'

/** An equal payment is in the books from another format of this account, and nothing tells whether it is the same one. */
export const possiblySameReason = 'possible_same_payment'
/** The owner said that it is another payment, and a later file says that it is the same one. It counts as the owner said until they answer again. */
export const contradictedReason = 'answer_contradicted'
/** The owner said that a row of the bank is an exchange, and the file of a wallet has the same money as this row. Both count until they answer again. */
export const exchangeContradicted = 'exchange_contradicted'
/** The owner chose an account for this row, and a later file has the same money on another one. Both count until they answer again. */
export const accountContradicted = 'account_contradicted'
/** Starts the field of a correction, followed by a number. Its value is a payment that was in the books when the owner said that the row is another one. */
export const otherField = 'other_payment:'
/** The owner said that a payment repays a loan, and the file of a shop shows it as the repayment of its own debt. What the shop lists does not count until they answer again. */
export const loanContradicted = 'loan_contradicted'
/** The owner said again that it repays the loan. What the shop lists is the same money, so it does not count. */
export const loanKept = 'loan_kept'
/** Starts the field of a correction of a shop's row, like otherField. Its value is a payment that stays with its loan. */
export const loanField = 'loan_payment:'
export const cardTransfer = '转账汇款'
export const cardRepayment = '信用还款'
export const deposit = '大额存单'

type Booking = { kind: string; category: string | null }
const transfers: Partial<Record<Role, string>> = {
  'card-repayment': cardRepayment, 'other-repayment': '信用卡还款', deposit, 'own-transfer': cardTransfer, investment: '投资理财',
}
const categories: Partial<Record<Role, string>> = {
  salary: '工资', interest: '利息', 'housing-fund': '公积金', reward: '其他', insurance: '保险', loan: '房租房贷', fee: '手续费', person: cardTransfer,
}

/** Kind and category of a row. On a credit card, money that comes back without a reason is a refund. */
export function bookingOf(product: 'debit' | 'credit', { role = 'unknown', direction }: Pick<BillRow, 'role' | 'direction'>): Booking {
  const into = direction === '收入'
  const transfer = transfers[role]
  if (transfer && (product === 'debit' || into && role !== 'investment' && role !== 'deposit')) return { kind: 'transfer', category: transfer }
  if (role === 'refund' || product === 'credit' && into && role !== 'reward') return { kind: 'refund', category: null }
  return { kind: into ? 'income' : 'expense', category: categories[role] ?? null }
}

/** The wallet a card paid through, which then has the same payment in its own file. */
export function walletOf({ role, direction, counterparty, description }: BillRow) {
  if (role !== 'refund' && !(role === 'wallet' && direction === '支出')) return null
  const text = `${counterparty} ${description}`.normalize('NFKC')
  return /支付宝/.test(text) ? '支付宝' : /财付通|微信支付/.test(text) ? '财付通' : null
}

/** The account of a card in one currency. The wallets name the one in yuan the same way: 工商银行储蓄卡(9876). */
export function accountOf(source: string, digits: string, currency: string): Account {
  if (source === oneBill.source) return creditCard(digits, currency !== 'CNY')
  const { bank, product } = bankOf(source)!
  const foreign = currency === 'CNY' ? '' : currency
  return {
    id: `bank:${bank}:${digits}${foreign && `:${foreign}`}`, kind: product === 'credit' ? 'liability' : 'bank',
    name: `${bank} ${digits}${foreign && ` ${foreign}`}`, ...(foreign && { currency }),
  }
}

const storedKinds: Record<string, DebitKind> = { [cardTransfer]: 'self', [deposit]: 'deposit', [cardRepayment]: 'repayment' }
/** The same as debitKind for a booked row. The older importers say it with the text, the others with the category. */
export function bookedKind({ source, kind, category, description, counterparty, out }: {
  source: string; kind: string; category: string | null; description: string; counterparty: string; out: boolean
}): DebitKind {
  if (storedFormat(source)) {
    const printed = debitKind({ type: description, counterparty, direction: out ? '支出' : '收入' })
    if (printed !== 'other' || !category) return printed
  }
  if (kind === 'transfer') return storedKinds[category ?? ''] ?? 'other'
  // Whatever else the bank names is no move between two accounts of the owner.
  return kind === 'refund' ? 'refund' : category === cardTransfer ? 'person' : category ? 'insurance' : 'other'
}
