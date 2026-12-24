import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Role } from '@ledger/shared'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { accountOverview, accounts, advice, categoryDetail, categoryNodes, categorySummary, investments, overview, rows } from '../dev/fixtures'
import { Header } from './components'
import { FamilySettings } from './family'
import { AccountsPage } from './pages/accounts'
import { CategoriesPage } from './pages/categories'
import { HoldingDialog, InvestmentsPage } from './pages/investments'
import { OverviewPage } from './pages/overview'
import { TransactionsPage } from './pages/transactions'
import { RoleContext } from './role'

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-11-22T07:04:30Z') }) })
afterEach(() => { vi.useRealTimers() })

const partial = { cents: 100, partial: true, reasons: ['unresolved_rows' as const] }
const detail = { account: accounts[0], month: '2026-11', inflow: partial, outflow: partial, change: partial, series: [], entries: rows, entryCount: rows.length }
const page = { page: 1, pageSize: 100, total: 500, accounts: [], entries: rows }
const returnFields = ['totalReturn', 'cost', 'holdingReturn', 'holdingReturnRate', 'realizedReturn']
// The server leaves these out of what the family gets.
const asFamily = (value: unknown) => JSON.parse(JSON.stringify(value, (key, part) => ['inboxCount', 'lastImportAt', 'toVerify', 'rules', ...returnFields].includes(key) ? undefined : part))
function render(role: Role, content: ReactNode, empty = false) {
  const client = new QueryClient()
  const data: [unknown[], unknown][] = [
    [['overview', 'month', '2026-11'], empty ? { ...overview, accountCount: 0, transactionCount: 0, lastImportAt: null } : { ...overview, income: { ...overview.income, value: partial }, upcoming: [] }],
    [['accounts', '2026-11'], empty ? { ...accountOverview, groups: [] } : accountOverview], [['account', accounts[0]!.id, '2026-11'], detail],
    [['category-summary', '2026-11', 'expense'], empty ? { ...categorySummary, count: 0 } : categorySummary], [['category', categorySummary.categories[0]!.id, '2026-11'], categoryDetail],
    [['categories'], categoryNodes], [['investments', '2026-11'], empty ? { ...investments, funds: [], stocks: [] } : investments], [['transactions', 'page=1'], page],
    ...investments.funds.map(({ id }): [unknown[], unknown] => [['trades', id], [{ id: 'first', type: 'opening', date: '2026-01-01', shares: '100', amountCents: 189000, feeCents: 0, automatic: true }]]), [['advice'], advice], [['family-login'], { active: true }],
  ]
  for (const [key, value] of data) client.setQueryData(key, role === 'family' ? asFamily(value) : value)
  return renderToStaticMarkup(<QueryClientProvider client={client}><RoleContext.Provider value={role}>{content}</RoleContext.Provider></QueryClientProvider>)
}
const pages = { header: <Header path="/" logout={() => {}} />, overview: <OverviewPage />, transactions: <TransactionsPage />, categories: <CategoriesPage />, accounts: <AccountsPage />, investments: <InvestmentsPage /> }
const ownerOnly = /导入|待处理|待核对|设置|优化|问账本|周期扣款|规则|新增|编辑|更新余额|合并|删除|录入|填写|管理|没填|只读|权限|家人|猜的|隐藏/

it.each(Object.entries(pages))('shows the family no action and no trace of the owner\'s work: %s', (_, content) => {
  const text = (role: Role, empty = false) => render(role, content, empty).replace(/手动录入余额/g, '').replace(/<option.*?<\/option>/g, '').replace(/<[^>]*>/g, ' ')
  expect(text('owner')).toMatch(ownerOnly)
  for (const empty of [false, true]) {
    expect(text('family', empty)).not.toMatch(ownerOnly)
    expect(render('family', content, empty)).not.toMatch(/href="\/(?:import|advice|settings)|隐藏|恢复显示/)
  }
})

it('shows cost and returns since the purchase to the owner only', () => {
  const returns = /持有收益|累计收益|累计投入|已实现|成本|没有买入记录/
  const [held, sold] = [investments.funds[0]!, investments.funds.at(-1)!]
  const text = (role: Role, content: ReactNode) => render(role, content).replace(/<[^>]*>/g, ' ')
  const drawer = (role: Role, holding: typeof held) => text(role, <HoldingDialog holding={role === 'family' ? asFamily(holding) : holding} close={() => {}} />)
  const page = { owner: text('owner', <InvestmentsPage />), family: text('family', <InvestmentsPage />) }
  for (const label of ['累计收益', '累计投入', '持有收益', '已实现']) expect(page.owner).toContain(label)
  for (const label of ['持有成本', '持有收益', '已实现', '没有买入记录']) expect(drawer('owner', held)).toContain(label)
  expect(drawer('owner', sold)).toContain('已实现')
  for (const seen of [page.family, drawer('family', held), drawer('family', sold)]) {
    expect(seen).not.toMatch(returns)
    expect(seen).not.toMatch(/未知|待补充/)
    expect(seen).toContain('本月收益')
  }
  for (const label of ['持仓市值', '净值日期', '资产配置', '已清仓 · 1 只', sold.name]) expect(page.family).toContain(label)
  for (const label of ['市值', '单价', '交易记录', '期初持仓']) expect(drawer('family', held)).toContain(label)
  // The column is gone with its two headers and six cells.
  const cells = (role: Role) => render(role, <InvestmentsPage />).match(/<t[hd][ >]/g)!.length
  expect(cells('owner') - cells('family')).toBe(8)
})

it('lets the owner change and remove the password of the family', () => {
  const html = render('owner', <FamilySettings />)
  for (const text of ['家人在同一个登录页', '更换', '移除', 'minLength="8"', 'type="password"']) expect(html).toContain(text)
})
