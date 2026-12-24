import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Role } from '@ledger/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { categoryDetail, categorySummary, overview } from '../dev/fixtures'
import { utilities } from '../dev/utilities'
import { Header } from './components'
import { CategoriesPage } from './pages/categories'
import { OverviewPage } from './pages/overview'
import { UtilitiesPage } from './pages/utilities'
import { RoleContext } from './role'

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-11-22T07:04:30Z') }) })
afterEach(() => { vi.useRealTimers() })

function render(role: Role, page = <UtilitiesPage />, data = utilities) {
  const client = new QueryClient()
  client.setQueryData(['utilities'], data)
  client.setQueryData(['overview', 'month', '2026-11'], { ...overview, upcoming: [{ id: 'top_up:phone', date: '2026-11-30', title: '话费该充值了', detail: '推算余额大概在 2026-11-30 至 2026-12-08 用完。一般充 ¥100。', kind: 'expected', cnyCents: -10000, approximate: true, originalCurrency: null, originalCents: null }] })
  client.setQueryData(['category-summary', '2026-11', 'expense'], { ...categorySummary, categories: [{ ...categorySummary.categories[0]!, id: 'housing' }] })
  client.setQueryData(['category', 'housing', '2026-11'], { ...categoryDetail, id: 'housing' })
  return renderToStaticMarkup(<QueryClientProvider client={client}><RoleContext.Provider value={role}>{page}</RoleContext.Provider></QueryClientProvider>)
}
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

it('shows electricity and petrol first, with the tier and no forecast', () => {
  const html = render('owner')
  const page = text(html)
  expect([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(([, title]) => title)).toEqual(['电费', '加油费', '燃气费', '水费', '话费', '电费单价', '燃气费单价'])
  for (const part of ['推算不改变支出', '约 ¥210 / 月', '推算在 ¥170 至 ¥250 之间', '推算 · 大致', '2026 年第 2 档 今年已用约 3150 度 离第 3 档还有约 1650 度', '现在的价格 1月1日起回到第 1 档，约 ¥0.4 每度约 ¥0.45',
    '上次充值 2026-11-08', '电价可能变了', '谷电占 60%（由账单推出）', '没有找到可靠的官方单价']) expect(page).toContain(part)
  for (const part of ['以后三个月', '余额大概用到', '下次账单']) expect(page).not.toContain(part)
  const details = /<details[^>]*><summary>每月明细.*?<\/details>/.exec(html)![0]
  expect(html.replace(details, '')).not.toContain('校正')
  expect(text(details)).toMatch(/2026-10 268 度 账单 ¥120\.50.*2026-09 约 422 度 推算 约 ¥190.*已按 2026-10-31 的账单校正.*差 ¥20/)
  expect(html).not.toMatch(/<details[^>]* open/)
})

it('says at most one thing about how to read a card', () => {
  const [first, ...rest] = utilities.utilities
  const page = text(render('owner', undefined, { ...utilities, utilities: [{ ...first!, misfits: [], notes: ['第一条', '第二条'], note: '第一条' }, ...rest] }))
  expect(page).toContain('第一条')
  expect(page).not.toMatch(/第二条|请核对页面底部/)
})

it('keeps water and the phone to the month and the last payment', () => {
  const page = text(render('owner'))
  expect(page).toMatch(/水费 推算约 ¥35 \/ 月 上次缴费 2026-11-12 ¥37\.80 话费 流水里还没有找到这类缴费。 电费和燃气费的单价/)
  expect(page).not.toMatch(/水费单价|录入余额 /)
})

it('shows the petrol price with its date and source, says when it is old, and leaves it out without one', () => {
  expect(text(render('family'))).toContain('今日油价（浙江） 11月13日起 · 来源：东方财富 92 号 ¥8.34 比上次降 0.12 95 号 ¥8.87 比上次涨 0.05')
  const old = text(render('owner', undefined, { ...utilities, petrol: { ...utilities.petrol!, fetchedOn: '2026-11-18', stale: true } }))
  expect(old).toContain('11月18日查到的价格，之后没有更新')
  expect(old).not.toContain('今日油价')
  expect(text(render('owner', undefined, { ...utilities, petrol: null }))).not.toContain('油价')
})

it('shows petrol with few payments, and a sum only when every card has a figure', () => {
  const page = text(render('owner'))
  for (const part of ['加油费 推算 · 很粗略 约 ¥130 / 月', '每次加油算到下一次为止', '上次加油', '近 12 个月加油 2 次 每次一般 约 ¥310', '只找到 2 笔，可能不全。', '燃气费、话费还没有每月金额，所以没有合计。']) expect(page).toContain(part)
  expect(page).not.toContain('加油费单价')
  const whole = text(render('owner', undefined, { ...utilities, total: { cents: 54000, lowCents: 47000, highCents: 61000 }, missing: [] }))
  expect(whole).toMatch(/全部加起来每月 推算在 ¥470 至 ¥610 之间 推算 约 ¥540/)
})

it('has a tab that is active on the page, for the family too', () => {
  for (const role of ['owner', 'family'] as const) {
    const [nav] = /<nav.*<\/nav>/.exec(render(role, <Header path="/utilities" />))!
    expect([...nav.matchAll(/<a([^>]*)>([^<]*)</g)].filter(([, attributes]) => attributes!.includes('aria-current="page"')).map(([, , label]) => label)).toEqual(['生活缴费'])
    expect(text(nav)).toContain(role === 'owner' ? '投资 生活缴费 导入 设置' : '投资 生活缴费')
  }
})

it('lets the family look and only the owner enter figures', () => {
  const buttons = (role: Role) => [...render(role).matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, label]) => label)
  expect(buttons('owner')).toEqual(expect.arrayContaining(['录入账单', '录入余额或读数', '已录入', '新增单价', '编辑']))
  expect(buttons('family')).toEqual([])
  expect(text(render('family'))).not.toMatch(/录入|编辑|新增|删除|导入/)
  expect(text(render('family'))).toContain('约 ¥210 / 月')
})

it('is reached from the overview and from 居住缴费, and marks a likely top-up', () => {
  for (const role of ['owner', 'family'] as const) for (const page of [<OverviewPage />, <CategoriesPage />]) expect(render(role, page)).toContain('href="/utilities"')
  expect(text(render('owner', <OverviewPage />))).toMatch(/话费该充值了 推算余额大概在 2026-11-30 至 2026-12-08 用完。一般充 ¥100。 约 −?-?¥100/)
})

it('tells the owner of a new ledger what is missing for the prices', () => {
  const missing = { ...utilities, needsProvince: true, petrol: null, tariffs: [] }
  const page = text(render('owner', undefined, missing))
  for (const part of ['还没有选省份', '还没有电价，所以只推算金额', '每度多少元']) expect(page).toContain(part)
  expect(text(render('family', undefined, missing))).not.toMatch(/还没有选省份|还没有电价/)
  expect(text(render('owner'))).not.toMatch(/还没有选省份|还没有电价/)
})
