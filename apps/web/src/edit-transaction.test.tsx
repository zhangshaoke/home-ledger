import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CategoryNode, TransactionView } from '@ledger/shared'
import { expect, it } from 'vitest'
import { rows } from '../dev/fixtures'
import { Edit } from './pages/transactions'
import { TransactionRow } from './transaction-row'

const leaf = (id: string, name: string): CategoryNode => ({ id, name, kind: 'transfer', fixed: false, children: [] })
const nodes: CategoryNode[] = [{ ...leaf('transfer', '账户互转'), children: [leaf('transfer-1', '转入转出'), leaf('transfer-3', '还贷款本金')] }]
const expense = rows.find(row => row.kind === 'expense')!
const repaid: TransactionView = { ...expense, kind: 'transfer', categoryId: 'transfer-3', categoryName: '还贷款本金' }

function edit(entry: TransactionView) {
  const client = new QueryClient()
  client.setQueryData(['categories'], nodes)
  return renderToStaticMarkup(<QueryClientProvider client={client}><Edit entry={entry} close={() => {}} /></QueryClientProvider>)
}

it('offers 还贷款本金 for an expense and for a row that has it, but not for income', () => {
  expect(edit(expense)).toContain('账户互转 / 还贷款本金')
  expect(edit(expense)).toContain('保存为此商户的规则')
  expect(edit(repaid)).toContain('账户互转 / 还贷款本金')
  expect(edit(repaid)).toContain('只对这一笔生效')
  expect(edit(repaid)).not.toContain('保存为此商户的规则')
  expect(edit({ ...expense, kind: 'income' })).not.toContain('还贷款本金')
})

it('shows from where to where the money went, and nothing when that is not known', () => {
  const entry = { ...expense, flow: { from: ['合成银行卡', '合成钱包'], to: ['餐饮'] } }
  const row = (entry: TransactionView) => renderToStaticMarkup(<table><tbody><TransactionRow entry={entry} /></tbody></table>)
  for (const html of [edit(entry), row(entry)]) expect(html).toContain('合成银行卡、合成钱包 → 餐饮')
  for (const html of [edit({ ...entry, flow: undefined }), row({ ...entry, flow: undefined })]) expect(html).not.toContain('→')
})

it('does not repeat in the row what the accounts of a transfer say', () => {
  const [card, wallet] = ['合成银行卡', '合成钱包'].map(name => ({ ...expense.postings[0]!, account: { ...expense.postings[0]!.account, name, person: undefined } }))
  const entry: TransactionView = { ...expense, kind: 'transfer', postings: [card!, wallet!], flow: { from: ['合成银行卡'], to: ['合成钱包'] } }
  const count = (entry: TransactionView) => renderToStaticMarkup(<table><tbody><TransactionRow entry={entry} /></tbody></table>).split('合成银行卡 → 合成钱包').length - 1
  expect(count(entry)).toBe(1)
  expect(count({ ...entry, postings: [wallet!, card!] })).toBe(1)
  expect(edit(entry)).toContain('合成银行卡 → 合成钱包')
})

it('names the category in the list, where other transfers only say 不计收支', () => {
  const row = (entry: TransactionView) => renderToStaticMarkup(<table><tbody><TransactionRow entry={entry} /></tbody></table>)
  expect(row(repaid)).toContain('还贷款本金')
  expect(row(repaid)).not.toContain('不计收支')
  expect(row({ ...repaid, categoryId: 'transfer', categoryName: '账户互转' })).toContain('不计收支')
})
