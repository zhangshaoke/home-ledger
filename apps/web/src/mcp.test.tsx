import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AiChanges, McpAccess } from '@ledger/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mcpCommands, McpSettings } from './mcp'

beforeEach(() => { vi.stubGlobal('window', { location: { origin: 'https://nas.example' } }) })
afterEach(() => { vi.unstubAllGlobals() })

const render = (access: McpAccess, changes: AiChanges['changes'] = []) => {
  const client = new QueryClient()
  client.setQueryData(['mcp-access'], access)
  client.setQueryData(['ai-changes', 1], { total: changes.length, page: 1, pageSize: 20, changes })
  return renderToStaticMarkup(<QueryClientProvider client={client}><McpSettings /></QueryClientProvider>).replace(/<[^>]*>/g, '')
}

it('shows the sentence for the tool, every token and who can read what', () => {
  const none = render({ tokens: [], maxTokens: 10 })
  expect(none).toContain('读一下 https://nas.example/skill.md，按里面的说明装好账本技能。')
  expect(none).toContain('拿到令牌的人可以读取账本里的全部内容')
  expect(none).toContain('连接后，金额和商户会发给你所用的模型。')
  expect(none).toContain('创建令牌')
  expect(none).not.toContain('撤销')
  const token = (name: string, lastUsedAt: string | null) => ({ id: name, name, createdAt: '2026-12-20T02:00:00Z', lastUsedAt })
  const some = render({ tokens: [token('我的 Claude', '2026-12-22T07:04:00Z'), token('Codex', null)], maxTokens: 10 })
  expect(some).toContain('我的 Claude12月20日 10:00创建 · 最近使用 12月22日 15:04撤销')
  expect(some).toContain('Codex12月20日 10:00创建 · 还没用过撤销')
  const full = render({ tokens: [token('Codex', null)], maxTokens: 1 })
  expect(full).toContain('最多 1 个令牌')
  expect(full).not.toContain('创建令牌')
})

it('puts the address and the token into the commands', () => {
  const { claude, codex } = mcpCommands('https://nas.example', 'ledger_ab')
  expect(claude).toBe('claude mcp add --scope user --transport http ledger https://nas.example/mcp --header "Authorization: Bearer ledger_ab"')
  expect(codex).toContain('codex mcp add ledger --url https://nas.example/mcp --bearer-token-env-var LEDGER_MCP_TOKEN')
})

it('shows what a token may do and lets the owner choose it', () => {
  const token = { createdAt: '2026-12-20T02:00:00Z', lastUsedAt: null }
  const text = render({ tokens: [{ id: '1', name: '甲工具', ...token }, { id: '2', name: '乙工具', scope: 'write', ...token }], maxTokens: 10 })
  expect(text).toContain('只看甲工具')
  expect(text).toContain('可以修改乙工具')
  expect(text).toContain('权限只看可以修改创建令牌')
  expect(text).toContain('AI 还没有改过账本。')
})

it('lists what a tool changed, why, and offers to undo one change or the whole round', () => {
  const change = { id: '1', createdAt: '2026-12-22T07:04:00Z', tokenName: '甲工具', run: 'check', title: '修改 合成咖啡 的分类', reason: '这是合成咖啡店', fields: [{ name: '分类', before: '待分类', after: '咖啡' }, { name: '备注', before: '旧', after: null }],
    transactionId: 'row', accountId: null, undoneAt: null, undoneBy: null, openInRun: 2, past: null }
  const text = render({ tokens: [], maxTokens: 10 }, [{ ...change, past: '影响：2025年12月至2026年11月的月末净资产各少 ¥1,288.00' }, { ...change, id: '2', undoneAt: '2026-12-22T08:00:00Z', undoneBy: '甲工具：改错了', openInRun: 0 }])
  expect(text).toContain('修改 合成咖啡 的分类12月22日 15:04 · 甲工具理由：这是合成咖啡店分类：待分类 → 咖啡备注：旧 → 无影响：2025年12月至2026年11月的月末净资产各少 ¥1,288.00查看流水撤销撤销同一轮的 2 条')
  expect(text).toContain('12月22日 16:00已撤销（甲工具：改错了）')
  expect(text.match(/撤销同一轮/g)).toHaveLength(1)
})
