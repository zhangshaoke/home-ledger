import { useEffect, useState } from 'react'
import { useIsFetching, useQuery } from '@tanstack/react-query'
import type { Settings } from '@ledger/shared'
import { api, message } from '../api'
import { chatNotice } from '../chat'
import { Button, Card, Input, PageHeader } from '../components'
import { ReadState } from '../display'
import { ExportSettings } from '../export'
import { FamilySettings } from '../family'
import { field, SaveForm, Select } from '../forms'
import { useRefresh } from '../hooks'
import { MailboxSettings, when } from '../mailbox'
import { McpSettings } from '../mcp'
import { Link } from '../router'
import { newPassword, provinceOptions } from './login'
import styles from '../styles/ui.module.css'

/** Each one has its own address, /settings/<id>. */
const allSections = [
  { id: 'mailbox', title: '自动收账单', about: '从邮箱自动导入账单', Content: MailboxSettings },
  { id: 'ai', title: 'DeepSeek AI', about: 'API key、自动分类和问账本', Content: AiSettings },
  { id: 'goal', title: '储蓄率目标', about: '总览里比较用的目标', Content: GoalSettings },
  { id: 'people', title: '两个人的名字', about: '账户属于谁', Content: PeopleSettings },
  { id: 'province', title: '所在省份', about: '当地油价和电价', Content: ProvinceSettings },
  { id: 'password', title: '修改登录密码', about: '换成新的密码', Content: PasswordSettings },
  { id: 'family', title: '家人登录', about: '给家人一个只能查看的密码', Content: FamilySettings },
  { id: 'mcp', title: '连接 AI 工具（MCP）', about: '让 Claude、Codex 查账和改账', Content: McpSettings },
  { id: 'books', title: '记账核对', about: '用复式记账再算一遍', Content: BooksSettings },
  { id: 'export', title: '导出账本', about: '存成别的记账软件能打开的文件', Content: ExportSettings },
]

function show(id?: string) {
  const section = id && document.getElementById(id)
  if (!section) return
  section.scrollIntoView()
  section.focus({ preventScroll: true })
}

export function SettingsPage({ section }: { section?: string }) {
  const login = useQuery({ queryKey: ['owner-login'], queryFn: api.ownerLogin })
  // A password from the environment is changed there.
  const sections = allSections.filter(item => item.id !== 'password' || login.data?.changeable)
  // Sections above the wanted one grow when their content arrives.
  const loading = useIsFetching({ predicate: query => query.state.status === 'pending' }) > 0
  useEffect(() => show(section), [section, loading])
  return <main className={styles.page}>
    <PageHeader title="设置" description="自动收账单、AI、目标和登录。" />
    <div className={styles.settings}>
      <nav aria-label="设置内容" className={styles.settingsNav}>{sections.map(({ id, title, about }) =>
        <Link key={id} href={`/settings/${id}`} aria-current={id === section ? 'true' : undefined} className={styles.itemLink} onClick={() => show(id)}><div><strong>{title}</strong><small className={styles.detail}>{about}</small></div></Link>)}</nav>
      <div className={styles.stack}>{sections.map(({ id, title, Content }) =>
        <Card key={id} id={id} title={title} chosen={id === section}><div className={styles.settingsSection}><Content /></div></Card>)}</div>
    </div>
  </main>
}

function BooksSettings() {
  const check = useQuery({ queryKey: ['books-check'], queryFn: api.booksCheck })
  const last = check.data?.last
  const count = last?.differences.reduce((sum, { count }) => sum + count, 0)
  const journal = check.data?.source === 'journal'
  return <ReadState query={check}>{check.data && <>
    <p className={styles.note}>{journal ? '页面上的数字来自复式记账：每笔钱都记下从哪里到哪里。' : '页面上的数字现在按以前的算法计算。'}启动时、每次导入后和每天夜里，账本会用两种算法各算一遍，再比较所有数字。</p>
    <p>{!last ? '还没有核对过。' : last.failed ? `${when(last.checkedAt)} 没有核对成功，下次会再试。`
      : count ? `${when(last.checkedAt)} 核对了 ${last.figures} 个数字，${count} 个不一致：${last.differences.map(({ name, count }) => `${name} ${count}`).join('、')}。`
        : `${when(last.checkedAt)} 核对了 ${last.figures} 个数字，全部一致。`}</p>
    {last && <p className={styles.muted}>版本 {last.version}</p>}
    <SaveForm secondary label={journal ? '改回以前的算法' : '改用复式记账'} save={() => api.chooseFigures(journal ? 'sums' : 'journal')} />
  </>}</ReadState>
}

function GoalSettings() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const [saved, setSaved] = useState(false)
  return <ReadState query={settings}>{settings.data && <div onChange={() => setSaved(false)}>
    <SaveForm done={() => setSaved(true)} save={form => api.saveSettings({ savingsTarget: Number(field(form, 'target')) / 100 })}>
      <label>储蓄率目标（%）<Input name="target" type="number" required min="0" max="100" step="0.1" defaultValue={Number((settings.data.savingsTarget * 100).toFixed(1))} /></label>
    </SaveForm>
    {saved && <p role="status" className={styles.muted}>已保存。</p>}
  </div>}</ReadState>
}

function PeopleSettings() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const [saved, setSaved] = useState(false)
  return <ReadState query={settings}>{settings.data && <div onChange={() => setSaved(false)}>
    <SaveForm done={() => setSaved(true)} save={form => api.saveSettings({ people: [field(form, 'first'), field(form, 'second')] })}>
      <p className={styles.note}>每个账户属于其中一个人，可以在「账户」里编辑。第二个人有账户后，名字会显示在账户旁边。和「家人登录」无关，也不会发给 DeepSeek。</p>
      {settings.data.people.map(({ id, name }) => <label key={id}>{id === 1 ? '第一个人' : '第二个人'}<Input name={id === 1 ? 'first' : 'second'} required maxLength={20} defaultValue={name} /></label>)}
    </SaveForm>
    {saved && <p role="status" className={styles.muted}>已保存。</p>}
  </div>}</ReadState>
}

function ProvinceSettings() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const [saved, setSaved] = useState(false)
  const fixed = settings.data?.petrolProvince
  return <ReadState query={settings}>{settings.data && <div onChange={() => setSaved(false)}>
    <SaveForm done={() => setSaved(true)} save={form => api.saveSettings({ province: field(form, 'province') || null })}>
      <p className={styles.note}>「生活缴费」按省份显示油价。选浙江时还会填好官方电价，其他省份的电价请在「生活缴费」里自己填。</p>
      {fixed && <p className={styles.note}>{fixed === 'none' ? 'LEDGER_PETROL_PROVINCE 关闭了油价。' : `油价按 LEDGER_PETROL_PROVINCE 设定的「${fixed}」显示。`}</p>}
      <Select key={settings.data.province} label="省份" name="province" options={provinceOptions} value={settings.data.province ?? ''} empty="不选" />
    </SaveForm>
    {saved && <p role="status" className={styles.muted}>已保存。</p>}
  </div>}</ReadState>
}

function PasswordSettings() {
  const [saved, setSaved] = useState(false)
  return <div onChange={() => setSaved(false)}>
    <SaveForm label="修改密码" done={() => setSaved(true)} save={async form => api.changePassword(String(form.get('old') ?? ''), newPassword(form))}>
      <p className={styles.note}>修改后，你在其他设备上需要用新密码重新登录。家人的密码不变。</p>
      <label>旧密码<Input name="old" type="password" autoComplete="current-password" required maxLength={1024} /></label>
      <label>新密码<Input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={1024} placeholder="至少 8 个字符" /></label>
      <label>再输入一次<Input name="repeated" type="password" autoComplete="new-password" required maxLength={1024} /></label>
    </SaveForm>
    {saved && <p role="status" className={styles.muted}>已修改。</p>}
  </div>
}

function AiSettings() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  return <ReadState query={settings}>{settings.data && <AiForm data={settings.data} />}</ReadState>
}

function AiForm({ data }: { data: Settings }) {
  const refresh = useRefresh()
  const [replacing, setReplacing] = useState(false)
  const [typed, setTyped] = useState(false)
  const [enabled, setEnabled] = useState<boolean>()
  const [chat, setChat] = useState<boolean>()
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [saved, setSaved] = useState(false)
  const usable = data.aiConfigured || typed
  const reset = () => {
    setEnabled(undefined)
    setChat(undefined)
    setReplacing(false)
    setTyped(false)
  }
  const deleteKey = async () => {
    setDeleting(true)
    setDeleteError('')
    setSaved(false)
    try {
      await api.deleteDeepSeekKey()
      await refresh()
      reset()
    } catch (error) {
      setDeleteError(message(error))
    } finally {
      setDeleting(false)
    }
  }
  return <div onChange={() => setSaved(false)}>
    <SaveForm done={() => { reset(); setSaved(true) }} save={async form => {
      const key = field(form, 'apiKey')
      try {
        if (key) await api.setDeepSeekKey(key)
        else if (replacing) throw new Error('请输入新的 DeepSeek API key')
        return await api.saveSettings({ aiEnabled: form.has('ai'), chatEnabled: form.has('chat') })
      } finally {
        setTyped(false)
      }
    }}>
      <div>
        <p className={styles.note}>DeepSeek API key · {data.aiKeySource === 'saved' ? '已保存' : data.aiKeySource === 'env' ? '已在启动设置里填写' : '未设置'} · <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">获取 key</a></p>
        {(!data.aiConfigured || replacing) && <Input aria-label="DeepSeek API key" name="apiKey" type="password"
          autoComplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore="true" spellCheck={false} maxLength={256}
          onChange={event => setTyped(Boolean(event.target.value.trim()))} />}
        {data.aiConfigured && <div className={styles.actions}>
          <Button type="button" secondary disabled={deleting} onClick={() => { setReplacing(!replacing); setTyped(false) }}>{replacing ? '取消更换' : '更换'}</Button>
          {data.aiKeySource === 'saved' && <Button type="button" secondary disabled={deleting} onClick={() => void deleteKey()}>删除</Button>}
        </div>}
        {deleteError && <p role="alert" className={styles.error}>{deleteError}</p>}
      </div>
      <label className={styles.check}><input name="ai" type="checkbox" checked={usable && (enabled ?? data.aiEnabled)}
        onChange={event => setEnabled(event.target.checked)} disabled={!usable || deleting} />启用 DeepSeek 分类</label>
      {!usable && <p className={styles.muted}>请先输入 DeepSeek API key。</p>}
      <p className={styles.note}>开启后，待分类流水的商户名会自动发给 DeepSeek。金额、时间、备注、卡号、个人转账和红包不会发送。</p>
      <label className={styles.check}><input name="chat" type="checkbox" checked={usable && (chat ?? data.chatEnabled)}
        onChange={event => setChat(event.target.checked)} disabled={!usable || deleting} />启用「问账本」</label>
      <p className={styles.note}>{chatNotice}。个人姓名会遮住，卡号最多四位。</p>
    </SaveForm>
    {saved && <p role="status" className={styles.muted}>已保存。</p>}
  </div>
}
