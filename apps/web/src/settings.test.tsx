import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { MailboxSettings } from '@ledger/shared'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mailbox, settings } from '../dev/fixtures'
import { Header } from './components'
import { MailboxLine } from './mailbox'
import { SettingsPage } from './pages/settings'

beforeEach(() => { vi.stubGlobal('window', { location: { origin: 'https://nas.example' } }) })
afterEach(() => { vi.unstubAllGlobals() })

const render = (content: ReactNode, box: MailboxSettings = mailbox, changeable = true) => {
  const client = new QueryClient()
  client.setQueryData(['settings'], settings)
  client.setQueryData(['mailbox'], box)
  client.setQueryData(['owner-login'], { changeable })
  return renderToStaticMarkup(<QueryClientProvider client={client}>{content}</QueryClientProvider>)
}

it('leads to every section, the mailbox first', () => {
  const html = render(<SettingsPage />)
  const ids = [...html.matchAll(/<section [^>]*id="(\w+)"/g)].map(match => match[1])
  expect(ids).toEqual(['mailbox', 'ai', 'goal', 'people', 'province', 'password', 'family', 'mcp'])
  expect([...html.matchAll(/href="\/settings\/(\w+)"/g)].map(match => match[1])).toEqual(ids)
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
