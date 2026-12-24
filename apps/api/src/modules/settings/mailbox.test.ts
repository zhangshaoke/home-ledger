import type { MailboxInput, MailboxSettings, TransactionsPage } from '@ledger/shared'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { connect } from '../../database'
import { localImap, secret } from '../../ingest/imap.test-helper'
import type * as Intake from '../../ingest/intake'
import type * as Collector from '../../ingest/mailbox-collector'
import { cardRow, dailyMail, mail, section } from '../../ingest/parsers/cmb-credit.test-helper'
import { MailboxFiles, nothingFound } from '../../ingest/mailbox-settings'
import { backup } from '../../jobs/backup'
import { freePort } from '../../port.test-helper'
import { expectMode } from '../../mode.test-helper'

jest.setTimeout(60_000)
const login = 'synthetic-owner-password'
const senders = { wechat: 'wechat@example.invalid', alipay: null, cmb: null, cmbDaily: null }
let root: string
let child: ChildProcess
let origin: string
let cookie: string
let tls: { cert: Buffer; key: Buffer }
let imap: Awaited<ReturnType<typeof localImap>>
let files: MailboxFiles
let logs = ''
const answers: string[] = []

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-mailbox-'))
  files = new MailboxFiles(root)
  const [cert, key] = [join(root, 'cert.pem'), join(root, 'key.pem')]
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' })
  tls = { cert: await readFile(cert), key: await readFile(key) }
  const url = `file:${root}/ledger.db`
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: url } })
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  const salt = Buffer.alloc(16, 1)
  child = spawn(process.execPath, ['dist/main.js'], { env: { ...process.env, DATABASE_URL: url, LEDGER_DATA_DIR: root, PORT: String(port), LEDGER_ORIGIN: origin,
    NODE_EXTRA_CA_CERTS: cert, LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(login, salt, 64).toString('hex')}` } })
  for (const stream of [child.stdout!, child.stderr!]) stream.on('data', bytes => { logs += bytes })
  for (let i = 0; !(await fetch(origin + '/api/health').then(response => response.ok, () => false)); i++) {
    if (i > 600 || child.exitCode !== null) throw new Error('Test API did not start: ' + logs)
    await new Promise(done => setTimeout(done, 30))
  }
  const response = await fetch(origin + '/api/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: login }) })
  cookie = response.headers.get('set-cookie')!.split(';')[0]
})
beforeEach(async () => { imap = await localImap({ tls, netease: true }) })
afterEach(async () => {
  await imap.close()
  await files.remove()
})
afterAll(async () => {
  if (child?.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  await rm(root, { recursive: true, force: true })
})

const input = (change: Partial<MailboxInput> = {}): MailboxInput => ({
  provider: 'other', host: 'localhost', port: imap.port, address: 'Owner@example.invalid', code: secret, folder: '', senders, forwarder: null, ...change,
})
async function call(method: string, path = '', body?: unknown) {
  const response = await fetch(origin + '/api/settings/mailbox' + path, { method, headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await response.text()
  answers.push(text)
  return { status: response.status, value: JSON.parse(text) as MailboxSettings & { message?: string } }
}

it('tests, saves, changes and removes a mailbox without giving away the address or the code', async () => {
  expect((await call('GET')).value).toMatchObject({ source: null, address: null, collecting: 'no', last: null })
  expect((await call('POST', '/collect')).status).toBe(400)
  expect(await call('POST', '/test', input())).toMatchObject({ status: 200, value: { ok: true } })
  expect((await call('GET')).value.source).toBeNull()

  const { value } = await call('PUT', '', input())
  expect(value).toMatchObject({ source: 'saved', address: 'ow***@example.invalid', folder: 'INBOX', collecting: 'yes', last: null, saved: { provider: 'other', senders } })
  await expectMode(join(root, 'secrets/mailbox.json'), 0o600)

  // Address and code stay when they are left empty, as long as the server is the same.
  expect((await call('PUT', '', input({ address: '', code: '', forwarder: 'own@example.invalid' }))).value.saved?.forwarder).toBe('own@example.invalid')
  expect((await files.saved())?.config.connection.auth).toEqual({ user: 'owner@example.invalid', pass: secret })
  const logins = imap.commands.filter(command => command === 'LOGIN').length
  for (const change of [{ host: '127.0.0.1' }, { address: 'other@example.invalid' }, { provider: '163' as const, address: 'owner@example.invalid' }]) {
    expect(await call('POST', '/test', input({ address: '', code: '', ...change }))).toMatchObject({ status: 400, value: { message: '请输入授权码' } })
  }
  expect(imap.commands.filter(command => command === 'LOGIN')).toHaveLength(logins)
  expect(new Set(imap.commands)).toEqual(new Set(['CAPABILITY', 'LOGIN', 'ID', 'LIST', 'LSUB', 'EXAMINE', 'LOGOUT']))

  // What the worker reports appears in plain words.
  const { id } = (await files.saved())!
  const report = { id, source: 'saved' as const, address: '', folder: 'INBOX', request: null, found: { ...nothingFound, bills: 2 }, lastBillAt: null }
  await files.report({ ...report, checkedAt: new Date().toISOString(), error: null })
  expect((await call('GET')).value).toMatchObject({ collecting: 'no', last: { bills: 2, error: null } })
  expect((await call('POST', '/collect')).value.collecting).toBe('yes')
  await files.report({ ...report, request: await files.request(), checkedAt: new Date().toISOString(), error: 'code' })
  expect((await call('GET')).value).toMatchObject({ collecting: 'no', last: { error: expect.stringContaining('可能已过期') } })
  const copy = await readFile(await backup(join(root, 'ledger.db'), join(root, 'backups')))
  for (const text of [secret, 'owner@example.invalid']) {
    expect(copy.includes(text)).toBe(false)
    expect((await readFile(join(root, 'ledger.db'))).includes(text)).toBe(false)
    expect(answers.join('\n').toLowerCase()).not.toContain(text)
  }
  expect((await call('DELETE')).value).toMatchObject({ source: null, address: null })
  expect((await readdir(join(root, 'secrets'))).filter(name => ['mailbox.json', 'mailbox-status.json'].includes(name))).toEqual([])
  expect(logs).toBe('')
})

it('says what is wrong and saves nothing that does not work', async () => {
  const wrong = 'wrong-synthetic-code'
  const off = await localImap({ tls, refusal: 'IMAP service is disabled' })
  const strange = await localImap({ tls, refusal: `Login fail. Password is incorrect or service is not open ${wrong}` })
  const plain = await localImap()
  try {
    for (const [change, message] of [
      [{ code: wrong }, '授权码不是邮箱的登录密码'], [{ port: strange.port, code: wrong }, '授权码不是邮箱的登录密码'],
      [{ port: off.port, code: wrong }, '没有开启 IMAP'], [{ folder: '不存在' }, '可用的文件夹：INBOX、Bills。'],
      [{ host: '127.0.0.1' }, '安全证书无效'], [{ port: plain.port }, '连不上邮箱服务器'], [{ port: await freePort() }, '连不上邮箱服务器'],
      [{ address: 'nobody' }, '不是有效的邮箱地址'], [{ code: '' }, '请输入授权码'], [{ host: 'local host/x' }, '服务器地址或端口无效'],
      [{ provider: 'outlook' as never }, '请选择邮箱'], [{ senders: { wechat: null, alipay: null, cmb: null, cmbDaily: null } }, '至少保留一个'],
      [{ senders: { ...senders, cmbDaily: senders.wechat } }, '不能重复'],
      [{ forwarder: 'wechat@example.invalid' }, '不能重复'], [{ folder: 'INBOX\r\nx' }, '文件夹名称无效'],
    ] as const) {
      const response = await call('PUT', '', input(change))
      expect([response.status, response.value.message]).toEqual([400, expect.stringContaining(message)])
      expect(response.value.message).not.toContain(wrong)
    }
    expect(await files.saved()).toBeNull()
    expect(logs).toBe('')
  } finally {
    await Promise.all([off, strange, plain].map(server => server.close()))
  }
})

it('gives up on a server that never answers after a few seconds and calls it the network', async () => {
  const silent = createServer(() => {}).listen(0, '127.0.0.1')
  await once(silent, 'listening')
  const sockets: Socket[] = []
  silent.on('connection', socket => { sockets.push(socket.on('error', () => {})) })
  try {
    const start = performance.now()
    expect((await call('POST', '/test', input({ port: (silent.address() as { port: number }).port }))).value.message).toContain('这是网络问题')
    expect(performance.now() - start).toBeLessThan(12_000)
  } finally {
    for (const socket of sockets) socket.destroy()
    silent.close()
  }
})

it('collects a daily mail and the statement after it with the settings of the page and shows one row', async () => {
  const card = 'card@example.invalid'
  const db = await connect(`file:${root}/ledger.db`)
  const trusted = getCACertificates('default')
  // The connection checks the certificate as it does for a real mailbox.
  setDefaultCACertificates([...trusted, tls.cert.toString()])
  try {
    const { createIntake } = jest.requireActual<typeof Intake>(resolve('dist/ingest/intake.js'))
    const { MailboxCollector } = jest.requireActual<typeof Collector>(resolve('dist/ingest/mailbox-collector.js'))
    const collector = new MailboxCollector(db, createIntake(db, root).imports, files, {})
    const look = async () => {
      await collector.run()
      const { value } = await call('GET')
      const response = await fetch(`${origin}/api/transactions?month=2026-01`, { headers: { cookie } })
      const { entries } = await response.json() as TransactionsPage
      return { last: value.last, entries }
    }
    expect((await call('PUT', '', input({ senders: { ...senders, cmb: card, cmbDaily: card } }))).value.saved?.senders).toMatchObject({ cmb: card, cmbDaily: card })
    imap.add(1, dailyMail('2026-01-05', [{ time: '08:12:09', amount: 'CNY 18.00', name: '合成咖啡店' }]))
    const first = await look()
    expect(first).toMatchObject({ last: { bills: 1, failed: 0, error: null }, entries: [{ amountCents: 1800 }] })

    const statement = mail(section([cardRow({ date: '0105', posted: '0107', name: '财付通-合成咖啡店', amount: '¥18.00' })]))
    imap.add(2, Buffer.from(`From: "CMB" <${card}>\r\n${statement.toString()}`))
    expect((await call('POST', '/collect')).status).toBe(200)
    const second = await look()
    expect(second).toMatchObject({ last: { bills: 1, failed: 0, error: null }, entries: [{ amountCents: 1800 }] })
    expect(second.entries[0].id).toBe(first.entries[0].id)
    expect(await db.sourceRecord.count()).toBe(2)
    expect((await look()).entries).toHaveLength(1)
    expect(logs).toBe('')
  } finally {
    setDefaultCACertificates(trusted)
    await db.$disconnect()
  }
})
