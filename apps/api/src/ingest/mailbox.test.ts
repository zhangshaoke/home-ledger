import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ConflictException } from '@nestjs/common'
import { connect } from '../database'
import { compressedLimit, unpack } from './archive'
import { ManualMailInbox } from './mailbox-inbox'
import type { MailboxJob as JobClass } from './mailbox'

import { zip } from './fixtures.test-helper'
import { localImap, secret } from './imap.test-helper'
import { Imports } from './imports'
import { createIntake } from './intake'
import type { MailboxCollector as CollectorClass } from './mailbox-collector'
import { readMail } from './mailbox-parser'
import { activeMailbox, MailboxFiles, type SavedMailbox } from './mailbox-settings'
import { dailyMail } from './parsers/cmb-credit.test-helper'
const address = 'provider@example.invalid'
const cmb = 'card@example.invalid'
const merchant = 'private-synthetic-merchant'
const amount = '12345.98'

function mail({ from = address, subject = '微信支付账单', body = `${merchant} ${amount}`, attachment }: {
  from?: string; subject?: string; body?: string; attachment?: Buffer
} = {}) {
  const headers = `From: "WeChat Pay" <${from}>\r\nTo: demo@example.invalid\r\nSubject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=\r\nMIME-Version: 1.0\r\n`
  const text = `Content-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`
  if (!attachment) return Buffer.from(headers + text)
  const encoded = attachment.toString('base64').match(/.{1,76}/g)?.join('\r\n')
  return Buffer.from(headers + `Content-Type: multipart/mixed; boundary=ledger\r\n\r\n--ledger\r\n${text}--ledger\r\nContent-Type: application/zip\r\nContent-Disposition: attachment; filename="synthetic.zip"\r\nContent-Transfer-Encoding: base64\r\n\r\n${encoded}\r\n--ledger--\r\n`)
}

jest.setTimeout(25_000)
let root: string
let db: Awaited<ReturnType<typeof connect>>
let imap: Awaited<ReturnType<typeof localImap>>
let MailboxJob: typeof JobClass

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-mail-'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${root}/mail.db` } })
  db = await connect(`file:${root}/mail.db`)
  // Use the compiled entry to exercise the real MIME worker.
  MailboxJob = (jest.requireActual(resolve('dist/ingest/mailbox.js')) as { MailboxJob: typeof JobClass }).MailboxJob
})
beforeEach(async () => {
  await db.mailReceipt.deleteMany()
  imap = await localImap()
})
afterEach(async () => { await imap.close() })
afterAll(async () => {
  await db.$disconnect()
  await rm(root, { recursive: true, force: true })
})

const buildJob = (receive: (filename: string, bytes: Buffer) => Promise<{ batchId: string; status: string }>, pass = secret,
  sender = address, parse?: ConstructorParameters<typeof JobClass>[3], now?: () => Date, lookbackDays?: number) =>
  new MailboxJob(db, { receive }, {
    connection: { host: '127.0.0.1', port: imap.port, secure: false, doSTARTTLS: false, auth: { user: 'synthetic', pass } },
    path: 'INBOX', senders: { wechat: sender, cmb }, lookbackDays,
  }, parse, now)
const result = { batchId: 'synthetic', status: 'waiting_password' }

/** The commands that a look may use. Everything else could change something. */
const readOnly = ['', 'CAPABILITY', 'LOGIN', 'ID', 'NAMESPACE', 'EXAMINE', 'UID SEARCH', 'UID FETCH', 'LOGOUT', 'LIST', 'LSUB']

it('takes a statement once, leaves no mark in the mailbox and separates UIDVALIDITY epochs', async () => {
  const receive = jest.fn(async () => result)
  const job = buildJob(receive)
  imap.add(1, mail({ attachment: Buffer.from('synthetic archive') }))
  expect(await job.run()).toEqual({ bills: 0, waiting: 1, failed: 0 })
  expect(await db.mailReceipt.findFirst()).toMatchObject({ uidValidity: '10', uid: '1', status: 'saved' })
  expect(await buildJob(receive).run()).toEqual({ bills: 0, waiting: 0, failed: 0 })
  expect(receive).toHaveBeenCalledTimes(1)
  imap.state.uidValidity++
  await job.run()
  expect(receive).toHaveBeenCalledTimes(2)
  expect(await db.mailReceipt.count()).toBe(2)
  expect(imap.commands).toContain('EXAMINE')
  expect(imap.commands.filter(command => !readOnly.includes(command))).toEqual([])
})

it('reads nothing but the sender of a foreign mail, and that only once', async () => {
  const job = buildJob(jest.fn(async () => result))
  for (let uid = 1; uid <= 250; uid++) imap.add(uid, mail({ from: `friend${uid}@example.invalid` }))
  imap.add(251, mail({ attachment: Buffer.from('synthetic') }))
  await job.run()
  expect(imap.reads).toEqual([...Array.from({ length: 251 }, (_, i) => `${i + 1} from`), '251 size', '251 whole'])
  expect(await db.mailReceipt.count()).toBe(1)
  imap.reads.length = 0
  imap.add(252, mail({ from: 'friend@example.invalid' }))
  await job.run()
  expect(imap.reads).toEqual(['252 from'])
})

it('sends its ID after the login, without which NetEase opens no folder', async () => {
  const netease = await localImap({ netease: true })
  try {
    netease.add(1, mail({ attachment: Buffer.from('synthetic') }))
    const receive = jest.fn(async () => result)
    await new MailboxJob(db, { receive }, {
      connection: { host: '127.0.0.1', port: netease.port, secure: false, doSTARTTLS: false, auth: { user: 'synthetic', pass: secret } },
      path: 'INBOX', senders: { wechat: address },
    }).run()
    expect(receive).toHaveBeenCalledTimes(1)
    expect(netease.commands.lastIndexOf('ID')).toBeGreaterThan(netease.commands.indexOf('LOGIN'))
    expect(netease.commands.lastIndexOf('ID')).toBeLessThan(netease.commands.indexOf('EXAMINE'))
  } finally {
    await netease.close()
  }
})

it('puts nothing into the inbox while the server is out of reach', async () => {
  const receive = jest.fn(async () => result)
  const job = buildJob(receive)
  imap.add(1, mail({ attachment: Buffer.from('synthetic') }))
  await imap.close()
  for (let look = 0; look < 8; look++) await expect(job.run()).rejects.toMatchObject({ reason: 'network' })
  expect(await new ManualMailInbox(db).list()).toEqual([])
  expect(await db.mailReceipt.count()).toBe(0)
})

it('takes only archives with a password from the own other address', async () => {
  const receive = jest.fn<Promise<typeof result>, [string, Buffer]>(async () => result)
  const own = 'own@example.invalid'
  const file = [{ name: 'a.csv', bytes: Buffer.from('synthetic') }]
  const locked = await zip(file, 'synthetic', true)
  const forward = (subject: string, attachment?: Buffer) => mail({ from: own, subject, attachment })
  imap.add(1, forward('转发：微信支付-账单流水文件', locked))
  imap.add(2, forward('Fwd: 支付宝交易流水明细', await zip(file)))
  imap.add(3, forward('周末聚餐', locked))
  imap.add(4, forward('转发：招商银行信用卡电子账单'))
  await new MailboxJob(db, { receive }, {
    connection: { host: '127.0.0.1', port: imap.port, secure: false, doSTARTTLS: false, auth: { user: 'synthetic', pass: secret } },
    path: 'INBOX', senders: { wechat: address }, forwarder: own,
  }).run()
  expect(receive.mock.calls).toEqual([['wechat-statement.zip', locked]])
  expect(imap.reads.filter(read => read.startsWith('3 '))).toEqual(['3 from', '3 subject'])
  expect(await db.mailReceipt.count()).toBe(1)
})

describe('collector', () => {
  let files: MailboxFiles
  let MailboxCollector: typeof CollectorClass
  const env = {}
  const saved = (pass = secret, path = 'INBOX'): Omit<SavedMailbox, 'id' | 'savedAt'> => ({
    provider: 'other', address: 'owner@example.invalid', config: {
      connection: { host: '127.0.0.1', port: imap.port, secure: false, doSTARTTLS: false, auth: { user: 'owner@example.invalid', pass } },
      path, senders: { wechat: address },
    },
  })
  beforeEach(async () => {
    files = new MailboxFiles(await mkdtemp(join(root, 'files-')))
    MailboxCollector = (jest.requireActual(resolve('dist/ingest/mailbox-collector.js')) as { MailboxCollector: typeof CollectorClass }).MailboxCollector
  })

  it('follows the page without a restart, prefers it to .env and says what it found', async () => {
    const collector = new MailboxCollector(db, { receive: jest.fn(async () => result) }, files, env)
    const start = jest.fn(() => collector.run().catch(() => {}))
    const check = async () => {
      start.mockClear()
      await collector.check(start)
      await start.mock.results[0]?.value
      return start.mock.calls.length
    }
    imap.add(1, mail({ attachment: Buffer.from('synthetic') }))
    expect([await check(), await check()]).toEqual([1, 0])
    expect(await files.status()).toBeNull()

    await files.save(saved())
    expect([await check(), await check()]).toEqual([1, 0])
    expect(await files.status()).toMatchObject({ source: 'saved', address: 'ow***@example.invalid', error: null, found: { waiting: 1 }, lastBillAt: expect.any(String) })
    await files.ask()
    expect(await check()).toBe(1)
    expect(await files.status()).toMatchObject({ found: { waiting: 0 }, lastBillAt: expect.any(String), request: await files.request() })

    for (const [change, error] of [[saved('wrong'), 'code'], [saved(secret, 'Missing'), 'folder']] as const) {
      await files.save(change)
      await check()
      expect(await files.status()).toMatchObject({ error, lastBillAt: null })
    }
    await files.remove()
    expect(await check()).toBe(1)
    expect(await files.status()).toBeNull()
  })

  it('keeps .env working and reports an incomplete one instead of stopping', async () => {
    const full = { LEDGER_IMAP_HOST: 'imap.example.invalid', LEDGER_IMAP_USER: 'env@example.invalid', LEDGER_IMAP_PASSWORD: 'x', LEDGER_IMAP_WECHAT_FROM: address }
    expect(await activeMailbox(files, full)).toMatchObject({ source: 'env', address: 'e***@example.invalid', config: { senders: { wechat: address } } })
    const collector = new MailboxCollector(db, { receive: jest.fn() }, files, { ...full, LEDGER_IMAP_PASSWORD: '' })
    await expect(collector.run()).rejects.toThrow('Mailbox scan failed')
    expect(await files.status()).toMatchObject({ source: 'env', error: 'settings' })
    await files.save(saved())
    expect(await activeMailbox(files, full)).toMatchObject({ source: 'saved' })
  })

  it('stops a look when the owner changes the mailbox and says nothing about the old one', async () => {
    const collector = new MailboxCollector(db, { receive: async () => {
      await files.save(saved(secret, 'Bills'))
      await collector.check(() => undefined)
      return result
    } }, files, env)
    await files.save(saved())
    imap.add(1, mail({ attachment: Buffer.from('one') }))
    imap.add(2, mail({ attachment: Buffer.from('two') }))
    await collector.run()
    expect(imap.reads).not.toContain('2 whole')
    expect(await files.status()).toBeNull()
  })
})

it('limits attachments, ignores sender-name spoofing and handles link-only mail through the inbox', async () => {
  const receive = jest.fn(async () => result)
  const job = buildJob(receive)
  imap.add(1, mail({ attachment: Buffer.alloc(compressedLimit + 1) }))
  imap.add(2, mail({ from: 'spoof@example.invalid', attachment: Buffer.from('synthetic') }))
  imap.add(3, mail({ body: '请下载账单 https://example.invalid/never-fetch' }))
  imap.add(4, mail({ from: address, subject: '无关信息', body: '普通通知' }))
  await job.run()
  expect(receive).not.toHaveBeenCalled()
  expect(await db.mailReceipt.findMany({ orderBy: { uid: 'asc' }, select: { status: true } })).toEqual([
    { status: 'oversized' }, { status: 'manual' },
  ])
  const contributor = new ManualMailInbox(db)
  const inbox = await contributor.list()
  const item = inbox.find(entry => entry.id.endsWith(':3'))!
  expect(inbox.find(entry => entry.id.endsWith(':1'))?.detail).toContain('超出大小限制')
  expect(item).toMatchObject({ type: 'mail_manual', actions: [{ id: 'dismiss' }] })
  expect(JSON.stringify(item)).not.toContain('never-fetch')
  await contributor.act(item.id, { action: 'dismiss' })
  expect(await contributor.list()).toHaveLength(1)
})

it('retries connection loss and import conflicts and passes intact CMB raw mail to its intake stub', async () => {
  const raw = mail({ from: cmb, subject: '招商银行信用卡电子账单', body: '本期应还金额' })
  imap.add(99, raw)
  imap.state.disconnectOnFetch = true
  const receive = jest.fn(async () => result)
  receive.mockRejectedValueOnce(new ConflictException())
  const job = buildJob(receive)
  await expect(job.run()).rejects.toThrow('Mailbox scan failed')
  expect(await db.mailReceipt.count()).toBe(0)
  await job.run()
  expect(await db.mailReceipt.count()).toBe(0)
  await job.run()
  expect(receive).toHaveBeenCalledWith('cmb-statement.eml', raw)
})

it('redacts credentials and private message content from diagnostics', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {})
  const error = jest.spyOn(console, 'error').mockImplementation(() => {})
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const receive = jest.fn(async () => {
      throw new Error(`${secret}: ${merchant}: ${amount}`)
    })
    await expect(buildJob(receive, 'synthetic-wrong-password').run()).rejects.toThrow(/^Mailbox scan failed$/)
    imap.add(1, mail({ attachment: Buffer.from('synthetic') }))
    await buildJob(receive).run()
    const [item] = await new ManualMailInbox(db).list()
    expect(item.detail).toContain('导入失败')
    expect(JSON.stringify(item)).not.toContain(secret)
    expect(log).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  } finally {
    log.mockRestore()
    error.mockRestore()
    warn.mockRestore()
  }
})

it('continues past a failing mail and does not retry it on the next poll', async () => {
  imap.add(1, mail({ attachment: Buffer.from('bad') }))
  imap.add(2, mail({ attachment: Buffer.from('good') }))
  const receive = jest.fn(async () => result)
  receive.mockRejectedValueOnce(new Error('synthetic intake failure'))
  const job = buildJob(receive)
  await job.run()
  await job.run()
  expect(receive).toHaveBeenCalledTimes(2)
  expect(await new ManualMailInbox(db).list()).toEqual([expect.objectContaining({
    type: 'mail_manual', detail: expect.stringContaining('导入失败'),
  })])
})

it('revisits an ignored sender after configuration changes', async () => {
  const receive = jest.fn(async () => result)
  imap.add(1, mail({ from: 'changed@example.invalid', attachment: Buffer.from('synthetic') }))
  await buildJob(receive).run()
  expect(await db.mailReceipt.count()).toBe(0)
  await buildJob(receive, secret, 'changed@example.invalid').run()
  expect(receive).toHaveBeenCalledTimes(1)
})

it('accepts Alipay subject variants without an exact subject match', async () => {
  const receive = jest.fn(async () => result)
  imap.add(4, mail({ attachment: Buffer.from('synthetic WeChat archive') }))
  imap.add(5, mail({ from: 'ali@example.invalid', subject: '支付宝交易流水明细', attachment: Buffer.from('PK\x03\x04synthetic') }))
  const job = new MailboxJob(db, { receive }, {
    connection: { host: '127.0.0.1', port: imap.port, secure: false, doSTARTTLS: false, auth: { user: 'synthetic', pass: secret } },
    path: 'INBOX', senders: { wechat: address, alipay: 'ali@example.invalid' },
  })
  await job.run()
  expect(receive).toHaveBeenCalledWith('wechat-statement.zip', expect.any(Buffer))
  expect(receive).toHaveBeenCalledWith('alipay-statement.zip', expect.any(Buffer))
})

it('starts at the configured date and revisits ignored mail on later sweeps', async () => {
  const now = () => new Date('2026-06-01T12:00:00Z')
  const receive = jest.fn(async () => result)
  const fixture = mail({ attachment: Buffer.from('fixture') })
  imap.add(1, fixture, new Date('2026-02-01T12:00:00Z'))
  imap.add(2, fixture, new Date('2026-05-01T12:00:00Z'))
  imap.add(3, fixture, new Date('2026-05-25T12:00:00Z'))
  await buildJob(receive, secret, address, undefined, now, 14).run()
  expect((await db.mailReceipt.findMany()).map(row => row.uid)).toEqual(['3'])
  await buildJob(receive, secret, address, undefined, now).run()
  expect((await db.mailReceipt.findMany({ orderBy: { uid: 'asc' } })).map(row => row.uid)).toEqual(['2', '3'])
})

it('shows parser failures and backs off, eventually retiring the retry', async () => {
  let time = Date.now()
  const parse = jest.fn(async () => { throw new Error('synthetic parser crash') })
  const receive = jest.fn(async () => result)
  imap.add(1, mail())
  const job = buildJob(receive, secret, address, parse, () => new Date(time))
  await job.run()
  expect(await new ManualMailInbox(db).list()).toEqual([expect.objectContaining({ detail: expect.stringContaining('解析失败') })])
  time += 15 * 60_000
  await job.run()
  expect(parse).toHaveBeenCalledTimes(1)
  time += 15 * 60_000
  await job.run()
  expect(parse).toHaveBeenCalledTimes(2)
  time += 30 * 60_000
  await job.run()
  expect(parse).toHaveBeenCalledTimes(2)
  for (const minutes of [30, 120, 240, 480, 960]) {
    time += minutes * 60_000
    await job.run()
  }
  expect(parse).toHaveBeenCalledTimes(6)
  expect(await db.mailReceipt.findFirst()).toMatchObject({ status: 'parse_failed', failures: 6, retryAt: null })
  expect(receive).not.toHaveBeenCalled()
})

it('imports the daily card mail of the configured sender and reports one with an unknown layout', async () => {
  await db.startupTask.deleteMany()
  const { pipeline } = createIntake(db, root)
  const imports = new Imports(db, root, async (name, bytes) => {
    try { return { files: await unpack(name, bytes) } } catch (error) { return { error: (error as Error).message, passwordRequired: false } }
  }, pipeline)
  const receive = jest.fn((name: string, bytes: Buffer) => imports.receive(name, bytes))
  const job = buildJob(receive)
  imap.add(1, dailyMail('2026-01-06', [{ name: '合成乙店' }]))
  imap.add(2, dailyMail('2026-01-05', [{ name: '合成甲店' }, { name: '合成甲店' }]))
  imap.add(3, dailyMail('2026-01-07', []))
  imap.add(4, Buffer.from(dailyMail('2026-01-08', [{}]).toString().replace(cmb, 'spoof@example.invalid')))
  imap.add(5, dailyMail('2026-01-08', [{}], { subject: '每日信用管家活动' }))
  imap.add(6, dailyMail('2026-01-09', [{ name: '合成丙店' }, { name: '合成丙店', amount: '¥ 10.00' }]))
  await job.run()
  await job.run()
  expect(receive).toHaveBeenCalledTimes(4)
  expect(await db.transaction.count()).toBe(3)
  expect(imap.reads.filter(read => read.startsWith('4 '))).toEqual(['4 from'])
  const [item, ...others] = await new ManualMailInbox(db).list()
  expect(others).toEqual([])
  expect(item).toMatchObject({ title: '招行「每日信用管家」没有导入', detail: expect.stringContaining('一笔都没有导入') })
})

it('takes the daily mail only from its own sender and by its subject', async () => {
  const daily = dailyMail('2026-01-05', [{}])
  const other = 'daily@example.invalid'
  const moved = Buffer.from(daily.toString().replace(cmb, other))
  const read = async (bytes: Buffer, senders: Parameters<typeof readMail>[1]) => {
    const content = await readMail(bytes, senders)
    return content.status === 'files' ? content.files.map(file => file.filename) : content.status
  }
  // Settings from before the field: the sender of the statement counts.
  expect(await read(daily, { cmb })).toEqual(['cmb-daily.eml'])
  expect(await read(daily, { cmb, cmbDaily: null })).toBe('ignored')
  expect(await read(daily, { cmb, cmbDaily: other })).toBe('ignored')
  expect(await read(moved, { cmb, cmbDaily: other })).toEqual(['cmb-daily.eml'])
  expect(await read(moved, { cmb })).toBe('ignored')
  expect(await read(dailyMail('2026-01-05', [{}], { subject: '一卡通账户变动通知' }), { cmbDaily: cmb })).toBe('ignored')
  const statement = mail({ from: cmb, subject: '招商银行信用卡电子账单', body: '本期应还金额' })
  expect(await read(statement, { cmb, cmbDaily: other })).toEqual(['cmb-statement.eml'])
  expect(await read(statement, { cmbDaily: cmb })).toBe('ignored')

  const files = new MailboxFiles(await mkdtemp(join(root, 'daily-')))
  const env = { LEDGER_IMAP_HOST: 'imap.example.invalid', LEDGER_IMAP_USER: 'u', LEDGER_IMAP_PASSWORD: 'x', LEDGER_IMAP_CMB_FROM: cmb }
  expect((await activeMailbox(files, { ...env, LEDGER_IMAP_CMB_DAILY_FROM: '' }))?.config?.senders).toEqual({ cmb })
  expect((await activeMailbox(files, { ...env, LEDGER_IMAP_CMB_DAILY_FROM: other }))?.config?.senders).toEqual({ cmb, cmbDaily: other })
})
