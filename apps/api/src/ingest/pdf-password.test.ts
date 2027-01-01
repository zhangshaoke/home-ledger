import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ImportBatch, InboxItem } from '@ledger/shared'
import { connect } from '../database'
import { backup } from '../jobs/backup'
import { csv, row, zip } from './fixtures.test-helper'
import { debitPdf, pdf, type DebitRow } from './parsers/cmb-debit.test-helper'
import type { Scheme } from './parsers/pdf-encryption.test-helper'
import { freePort } from '../port.test-helper'

jest.setTimeout(60_000)

const secret = 'synthetic-pdf-secret'
const zipSecret = 'synthetic-zip-secret'
const wrong = 'synthetic-wrong-secret'
const schemes: Scheme[] = ['rc4-40', 'rc4-128', 'aes-128', 'aes-256-r5', 'aes-256-r6']
const rows: DebitRow[] = [
  { date: '2026-03-01', cents: -700, summary: '快捷支付', party: '示例超市有限公司' },
  { date: '2026-03-02', cents: 1_000_000, summary: '代发工资', party: '示例科技有限公司' },
]
const statement = (scheme: Scheme, user = secret, owner?: string) => debitPdf(rows, { opening: 5_000_000 }, { scheme, user, owner })
const foreign = [[[36, 800, '示例银行对账单'], [36, 780, '示例机密内容']]] as Parameters<typeof pdf>[0]
// The whole list is checked in pdf-supported.test.ts.
const unsupported = expect.stringMatching(/^密码正确，PDF 已打开，但暂不支持这家银行的版式。目前 PDF 支持(?=.*广发储蓄卡)(?=.*招行储蓄卡)/)
// pdfjs is an ES module, so parsing runs in the built worker, as it does in the app.
const { parseInWorker } = jest.requireActual<typeof import('./imports')>('../../dist/ingest/imports')
const needsPassword = expect.objectContaining({ passwordRequired: true })
const opened = { files: [{ statement: { source: 'cmb_debit', parsed: 2 } }], locked: [] }

describe.each(schemes)('%s', scheme => {
  it('opens with the user or owner password only', async () => {
    const bytes = statement(scheme, secret, 'synthetic-owner')
    expect(await parseInWorker('a.pdf', bytes)).toEqual(needsPassword)
    expect(await parseInWorker('a.pdf', bytes, wrong)).toEqual(needsPassword)
    for (const password of [secret, 'synthetic-owner']) expect(await parseInWorker('a.pdf', bytes, password)).toMatchObject(opened)
  })

  it('needs no password when only permissions are restricted', async () => {
    const bytes = statement(scheme, '', 'synthetic-owner')
    expect(await parseInWorker('a.pdf', bytes)).toMatchObject(opened)
    // The password of the archive around it must not get in the way.
    expect(await parseInWorker('a.zip', await zip([{ name: 'a.pdf', bytes }], zipSecret), zipSecret)).toMatchObject(opened)
  })
})

it('names an unsupported layout after the password was right, and a damaged file as damaged', async () => {
  const refused = (error: string) => ({ passwordRequired: false, error })
  expect(await parseInWorker('a.pdf', pdf(foreign, { scheme: 'aes-128', user: secret }), secret)).toEqual(refused(unsupported))
  expect(await parseInWorker('a.pdf', Buffer.from('%PDF-1.7\nnot a document'), secret)).toEqual(refused('PDF 文件损坏或无法读取。'))
})

let root: string
let seed: string
let data: string
let db: Awaited<ReturnType<typeof connect>>
let child: ChildProcess | undefined
let port = 0
let origin = ''
let cookie = ''
let output = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-pdf-password-test-'))
  seed = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${seed}` } })
})
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }) })

async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await once(child, 'exit')
  }
  child = undefined
}

async function launch() {
  const login = 'synthetic-login-fixture'
  const salt = Buffer.alloc(16, 1)
  child = spawn(process.execPath, ['dist/main.js'], { env: {
    ...process.env, DATABASE_URL: `file:${join(data, 'ledger.db')}`, LEDGER_DATA_DIR: data, PORT: String(port), LEDGER_ORIGIN: origin,
    LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(login, salt, 64).toString('hex')}`,
  } })
  for (const stream of [child.stderr, child.stdout]) stream?.on('data', bytes => { output += bytes.toString() })
  const started = Date.now()
  while (!(await fetch(`${origin}/api/health`).catch(() => null))?.ok) {
    if (child.exitCode !== null || Date.now() - started > 30_000) {
      throw new Error(`Test API did not start (exit ${child.exitCode}, ${Date.now() - started} ms): ${output}`)
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  const response = await fetch(`${origin}/api/login`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: login }),
  })
  cookie = response.headers.get('set-cookie')!.split(';')[0]
}

beforeEach(async () => {
  output = ''
  data = await mkdtemp(join(root, 'case-'))
  await copyFile(seed, join(data, 'ledger.db'))
  db = await connect(`file:${join(data, 'ledger.db')}`)
  port = await freePort()
  origin = `http://127.0.0.1:${port}`
})

// Whatever a test did, no password and no text of a PDF may be left behind anywhere.
afterEach(async () => {
  await stop()
  if (!db) return
  await backup(join(data, 'ledger.db'), join(data, 'backups'))
  await db.$disconnect()
  const files = (await readdir(data, { recursive: true, withFileTypes: true })).filter(item => item.isFile())
  expect(files.some(item => item.parentPath.endsWith('backups'))).toBe(true)
  for (const file of files) {
    const content = await readFile(join(file.parentPath, file.name))
    for (const text of [secret, zipSecret, wrong]) expect(content.includes(text)).toBe(false)
  }
  for (const text of [secret, zipSecret, wrong, '示例', '快捷支付']) expect(output).not.toContain(text)
})

async function send(path: string, body?: FormData | object, status = body ? 201 : 200) {
  const form = body instanceof FormData
  const response = await fetch(`${origin}/api${path}`, body ? {
    method: 'POST', headers: { cookie, origin, ...(form ? {} : { 'content-type': 'application/json' }) }, body: form ? body : JSON.stringify(body),
  } : { headers: { cookie } })
  const text = await response.text()
  for (const value of [secret, zipSecret, wrong]) expect(text).not.toContain(value)
  expect(response.status).toBe(status)
  return JSON.parse(text)
}
function upload(name: string, bytes: Buffer): Promise<ImportBatch> {
  const form = new FormData()
  form.set('file', new Blob([Uint8Array.from(bytes)]), name)
  return send('/imports/upload', form)
}
const unlock = (id: string, password: string): Promise<ImportBatch> => send(`/imports/${id}/password`, { password })
const list = (): Promise<ImportBatch[]> => send('/imports')
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

it('imports a PDF rejected by an earlier version, across a wrong password and a restart', async () => {
  const bytes = statement('aes-128')
  const id = sha(bytes)
  await db.importBatch.create({ data: { id, filename: '流水.pdf', status: 'rejected', error: 'PDF 设有密码，无法读取。' } })
  await launch()
  expect(await upload('流水.pdf', bytes)).toMatchObject({ id, status: 'waiting_password', error: null })
  const inbox: InboxItem[] = await send('/inbox')
  expect(inbox).toEqual([expect.objectContaining({ type: 'password', batchId: id, title: '账单需要 PDF 打开密码' })])
  await send(`/imports/${id}/password`, { password: '' }, 400)
  await send(`/imports/${id}/password`, { password: wrong.repeat(100) }, 400)
  expect(await unlock(id, wrong)).toMatchObject({ status: 'waiting_password', error: 'Incorrect PDF password' })
  await stop()
  await launch()
  expect(await list()).toMatchObject([{ id, status: 'waiting_password' }])
  expect(await unlock(id, secret)).toMatchObject({ status: 'completed', error: null, coverage: [{ source: 'cmb_debit', parsed: 2 }] })
  expect(await upload('流水.pdf', bytes)).toMatchObject({ status: 'completed' })
  expect(await db.transaction.count()).toBe(2)
  expect(sha(await readFile(join(data, 'originals', id)))).toBe(id)
})

it('opens a PDF in a ZIP with the same password without another question', async () => {
  await launch()
  const archive = await zip([{ name: '流水.pdf', bytes: statement('aes-256-r6', zipSecret) }], zipSecret, true)
  const batch = await upload('a.zip', archive)
  expect(batch.status).toBe('waiting_password')
  expect(await unlock(batch.id, zipSecret)).toMatchObject({ status: 'completed', coverage: [{ source: 'cmb_debit', parsed: 2 }] })
  expect(await list()).toHaveLength(1)
})

it.each([true, false])('asks only for the PDF password after the ZIP is open (ZIP password %s)', async encrypted => {
  await launch()
  const bytes = statement('aes-128')
  const archive = await zip([{ name: '账单/流水.pdf', bytes }, { name: 'wechat.csv', bytes: csv([row()]) }], encrypted ? zipSecret : undefined)
  let batch = await upload('a.zip', archive)
  if (encrypted) {
    expect(await unlock(batch.id, wrong)).toMatchObject({ status: 'waiting_password', error: 'Incorrect archive password' })
    batch = await unlock(batch.id, zipSecret)
  }
  const id = sha(bytes)
  expect(batch).toMatchObject({ status: 'completed', coverage: [{ source: 'wechat', parsed: 1 }, { hash: id, source: 'locked_pdf' }] })
  await stop()
  await launch()
  expect((await list()).find(item => item.id === id)).toMatchObject({ filename: '流水.pdf', status: 'waiting_password', error: null })
  expect(await upload('a.zip', archive)).toMatchObject({ status: 'completed' })
  expect(await unlock(id, secret)).toMatchObject({ status: 'completed', coverage: [{ parsed: 2 }] })
  expect(await upload('a.zip', archive)).toMatchObject({ status: 'completed' })
  expect((await list()).map(item => item.status)).toEqual(['completed', 'completed'])
  expect(await db.transaction.count()).toBe(3)
})

it('keeps an unsupported layout retryable, alone and from a ZIP', async () => {
  await launch()
  const bytes = pdf(foreign, { scheme: 'aes-128', user: secret })
  const archive = await zip([{ name: 'b.pdf', bytes }])
  const id = sha(bytes)
  await upload('a.zip', archive)
  expect(await unlock(id, secret)).toMatchObject({ status: 'rejected', error: unsupported })
  await upload('a.zip', archive)
  expect((await list()).find(item => item.id === id)).toMatchObject({ status: 'waiting_password', error: null })
  expect(await unlock(id, secret)).toMatchObject({ status: 'rejected', error: unsupported })
  expect(await upload('b.pdf', bytes)).toMatchObject({ status: 'waiting_password', error: null })
})
