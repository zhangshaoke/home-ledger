import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ChatEvent, Settings } from '@ledger/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { settings } from '../dev/fixtures'
import { Answer } from './answer'
import { ask } from './api'
import { ChatPanel, TurnView } from './chat'
import { advance, outgoing, type Turn } from './conversation'

afterEach(() => { vi.unstubAllGlobals() })

const plain = (html: string) => html.replace(/<[^>]*>/g, '')
const answer = (text: string) => renderToStaticMarkup(<Answer text={text} />)
const turn: Turn = { question: '问题', answer: '回答', looked: [], unverified: [], cut: false, state: 'done' }
function panel(change: Partial<Settings>, turns: Turn[] = []) {
  vi.stubGlobal('sessionStorage', { getItem: () => JSON.stringify(turns), setItem: () => {} })
  const client = new QueryClient()
  client.setQueryData(['settings'], { ...settings, ...change })
  return renderToStaticMarkup(<QueryClientProvider client={client}><ChatPanel close={() => {}} /></QueryClientProvider>)
}

it('renders bold, lists and tables', () => {
  expect(answer('共 **¥1,234.56**。')).toContain('共 <strong>¥1,234.56</strong>。')
  const list = answer('## 分布\n- 活钱\n  - 银行\n1. 基金')
  expect(list).toContain('<strong>分布</strong>')
  expect(list.match(/<li/g)).toHaveLength(3)
  expect(plain(list)).toBe('分布·活钱·银行1.基金')
  for (const text of ['# 结果', '###结果', '  ## 结果 ##', '**### 结果**', '### **结果**']) expect(answer(text)).toContain('<p><strong>结果</strong></p>')
  expect(plain(answer('- ### 结果\n- #1 名'))).toBe('·结果·#1 名')
  const table = answer('| 项目 | 金额 |\n|:--|--:|\n| **餐饮** | ¥410.00 |\n\n完')
  expect(table.match(/<th /g)).toHaveLength(2)
  expect(table).toContain('<td><strong>餐饮</strong></td><td>¥410.00</td>')
  expect(plain(answer('付给欧** 500 元和李** 35 元'))).toBe('付给欧** 500 元和李** 35 元')
})

it('never renders HTML, images or links from an answer', () => {
  const html = answer('<img src=x onerror=alert(1)> ![图](https://evil.example/?a=1) [点我](https://evil.example/b) ![x][y] **[粗](javascript:alert(1))**\n\n| ![a](https://evil.example) | b |\n|---|---|\n| [c](https://evil.example) | <a href="https://evil.example">d</a> |')
  expect(html).not.toMatch(/<(?:img|a|script)\b/)
  expect(html).not.toMatch(/\s(?:href|src)="/)
  expect(html).toContain('&lt;img src=x')
  expect(plain(html)).toContain('点我')
  expect(plain(html)).not.toContain('evil.example/')
})

it('asks for consent first and says when the key is missing', () => {
  const consent = plain(panel({ chatEnabled: false }))
  expect(consent).toContain('提问时，会把问题和查到的金额、商户、账户名发给 DeepSeek')
  expect(consent).toContain('知道了，开始')
  expect(consent).not.toContain('发送')
  expect(panel({ aiConfigured: false })).toContain('href="/settings/ai"')
  const ready = plain(panel({ chatEnabled: true }))
  for (const text of ['我的钱现在都放在哪', '证券亏了多少', '发送', '仅供参考，不构成投资建议']) expect(ready).toContain(text)
  const resumed = plain(panel({ chatEnabled: true }, [{ ...turn, answer: '前半句', state: 'running' }]))
  for (const text of ['前半句', '已停止', '重试', '新对话']) expect(resumed).toContain(text)
})

it('shows what was looked up, doubtful amounts and errors in plain words', () => {
  const view = (change: Partial<Turn>) => renderToStaticMarkup(<TurnView turn={{ ...turn, ...change }} retry={() => {}} />)
  const done = view({ looked: [{ label: '11 月支出', href: '/transactions/categories?month=2026-11&kind=expense' }, { label: '账户余额', href: '/accounts' }], unverified: ['¥5.00'] })
  expect(plain(done)).toContain('查了：11 月支出、账户余额')
  expect(done).toContain('href="/accounts"')
  expect(plain(done)).toContain('这些数字不是从账本查到的，请自己核对：¥5.00')
  expect(done).not.toContain('重试')
  for (const [state, text] of [['wrong_key', '更换 key'], ['no_balance', '余额不足'], ['too_many_requests', '请求太多'], ['timeout', '等了太久'], ['down', '连不上 DeepSeek'], ['broken', '回答中断了']]) {
    expect(plain(view({ state: state! }))).toContain(text)
    expect(plain(view({ state: state! }))).toContain('回答')
    expect(view({ state: state! })).toContain('重试')
  }
})

it('follows the events of an answer', async () => {
  const events: ChatEvent[] = [{ type: 'text', text: '先看' }, { type: 'restart' }, { type: 'call', name: 'list_accounts', label: '账户余额', href: '/accounts' }, { type: 'call', name: 'list_accounts', label: '账户余额', href: '/accounts' },
    { type: 'call', name: 'calculate', label: '计算', href: null }, { type: 'text', text: '净资' }, { type: 'text', text: '产' }, { type: 'done', unverified: [], cut: false }]
  const bytes = new TextEncoder().encode(events.map(event => JSON.stringify(event) + '\n').join(''))
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ start(stream) {
    for (let i = 0; i < bytes.length; i += 11) stream.enqueue(bytes.slice(i, i + 11))
    stream.close()
  } })))
  let current: Turn = { ...turn, answer: '', state: 'running' }
  await ask([], new AbortController().signal, event => { current = advance(current, event) })
  expect(current).toEqual({ ...turn, answer: '净资产', looked: [{ label: '账户余额', href: '/accounts' }] })
})

it('sends the newest answered turns that fit', () => {
  expect(outgoing([{ ...turn, answer: '' }, turn], '新')).toEqual([{ role: 'user', content: '问题' }, { role: 'assistant', content: '回答' }, { role: 'user', content: '新' }])
  const many = outgoing(Array.from({ length: 30 }, (_, i) => ({ ...turn, question: 'q' + i })), '新')
  expect(many).toHaveLength(19)
  expect(many[0]).toEqual({ role: 'user', content: 'q21' })
  expect(outgoing([turn, { ...turn, answer: '长'.repeat(24_000) }], '新')).toHaveLength(1)
})
