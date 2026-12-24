import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Investments } from '@ledger/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { investments } from '../dev/fixtures'
import { InvestmentsPage } from './pages/investments'

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-11-28T07:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

function show(data: Investments) {
  const client = new QueryClient()
  client.setQueryData(['investments', '2026-11'], data)
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><InvestmentsPage /></QueryClientProvider>)
  return (part = html) => part.replace(/<[^>]*>/g, '')
}
const row = (html: string, name: string) => html.slice(html.indexOf(name)).split('类型')[0]

it('shows the return since purchase beside the month and names the realised part of the total', () => {
  const text = show(investments)()
  expect(text).toContain('持有收益 +¥37,645.00 · 已实现 +¥805.00')
  expect(row(text, '沪深300')).toContain('+¥21,200.00+15.0%另已实现 +¥320.00')
  expect(row(text, '长江电力')).toMatch(/\+¥1,300\.00\+8\.8%等待新价格11月27日起/)
})

it('puts holdings without shares into a closed section at the end', () => {
  const text = show(investments)()
  expect(text).toContain('6 个持仓')
  expect(text).toMatch(/已清仓 · 1 只医药主题混合.*已实现 \+¥485\.00$/)
  expect(text.match(/医药主题混合/g)).toHaveLength(1)
  const held = structuredClone(investments)
  held.funds.pop()
  held.totalReturn.realized.cents = 0
  expect(show(held)()).not.toMatch(/已清仓|已实现 \+¥0/)
})

it('says unknown and not zero without a price', () => {
  const data = structuredClone(investments)
  Object.assign(data.stocks[1], { holdingReturn: { cents: null, partial: true, reasons: ['missing_price'] }, holdingReturnRate: null, realizedReturn: { cents: null, partial: true, reasons: ['missing_price'] } })
  expect(row(show(data)(), '长江电力')).toContain('未知')
})
