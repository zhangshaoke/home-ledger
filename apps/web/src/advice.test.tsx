import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Advice } from '@ledger/shared'
import { expect, it } from 'vitest'
import { advice } from '../dev/fixtures'
import { AdviceCard, AdvicePage } from './pages/advice'

function render(data: Partial<Advice>, card = false) {
  const client = new QueryClient()
  client.setQueryData(['advice'], { ...advice, ...data })
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>{card ? <AdviceCard /> : <AdvicePage />}</QueryClientProvider>)
  return { html, text: html.replace(/<[^>]*>/g, '') }
}
const [point] = advice.points
const many = [1, 2, 3, 4].map(i => ({ ...point!, ids: ['p' + i], title: '合成要点' + i }))
const on = { ...advice.ai, state: 'on' as const, analyzedAt: '2026-12-22T02:00:00Z' }

it('shows at most three points on the overview and all of them on the page', () => {
  const card = render({ points: many }, true)
  expect(card.text).toContain('合成要点3')
  expect(card.text).not.toContain('合成要点4')
  expect(card.text).toContain('全部 4 条')
  expect(render({ points: many }).text).toContain('合成要点4')
})

it('puts the figures, the links and the fixed line beside the text', () => {
  for (const { html, text } of [render({}), render({}, true)]) {
    expect(text).toContain('仅供参考，不构成投资建议')
    expect(text).toContain('¥819,120')
    expect(html).toContain('href="/accounts/cmb"')
    expect(text).toContain('不适合我')
  }
})

it('shows the words of a figure in place of its number', () => {
  const { text } = render({ points: [{ ...point!, figures: [{ label: '够用', value: 421.7, unit: 'months', text: '两年以上' }] }] })
  expect(text).toContain('够用 两年以上')
  expect(text).not.toContain('421.7')
})

it('says in one line that nothing is worth saying, or that data is missing', () => {
  expect(render({ points: [] }, true).text).toContain('目前没有需要特别调整的地方。')
  expect(render({ points: [], months: [], skipped: [{ title: '活钱够用多久', reason: '合成' }] }).text).toContain('数据还不够')
})

it('tells the state of the AI', () => {
  expect(render({}).text).toContain('没有发送任何内容')
  expect(render({}).text).not.toContain('重新分析')
  expect(render({ ai: { ...advice.ai, state: 'no_key' } }).html).toContain('href="/settings/ai"')
  expect(render({ ai: on }).text).toMatch(/重新分析.*12月22日 10:00 分析/)
  expect(render({ ai: { ...on, failed: true } }).text).toContain('先显示 12月22日 10:00 的建议')
  expect(render({ ai: { ...on, failed: true, analyzedAt: null } }).text).toContain('先显示账本自己算出的结果')
})
