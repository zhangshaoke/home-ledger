import { renderToStaticMarkup } from 'react-dom/server'
import type { TransactionView } from '@ledger/shared'
import { expect, test } from 'vitest'
import { TransactionRow, transactionReason } from './transaction-row'

const entry: TransactionView = {
  id: 't1', effectiveAt: '2026-01-05 10:00:00', kind: 'expense', state: 'posted', reason: null, counterparty: '京东', description: '财付通', category: null, currency: 'CNY', amountCents: 13_177,
  postings: [], categoryId: null, categoryName: null, parentCategoryName: null, categorySource: null, categoryConfirmed: false, categoryGuessed: false, note: null, card: null, method: null,
  channel: 'wechat', originalCurrency: null, originalAmountCents: null, mergedCopies: [],
}
const text = (more: Partial<TransactionView> = {}) => renderToStaticMarkup(<table><tbody><TransactionRow entry={{ ...entry, ...more }} /></tbody></table>)

test('a payment shows what the shop lists about it', () => {
  expect(text()).toContain('财付通')
  expect(text({ order: { shop: '京东', seller: '示例旗舰店', goods: '示例电水壶（已退款 89.84）', number: '300000000001' } })).toContain('京东 · 示例旗舰店 · 示例电水壶（已退款 89.84） · 订单 300000000001')
  // Nothing is said twice, and a missing number leaves no empty word.
  const bare = text({ order: { shop: '京东', seller: '京东', goods: '示例抽纸', number: null } })
  expect(bare).toContain('>京东 · 示例抽纸<')
  expect(transactionReason('possible_same_payment')).toBe('账本里有一笔很像的，可能是同一笔')
  expect(transactionReason('exchange_contradicted')).toBe('和你说的换汇可能是同一笔钱，在「待处理」里等你确认')
  expect(transactionReason('loan_contradicted')).toBe('和你说的还贷款可能是同一笔钱，在「待处理」里等你确认')
  expect(transactionReason('loan_kept')).toBe('你说这笔钱是还贷款，所以不另外记')
  expect(transactionReason('account_contradicted')).toBe('和另一个账户里的一笔可能是同一笔钱，在「待处理」里等你确认')
  expect(transactionReason('answer_contradicted')).toBe('你回答过「是另一笔」，后来的账单看来是同一笔，先按你的回答记')
})
