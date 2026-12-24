import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { MailboxSettings as Mailbox } from '@ledger/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { mailbox } from '../dev/fixtures'
import { MailboxForm, MailboxSettings } from './mailbox'

const render = (value: Mailbox) => {
  const client = new QueryClient()
  client.setQueryData(['mailbox'], value)
  return renderToStaticMarkup(<QueryClientProvider client={client}><MailboxSettings /></QueryClientProvider>)
}
const text = (html: string) => html.replace(/<[^>]*>/g, '')
const look = { checkedAt: '2026-12-23T04:05:00Z', error: null, bills: 0, waiting: 0, failed: 0, lastBillAt: null }
const saved: Mailbox = { ...mailbox, source: 'saved', address: 'ow***@163.com', last: look,
  saved: { provider: '163', host: 'imap.163.com', port: 993, senders: { ...mailbox.defaultSenders, alipay: null }, forwarder: null } }

it('starts with 163, the way to its code and the limit of 30 days', () => {
  const html = render(mailbox)
  for (const part of ['授权码', '开启 IMAP/SMTP 服务', '新增授权密码', '收取全部邮件', '最近 30 天', 'Outlook（微软只允许 OAuth 登录，不支持）', '测试连接', '保存']) expect(text(html)).toContain(part)
  expect(html).toContain('value="cmb@example.invalid"')
  expect(html).toMatch(/「每日信用管家」<input[^>]*name="cmbDaily"[^>]*value="daily@example.invalid"/)
  expect(html).not.toContain('现在收取')
  expect(html).not.toContain('IMAP 服务器')
})

it('says when it looked, what it found and what is wrong', () => {
  expect(text(render(saved))).toContain('163 邮箱 · ow***@163.com · 收件箱12月23日 12:05 看过，工作正常。没有新账单。')
  expect(text(render({ ...saved, last: { ...look, bills: 1, waiting: 2, failed: 1 } }))).toContain('导入 1 封账单，2 封需要在「待处理」填写解压密码，1 封没能导入，请看「待处理」。')
  const failing = text(render({ ...saved, last: { ...look, error: '连不上', lastBillAt: '2026-12-20T00:30:00Z' } }))
  expect(failing).toContain('12:05 收取失败。上次收到账单是 12月20日 08:30。连不上')
  expect(failing).not.toContain('工作正常')
  expect(text(render({ ...saved, collecting: 'yes', last: null }))).toContain('正在收取…')
  expect(text(render({ ...saved, collecting: 'late' }))).toContain('请重新启动家庭账本')
  const env = text(render({ ...saved, source: 'env', saved: null }))
  expect(env).toContain('启动设置里的邮箱 · ow***@163.com')
  expect(env).not.toContain('移除')
})

it('keeps the saved address and code out of the form', () => {
  const html = renderToStaticMarkup(<MailboxForm mailbox={saved} done={() => {}} />)
  expect(html).toContain('placeholder="ow***@163.com，不改请留空"')
  expect(html).toMatch(/name="mailbox-code" type="password"/)
  expect(html).not.toMatch(/name="mailbox-(?:address|code)"[^>]* (?:value|required)=/)
  expect(html).toMatch(/name="alipay"[^>]*value=""/)
})
