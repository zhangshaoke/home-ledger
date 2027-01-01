import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { BooksCheck, MailboxSettings } from '@ledger/shared'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { booksCheck, mailbox, settings } from '../dev/fixtures'
import { Header } from './components'
import { MailboxLine } from './mailbox'
import { SettingsPage } from './pages/settings'

beforeEach(() => { vi.stubGlobal('window', { location: { origin: 'https://nas.example' } }) })
afterEach(() => { vi.unstubAllGlobals() })

const render = (content: ReactNode, box: MailboxSettings = mailbox, changeable = true, books: BooksCheck = booksCheck) => {
  const client = new QueryClient()
  client.setQueryData(['settings'], settings)
  client.setQueryData(['mailbox'], box)
  client.setQueryData(['books-check'], books)
  client.setQueryData(['owner-login'], { changeable })
  return renderToStaticMarkup(<QueryClientProvider client={client}>{content}</QueryClientProvider>)
}

it('leads to every section, the mailbox first', () => {
  const html = render(<SettingsPage />)
  const ids = [...html.matchAll(/<section [^>]*id="(\w+)"/g)].map(match => match[1])
  expect(ids).toEqual(['mailbox', 'ai', 'goal', 'people', 'province', 'password', 'family', 'mcp', 'books', 'export'])
  expect([...html.matchAll(/href="\/settings\/(\w+)"/g)].map(match => match[1])).toEqual(ids)
})

it('says whether the journal agrees with the page', () => {
  const text = (last: Partial<NonNullable<BooksCheck['last']>> | null, source: BooksCheck['source'] = 'journal') => render(<SettingsPage />, mailbox, true, { source, last: last && { ...booksCheck.last!, ...last } }).replace(/<[^>]*>/g, '')
  expect(text({})).toContain('11月24日 03:30 核对了 4210 个数字，全部一致。')
  const different = text({ differences: [{ name: '账户余额', count: 3 }, { name: '净资产', count: 2 }] })
  expect(different).toContain('核对了 4210 个数字，5 个不一致：账户余额 3、净资产 2。')
  expect(different).not.toContain('全部一致')
  expect(text({ failed: true, figures: 0 })).toContain('没有核对成功')
  expect(text({ failed: true, figures: 0 })).not.toContain('全部一致')
  expect(text(null)).toContain('还没有核对过。')
  // Both positions say where the figures come from, offer the other one, and go on comparing.
  for (const [source, now, other, not] of [['journal', '页面上的数字来自复式记账', '改回以前的算法', '改用复式记账'], ['sums', '页面上的数字现在按以前的算法计算', '改用复式记账', '改回以前的算法']] as const) {
    const shown = text({}, source)
    for (const part of [now, other, '用两种算法各算一遍', '全部一致']) expect(shown).toContain(part)
    expect(shown).not.toContain(not)
  }
})

it('offers no change of a password that the environment sets', () => {
  expect(render(<SettingsPage />, mailbox, false)).not.toContain('修改登录密码')
})

it('has the settings in the header and in the menu of the phone', () => {
  const html = render(<Header path="/settings/ai" logout={() => {}} />)
  expect(html.match(/<a (?=[^>]*href="\/settings")(?=[^>]*aria-current="page")[^>]*>设置<\/a>/g)).toHaveLength(2)
})

it('says on the import page whether statements are collected', () => {
  const line = (change: Partial<MailboxSettings>) => render(<MailboxLine />, { ...mailbox, ...change }).replace(/<[^>]*>/g, '')
  const last = { checkedAt: '2026-12-23T04:05:00Z', error: null, bills: 0, waiting: 0, failed: 0, lastBillAt: null }
  expect(render(<MailboxLine />)).toContain('href="/settings/mailbox"')
  expect(line({})).toBe('自动收账单 · 未设置 · 去设置')
  expect(line({ source: 'saved', last })).toBe('自动收账单 · 12月23日 12:05 看过，工作正常 · 查看设置')
  expect(line({ source: 'saved', last: { ...last, error: '连不上' } })).toContain('12:05 收取失败')
  expect(line({ source: 'saved', collecting: 'yes' })).toContain('正在收取…')
  expect(line({ source: 'saved', collecting: 'late', last })).toContain('没有响应')
})
