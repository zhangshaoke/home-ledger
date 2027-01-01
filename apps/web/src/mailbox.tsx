import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { MailboxInput, MailboxProvider, MailboxSettings as Mailbox } from '@ledger/shared'
import { api, message } from './api'
import { Button, Input } from './components'
import { ReadState } from './display'
import { field } from './forms'
import { Link } from './router'
import styles from './styles/ui.module.css'

const netease = [
  '登录网页版 email.163.com，打开「设置」里的「POP3/SMTP/IMAP」，开启 IMAP/SMTP 服务，按提示用手机验证后得到 16 位授权码。它只显示一次，以后用「新增授权密码」再建一个。',
  '在同一页的「IMAP/SMTP服务」里选「收取全部邮件」，否则账本只看得到最近 30 天。',
]
export const mailboxProviders: Record<MailboxProvider, { name: string; code: string; hint: string[] }> = {
  163: { name: '163 邮箱', code: '授权码', hint: netease },
  126: { name: '126 邮箱', code: '授权码', hint: netease },
  qq: { name: 'QQ 邮箱', code: '授权码', hint: [
    '登录网页版 mail.qq.com，在「设置」的账号页面找到 POP3/IMAP/SMTP 服务，开启后生成授权码。修改 QQ 密码后需要重新生成。',
    '在同一处的「收取选项」里选择收取全部邮件，否则可能只看得到最近的邮件。',
  ] },
  icloud: { name: 'iCloud 邮箱', code: 'App 专用密码', hint: ['登录 account.apple.com，在「登录和安全」里选「App 专用密码」生成一个。需要先开启双重认证。修改 Apple 账户密码后它会失效。'] },
  gmail: { name: 'Gmail', code: '应用专用密码', hint: ['先在 Google 账号里开启两步验证，再打开 myaccount.google.com/apppasswords 创建一个应用专用密码。修改 Google 密码后它会失效。'] },
  other: { name: '其他', code: '授权码或密码', hint: ['邮箱需要支持 IMAP 加密连接（SSL/TLS）和授权码登录。服务器地址在邮箱的帮助页面里。'] },
}

const senderNames = [['wechat', '微信支付'], ['alipay', '支付宝'], ['cmb', '招行信用卡月账单'], ['cmbDaily', '招行「每日信用管家」']] as const
export const when = (value: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value))

function foundText({ bills, waiting, failed }: NonNullable<Mailbox['last']>) {
  const parts = [bills && `导入 ${bills} 封账单`, waiting && `${waiting} 封需要在「待处理」填写解压密码`, failed && `${failed} 封没能导入，请看「待处理」`].filter(Boolean)
  return parts.length ? `${parts.join('，')}。` : '没有新账单。'
}

export function MailboxStatus({ mailbox: { source, address, folder, collecting, last, saved } }: { mailbox: Mailbox }) {
  return <>
    <p>{saved ? mailboxProviders[saved.provider].name : '启动设置里的邮箱'} · {address} · {folder === 'INBOX' ? '收件箱' : folder}</p>
    <div role="status" className={styles.muted}>
      {collecting === 'yes' ? <p>正在收取…</p> : collecting === 'late' && <p>后台服务超过 5 分钟没有响应，请重新启动家庭账本。</p>}
      {last && <p>{last.error ? `${when(last.checkedAt)} 收取失败。` : `${when(last.checkedAt)} 看过，工作正常。${foundText(last)}`}
        {last.lastBillAt && last.lastBillAt !== last.checkedAt && `上次收到账单是 ${when(last.lastBillAt)}。`}</p>}
    </div>
    {last?.error && <p role="alert" className={styles.error}>{last.error}</p>}
    {source === 'env' && <p className={styles.muted}>在这里设置邮箱后，会代替启动设置里的邮箱。</p>}
  </>
}

export function MailboxForm({ mailbox, done, cancel }: { mailbox: Mailbox; done: (saved: Mailbox) => void; cancel?: () => void }) {
  const { saved, defaultSenders } = mailbox
  const [provider, setProvider] = useState<MailboxProvider>(saved?.provider ?? '163')
  const [busy, setBusy] = useState<'test' | 'save'>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const { code, hint } = mailboxProviders[provider]
  const unchanged = saved?.provider === provider
  const senders = saved?.senders ?? defaultSenders
  const submit = async (form: HTMLFormElement, action: 'test' | 'save') => {
    if (!form.reportValidity()) return
    const data = new FormData(form)
    const input: MailboxInput = {
      provider, address: field(data, 'mailbox-address'), code: field(data, 'mailbox-code'), folder: field(data, 'mailbox-folder'),
      ...(provider === 'other' && { host: field(data, 'mailbox-host'), port: Number(field(data, 'mailbox-port')) }),
      senders: { wechat: field(data, 'wechat') || null, alipay: field(data, 'alipay') || null, cmb: field(data, 'cmb') || null, cmbDaily: field(data, 'cmbDaily') || null },
      forwarder: field(data, 'forwarder') || null,
    }
    setBusy(action)
    setError('')
    setStatus('')
    try {
      if (action === 'save') return done(await api.saveMailbox(input))
      await api.testMailbox(input)
      setStatus('连接成功，可以保存。')
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(undefined)
    }
  }
  return <form className={styles.form} aria-busy={Boolean(busy)} onSubmit={event => { event.preventDefault(); void submit(event.currentTarget, 'save') }}>
    <label>邮箱<select className={styles.input} value={provider} onChange={event => { setProvider(event.target.value as MailboxProvider); setError(''); setStatus('') }}>
      {(['163', '126', 'qq', 'icloud', 'gmail', 'other'] as const).map(id => <option key={id} value={id}>{mailboxProviders[id].name}</option>)}
      <option disabled>Outlook（微软只允许 OAuth 登录，不支持）</option>
    </select></label>
    <div className={styles.note}>{hint.map(text => <p key={text}>{text}</p>)}</div>
    {provider === 'other' && <>
      <label>IMAP 服务器<Input name="mailbox-host" required maxLength={253} placeholder="imap.example.com" defaultValue={unchanged ? saved.host : ''} autoComplete="off" spellCheck={false} /></label>
      <label>端口<Input name="mailbox-port" type="number" required min="1" max="65535" defaultValue={unchanged ? saved.port : 993} /></label>
    </>}
    <label>邮箱地址<Input key={`address-${provider}`} name="mailbox-address" type="email" required={!unchanged} maxLength={254} autoComplete="off" spellCheck={false}
      placeholder={unchanged ? `${mailbox.address}，不改请留空` : '完整的邮箱地址'} /></label>
    <label>{code}<Input key={`code-${provider}`} name="mailbox-code" type="password" required={!unchanged} maxLength={256} autoComplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore="true" spellCheck={false}
      placeholder={unchanged ? '不改请留空' : '不是邮箱的登录密码'} /></label>
    <label>文件夹<Input name="mailbox-folder" maxLength={200} defaultValue={mailbox.folder} placeholder="INBOX" autoComplete="off" spellCheck={false} /></label>
    <details><summary>可信发件人</summary><div className={styles.mcpCommands}>
      <p className={styles.muted}>只导入这些地址发来的账单，其他邮件只看发件人。留空表示不收。招行的两种邮件可以填同一个地址。</p>
      {senderNames.map(([key, name]) => <label key={key}>{name}<Input name={key} type="email" maxLength={254} defaultValue={senders[key] ?? ''} autoComplete="off" spellCheck={false} /></label>)}
      <label>我自己转发账单用的地址（选填）<Input name="forwarder" type="email" maxLength={254} defaultValue={saved?.forwarder ?? ''} autoComplete="off" spellCheck={false} /></label>
      <p className={styles.muted}>手动转发时才需要填，并请保留原主题。发件地址可以伪造，所以这个地址只收带密码的微信、支付宝压缩包，招行账单请用自动转发或手动上传。自动转发会保留原发件人，不用填。</p>
    </div></details>
    <div className={styles.actions}>
      <Button type="button" secondary disabled={Boolean(busy)} onClick={event => void submit(event.currentTarget.form!, 'test')}>{busy === 'test' ? '正在连接…' : '测试连接'}</Button>
      <Button disabled={Boolean(busy)}>{busy === 'save' ? '正在连接…' : '保存'}</Button>
      {cancel && <Button type="button" secondary disabled={Boolean(busy)} onClick={cancel}>取消</Button>}
    </div>
    {status && <p role="status" className={styles.muted}>{status}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </form>
}

const useMailbox = () => useQuery({ queryKey: ['mailbox'], queryFn: api.mailbox, refetchInterval: ({ state }) => state.data?.collecting === 'yes' ? 2000 : 30_000 })

/** One line for the page 导入. */
export function MailboxLine() {
  const { data } = useMailbox()
  if (!data) return null
  const { source, collecting, last } = data
  const state = !source ? '未设置' : collecting === 'late' ? '后台服务没有响应' : last ? `${when(last.checkedAt)} ${last.error ? '收取失败' : '看过，工作正常'}` : '正在收取…'
  return <p className={`${styles.note} ${styles.missingLine}`}>自动收账单 · {state} · <Link href="/settings/mailbox">{source ? '查看设置' : '去设置'}</Link></p>
}

export function MailboxSettings() {
  const query = useMailbox()
  const cache = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mailbox = query.data
  const show = (value: Mailbox) => {
    // A poll that began before the change would bring the old state back.
    void cache.cancelQueries({ queryKey: ['mailbox'] })
    cache.setQueryData(['mailbox'], value)
    setEditing(false)
  }
  const run = async (action: () => Promise<Mailbox>) => {
    setBusy(true)
    setError('')
    try {
      show(await action())
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  return <>
    <p className={styles.note}>账本每 15 分钟看一次邮箱，自动导入微信、支付宝、招行信用卡的账单和招行「每日信用管家」。只读取，不删除、不移动、不标记邮件，也不打开链接。</p>
    <ReadState query={query}>{mailbox && <>
      {mailbox.source && <MailboxStatus mailbox={mailbox} />}
      {!mailbox.source || editing ? <MailboxForm mailbox={mailbox} done={show} cancel={editing ? () => setEditing(false) : undefined} /> : <div className={styles.actions}>
        <Button type="button" secondary disabled={busy || mailbox.collecting === 'yes'} onClick={() => void run(api.collectMailbox)}>现在收取</Button>
        <Button type="button" secondary disabled={busy} onClick={() => setEditing(true)}>{mailbox.saved ? '修改' : '在这里设置'}</Button>
        {mailbox.saved && <Button type="button" secondary disabled={busy} onClick={() => void run(api.removeMailbox)}>移除</Button>}
      </div>}
    </>}</ReadState>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </>
}
