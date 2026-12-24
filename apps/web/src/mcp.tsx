import { useRef, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AiChange } from '@ledger/shared'
import { api, message } from './api'
import { Button, formatDate, Pill } from './components'
import { ReadState } from './display'
import { useRefresh } from './hooks'
import { Link } from './router'
import styles from './styles/ui.module.css'

export const mcpCommands = (origin: string, token: string) => ({
  claude: `claude mcp add --scope user --transport http ledger ${origin}/mcp --header "Authorization: Bearer ${token}"`,
  codex: `echo 'export LEDGER_MCP_TOKEN=${token}' >> ~/.zshrc && source ~/.zshrc\ncodex mcp add ledger --url ${origin}/mcp --bearer-token-env-var LEDGER_MCP_TOKEN`,
})

export const skillSentence = (origin: string) => `读一下 ${origin}/skill.md，按里面的说明装好账本技能。`

function CopyText({ label, text, rows }: { label: string; text: string; rows: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    ref.current!.select()
    // Browsers offer the clipboard only over HTTPS and on localhost. The older command also works on a NAS over HTTP.
    setCopied(await navigator.clipboard?.writeText(text).then(() => true, () => false) || document.execCommand('copy'))
  }
  return <div className={styles.copyText}>
    <label>{label}<textarea ref={ref} className={styles.input} readOnly rows={rows} value={text} spellCheck={false} /></label>
    <Button type="button" secondary onClick={() => void copy()} aria-label={`复制${label}`}>{copied ? '已复制' : '复制'}</Button>
  </div>
}

export function McpSettings() {
  const access = useQuery({ queryKey: ['mcp-access'], queryFn: api.mcpAccess })
  const cache = useQueryClient()
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'read' | 'write'>('read')
  const [created, setCreated] = useState({ name: '', token: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (error) {
      setError(message(error))
    } finally {
      await cache.invalidateQueries({ queryKey: ['mcp-access'] })
      setBusy(false)
    }
  }
  const create = () => run(async () => {
    const { token } = await api.createMcpToken(name, scope)
    setCreated({ name: name.trim(), token })
    setName('')
    setScope('read')
  })
  const { origin } = window.location
  const { tokens = [], maxTokens = 0 } = access.data ?? {}
  // A token that was revoked meanwhile is not worth copying.
  const token = tokens.some(item => item.name === created.name) ? created.token : ''
  const commands = mcpCommands(origin, token || '你的令牌')
  return <>
    <CopyText label="把这句话发给 AI 工具" text={skillSentence(origin)} rows={2} />
    <p className={styles.note}>拿到令牌的人可以读取账本里的全部内容。「可以修改」的令牌还能补记和更正流水、账户、持仓，每条修改都记在下面，随时可以收回。权限创建后不能更改。连接后，金额和商户会发给你所用的模型。</p>
    <ReadState query={access}>
      {tokens.length > 0 && <div role="list" aria-label="访问令牌">{tokens.map(({ id, name, createdAt, lastUsedAt, scope }) => <div key={id} role="listitem" className={styles.tokenRow}>
        <div><span className={styles.tags}><Pill tone={scope ? 'orange' : 'neutral'}>{scope ? '可以修改' : '只看'}</Pill>{name}</span><small className={styles.muted}>{formatDate(createdAt)}创建 · {lastUsedAt ? `最近使用 ${formatDate(lastUsedAt)}` : '还没用过'}</small></div>
        <Button type="button" secondary disabled={busy} aria-label={`撤销${name}`} onClick={() => void run(() => api.revokeMcpToken(id))}>撤销</Button>
      </div>)}</div>}
      {token && <>
        <p role="status">「{created.name}」的令牌只显示这一次。不要发到对话里，按 AI 工具给出的命令粘贴到终端。</p>
        <CopyText key={token} label="访问令牌" text={token} rows={2} />
      </>}
      {tokens.length < maxTokens ? <form className={styles.actions} onSubmit={event => { event.preventDefault(); void create() }}>
        <label>令牌名称<input className={styles.input} value={name} onChange={event => setName(event.target.value)} placeholder="例如 我的 Claude" maxLength={30} required autoComplete="off" /></label>
        <label>权限<select className={styles.input} value={scope} onChange={event => setScope(event.target.value as typeof scope)}><option value="read">只看</option><option value="write">可以修改</option></select></label>
        <Button secondary disabled={busy || !name.trim()}>创建令牌</Button>
      </form> : <p className={styles.muted}>最多 {maxTokens} 个令牌，撤销一个后可以再创建。</p>}
    </ReadState>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <details><summary>不用技能，直接用命令连接</summary><div className={styles.mcpCommands}>
      <CopyText label="Claude Code 命令" text={commands.claude} rows={4} />
      <CopyText label="Codex 命令" text={commands.codex} rows={5} />
    </div></details>
    <ChangeLog />
  </>
}

function ChangeLog() {
  const [page, setPage] = useState(1)
  const log = useQuery({ queryKey: ['ai-changes', page], queryFn: () => api.aiChanges(page), placeholderData: keepPreviousData })
  const refresh = useRefresh()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [left, setLeft] = useState<{ id: string; title: string; reason: string }[]>()
  const undo = async (id: string, run: boolean) => {
    setBusy(true)
    setError('')
    setLeft(undefined)
    try {
      setLeft((await api.undoAiChange(id, run)).left)
    } catch (error) {
      setError(message(error))
    } finally {
      await refresh()
      setBusy(false)
    }
  }
  const { total = 0, pageSize = 1, changes = [] } = log.data ?? {}
  return <section aria-labelledby="ai-changes">
    <h3 id="ai-changes">AI 改过的内容</h3>
    {left && <div role="status">{left.length ? left.map(item => <p key={item.id} className={styles.note}>「{item.title}」没有撤销：{item.reason}。</p>) : <p className={styles.muted}>已撤销。</p>}</div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <ReadState query={log} empty={total === 0 ? 'AI 还没有改过账本。' : undefined}>
      <div role="list" aria-labelledby="ai-changes">{changes.map(change => <Change key={change.id} change={change} busy={busy} undo={run => void undo(change.id, run)} />)}</div>
      {total > pageSize && <div className={styles.pager}>
        <Button type="button" secondary disabled={page <= 1 || log.isPlaceholderData} onClick={() => setPage(page - 1)}>上一页</Button>
        <span>第 {page} 页</span>
        <Button type="button" secondary disabled={page * pageSize >= total || log.isPlaceholderData} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </ReadState>
  </section>
}

function Change({ change, busy, undo }: { change: AiChange; busy: boolean; undo: (run: boolean) => void }) {
  const { title, reason, fields, createdAt, tokenName, transactionId, accountId, undoneAt, undoneBy, openInRun, past } = change
  return <div role="listitem" className={styles.batch}>
    <strong>{title}</strong>
    <small className={`${styles.detail} ${styles.muted}`}>{formatDate(createdAt)} · {tokenName}</small>
    {reason && <p>理由：{reason}</p>}
    {fields.map(({ name, before, after }) => <small key={name} className={styles.detail}>{name}：{before === null ? after : `${before} → ${after ?? '无'}`}</small>)}
    {past && <p>{past}</p>}
    <div className={styles.actions}>
      {transactionId && <Link href={`/transactions?id=${encodeURIComponent(transactionId)}`}>查看流水</Link>}
      {accountId && <Link href={`/accounts/${encodeURIComponent(accountId)}`}>查看账户</Link>}
      {undoneAt ? <small className={styles.muted}>{formatDate(undoneAt)}已撤销{undoneBy && undoneBy !== '本人' && `（${undoneBy}）`}</small> : <>
        <Button type="button" secondary disabled={busy} aria-label={`撤销：${title}`} onClick={() => undo(false)}>撤销</Button>
        {openInRun > 1 && <Button type="button" secondary disabled={busy} onClick={() => undo(true)}>撤销同一轮的 {openInRun} 条</Button>}
      </>}
    </div>
  </div>
}
