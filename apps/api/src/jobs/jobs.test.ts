import Database from 'better-sqlite3'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { chmod, copyFile, mkdtemp, readdir, rm, stat, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Response } from 'express'
import { Address } from '../address'
import { Auth } from '../auth'
import { OwnerPassword } from '../owner-password'
import { connect } from '../database'
import { FamilyPassword } from '../family'
import { RecurringCharges } from '../modules/recurring/recurring'
import { backup, databasePath } from './backup'
import { restore } from './backup-cli'
import { DeliveryRejected, Reminders, smtpNotifier } from './notifications'
import { JobRunner } from './runner'
import { freePort } from '../port.test-helper'

jest.setTimeout(25_000)
const unix = process.platform === 'win32' ? it.skip : it
let root: string
let file: string
let db: Awaited<ReturnType<typeof connect>>

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-jobs-'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${root}/seed.db` } })
})
beforeEach(async () => {
  file = join(await mkdtemp(join(root, 'case-')), 'ledger.db')
  await copyFile(join(root, 'seed.db'), file)
  db = await connect(`file:${file}`)
})
afterEach(async () => { await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

it('records errors, isolates a hanging job and skips its next trigger', async () => {
  const runner = new JobRunner(db)
  let finish!: () => void
  let started!: () => void
  const running = new Promise<void>(resolve => { started = resolve })
  const work = new Promise<void>(resolve => { finish = resolve })
  const slow = { name: 'slow', cron: '* * * * *', run: jest.fn(() => { started(); return work }) }
  const execution = runner.trigger(slow)
  await running
  expect(runner.trigger(slow)).toBeUndefined()
  await runner.trigger({ name: 'bad', cron: '* * * * *', async run() { throw new Error('synthetic private data') } })
  await runner.trigger({ name: 'good', cron: '* * * * *', async run() {} })
  expect(await runner.stop(10)).toBe(false)
  finish()
  await execution
  expect(await runner.stop()).toBe(true)
  expect(slow.run).toHaveBeenCalledTimes(1)
  expect(await db.jobRun.findMany({ orderBy: { name: 'asc' } })).toMatchObject([
    { name: 'bad', result: 'failed' }, { name: 'good', result: 'ok' }, { name: 'slow', result: 'ok' },
  ])
})

it('catches up once with what was missed while the computer was off', async () => {
  const runner = new JobRunner(db)
  const now = new Date('2026-05-06T02:00:00Z')
  const startedAt = (time: string) => ({ startedAt: new Date(time), result: 'ok' })
  await db.jobRun.createMany({ data: [
    { name: 'missed', ...startedAt('2026-05-04T19:00:01Z') },
    { name: 'done', ...startedAt('2026-05-05T19:00:01Z') },
  ] })
  const run = { missed: jest.fn(async () => {}), done: jest.fn(async () => {}), never: jest.fn(async () => {}) }
  await runner.catchUp(Object.entries(run).map(([name, run]) => ({ name, cron: '0 3 * * *', run })), now)
  expect(await runner.stop()).toBe(true)
  expect(run.missed).toHaveBeenCalledTimes(1)
  expect(run.never).toHaveBeenCalledTimes(1)
  expect(run.done).not.toHaveBeenCalled()
})

it('finds the database in a folder with unusual characters', async () => {
  const folder = await mkdtemp(join(root, '账本 #1 50% '))
  expect(databasePath('file:' + join(folder, 'ledger.db'))).toBe(join(folder, 'ledger.db'))
  expect(() => databasePath('file:' + join(folder, 'ledger.db?mode=ro'))).toThrow('local database file')
  expect(databasePath('file:' + join(root, 'missing%20folder', 'ledger.db'))).toBe(join(root, 'missing folder', 'ledger.db'))
})

it('preserves month and leap-day anchors and projects cards and statement reminders', async () => {
  const recurring = new RecurringCharges(db, async () => [{
    id: 'card', name: '测试卡', repaymentDay: 31, cnyCents: 500, originalCurrency: null, originalCents: null,
  }])
  const monthly = await recurring.create({ name: '测试订阅', amountCents: 100, currency: 'CNY', cycle: 'monthly', nextDate: '2026-01-31' })
  const annual = await recurring.create({ name: '测试续费', amountCents: 200, currency: 'USD', cycle: 'yearly', nextDate: '2024-02-29' })
  await recurring.advance('2026-02-01')
  expect(await recurring.list()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: monthly.id, nextDate: '2026-02-28' }),
    expect.objectContaining({ id: annual.id, nextDate: '2026-02-28' }),
  ]))
  expect(await recurring.next('2026-02-26', 14)).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'repayment', date: '2026-02-28', cnyCents: -500 }),
    expect.objectContaining({ kind: 'recurring', date: '2026-02-28', cnyCents: null, originalCents: -200 }),
    expect.objectContaining({ kind: 'reminder', date: '2026-03-01' }),
  ]))
  await recurring.update(monthly.id, { name: '新名称', nextDate: '2026-02-28' })
  await recurring.advance('2026-03-01')
  expect(await recurring.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: monthly.id, nextDate: '2026-03-31' })]))
  await recurring.advance('2028-01-01')
  expect(await recurring.list()).toEqual(expect.arrayContaining([expect.objectContaining({ id: annual.id, nextDate: '2028-02-29' })]))
})

it('estimates foreign charges only from matching posted amounts within 62 days', async () => {
  const recurring = new RecurringCharges(db)
  await db.account.create({ data: { id: 'card', name: 'Synthetic', kind: 'liability' } })
  await recurring.create({ name: 'Synthetic recurring', accountId: 'card', currency: 'USD', amountCents: 1000, cycle: 'monthly', nextDate: '2026-04-01' })
  for (const [id, effectiveAt, amountCents, originalAmountCents] of [
    ['old', '2026-01-01', -6000, 1000],
    ['good', '2026-03-01', -7000, 1000],
    ['amount', '2026-03-10', -8000, 2000],
    ['future', '2026-04-03', -9000, 1000],
  ] as const) {
    await db.transaction.create({ data: {
      id, effectiveAt, amountCents, originalAmountCents, originalCurrency: 'USD', currency: 'CNY',
      state: 'posted', kind: 'expense', description: '', counterparty: 'Synthetic',
      postings: { create: { accountId: 'card', effectiveAt, currency: 'CNY', amountCents } },
    } })
  }
  expect(await recurring.next('2026-04-01', 14)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: expect.stringMatching(/^recurring:/), cnyCents: -7000, approximate: true }),
  ]))
})

it('catches up at 09:05 after restart, never duplicates and observes month-end delivery time', async () => {
  const send = jest.fn<Promise<void>, [{ id: string }]>(async () => {})
  const run = (now: string) => new Reminders(db, { send }, () => new Date(now)).run()
  await run('2026-02-01T00:59Z')
  expect(send).not.toHaveBeenCalled()
  await Promise.all([run('2026-02-01T01:05Z'), run('2026-02-01T01:05Z')])
  expect(send).toHaveBeenCalledTimes(1)
  await run('2026-02-28T11:59Z')
  expect(send).toHaveBeenCalledTimes(1)
  await run('2026-03-01T01:05Z')
  expect(send.mock.calls.map(([message]) => (message as { id: string }).id)).toEqual([
    'ledger-statements-2026-02-01', 'ledger-balances-2026-02-28', 'ledger-statements-2026-03-01',
  ])
})

it('keeps a valid session and accepts the correct password during a failure window', async () => {
  const salt = Buffer.alloc(16)
  const password = 'synthetic-correct-password'
  const hash = `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`
  const auth = new Auth(db, await OwnerPassword.load({ LEDGER_PASSWORD_HASH: hash }), new Address('http://test.invalid'), false, new FamilyPassword(join(root, 'family-password')))
  const response = { setHeader: jest.fn(), cookie: jest.fn() }
  const login = (value: string) => auth.login(value, response as unknown as Response)
  await login(password)
  const token = response.cookie.mock.calls[0][1] as string
  for (let n = 0; n < 8; n++) await expect(login('wrong')).rejects.toMatchObject({ status: 401 })
  const wrong = expect(login('wrong')).rejects.toMatchObject({ status: 429 })
  const correct = login(password)
  await auth.checkSession({ get: () => `ledger_session=${token}` } as never)
  await wrong
  await correct
  expect(await db.session.count()).toBe(2)
})

const writerScript = `
const Database = require('better-sqlite3')
const db = new Database(process.argv[1], { timeout: 5000 })
const insert = db.prepare('INSERT INTO backup_test VALUES (?, ?, ?)')
const write = db.transaction(seq => {
  insert.run(process.argv[2], seq, 1)
  insert.run(process.argv[2], seq, 2)
})
let seq = 0
process.on('message', () => {
  write(++seq)
  process.send(seq)
})
`

it('backs up a committed prefix while two independent processes write and preserves the replaced DB', async () => {
  await db.$executeRawUnsafe('CREATE TABLE backup_test (writer TEXT, seq INTEGER, leg INTEGER)')
  const writers: ChildProcess[] = []
  let writing = true
  const observed = [0, 0]
  try {
    for (let n = 0; n < 2; n++) {
      const writer = spawn(process.execPath, ['-e', writerScript, file, String(n)], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
      writers.push(writer)
      writer.on('message', count => {
        observed[n] = Number(count)
        if (writing) writer.send('write')
      })
      writer.send('write')
    }
    const deadline = Date.now() + 5_000
    while (observed.some(count => count < 20)) {
      if (Date.now() > deadline) throw new Error('Synthetic writers did not start')
      await delay(10)
    }
    const source = await backup(file, join(root, 'copies'))
    const snap = new Database(source, { readonly: true })
    try {
      const prefix = snap.prepare('SELECT writer, MIN(seq) AS first, MAX(seq) AS last, COUNT(*) AS rows FROM backup_test GROUP BY writer').all()
      expect(prefix).toHaveLength(2)
      for (const row of prefix as { first: number; last: number; rows: number }[]) {
        expect(row.first).toBe(1)
        expect(row.last).toBeGreaterThanOrEqual(20)
        expect(row.rows).toBe(row.last * 2)
      }
      const rows = snap.prepare('SELECT * FROM backup_test ORDER BY writer, seq, leg').all()
      const target = join(await mkdtemp(join(root, 'restore-')), 'ledger.db')
      await copyFile(join(root, 'seed.db'), target)
      const previous = await restore(target, source)
      expect((await stat(previous!)).isFile()).toBe(true)
      const restored = new Database(target, { readonly: true })
      try {
        expect(restored.prepare('SELECT * FROM backup_test ORDER BY writer, seq, leg').all()).toEqual(rows)
      } finally { restored.close() }
    } finally { snap.close() }
  } finally {
    writing = false
    await Promise.all(writers.map(async writer => {
      if (writer.exitCode === null && writer.signalCode === null) {
        const exited = once(writer, 'exit')
        writer.kill()
        await exited
      }
    }))
  }
})

it('releases the shared import exclusion when a separate worker dies', async () => {
  const { withImportLock } = await import('../ingest/mailbox-import-lock.js')
  const directory = await mkdtemp(join(root, 'import-lock-'))
  const writer = spawn(process.execPath, ['-e', `
    const Database = require('better-sqlite3')
    const db = new Database(process.argv[1])
    db.exec('BEGIN IMMEDIATE')
    process.on('message', () => process.send(db.inTransaction))
    process.send('locked')
  `, join(directory, '.ledger-import-lock.db')], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  try {
    await Promise.race([
      once(writer, 'message'),
      once(writer, 'exit').then(() => { throw new Error('Lock holder exited before acquiring the lock') }),
    ])
    await expect(withImportLock(directory, async () => 'unexpected')).rejects.toMatchObject({ status: 409 })
  } finally {
    if (writer.exitCode === null && writer.signalCode === null) {
      const exited = once(writer, 'exit')
      writer.kill('SIGKILL')
      await exited
    }
  }
  await expect(withImportLock(directory, async () => 'available')).resolves.toBe('available')
})

it('serves authenticated recurring CRUD with the shared response shapes', async () => {
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const password = 'synthetic-route-fixture'
  const salt = Buffer.alloc(16, 7)
  const hash = `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`
  const web = spawn(process.execPath, ['dist/main.js'], {
    env: { ...process.env, DATABASE_URL: `file:${file}`, LEDGER_DATA_DIR: root, PORT: String(port), LEDGER_ORIGIN: origin, LEDGER_PASSWORD_HASH: hash },
    stdio: 'ignore',
  })
  try {
    const send = (path: string, init?: RequestInit) => fetch(`${origin}/api/${path}`, init)
    const deadline = Date.now() + 5_000
    while (!(await send('health').then(result => result.ok, () => false))) {
      if (Date.now() > deadline || web.exitCode !== null) throw new Error('Web failed to start')
      await delay(20)
    }
    expect((await send('recurring')).status).toBe(401)
    const headers = { origin, 'content-type': 'application/json' }
    const login = await send('login', { method: 'POST', headers, body: JSON.stringify({ password }) })
    expect(login.status).toBe(201)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    const write = (path: string, method: string, body?: object) => send(path, {
      method, headers: { ...headers, cookie }, body: body && JSON.stringify(body),
    })
    const created = await write('recurring', 'POST', {
      name: 'Fixture', amountCents: 340, currency: 'CNY', cycle: 'monthly', nextDate: '2026-04-30',
    })
    expect(created.status).toBe(201)
    const { id } = await created.json() as { id: string }
    expect(await (await write(`recurring/${id}`, 'PATCH', { amountCents: 500 })).json()).toMatchObject({ id, amountCents: 500 })
    expect(await (await send('recurring', { headers: { cookie } })).json()).toMatchObject([{ id, amountCents: 500 }])
    expect(await (await write(`recurring/${id}`, 'DELETE')).json()).toEqual({ ok: true })
    expect(await (await send('recurring', { headers: { cookie } })).json()).toEqual([])
  } finally {
    if (web.exitCode === null && web.signalCode === null) {
      const exited = once(web, 'exit')
      web.kill()
      await exited
    }
  }
})

it('admits the owner within three seconds during eight continuous wrong-password clients', async () => {
  const salt = Buffer.alloc(16)
  const password = 'synthetic-flood-owner'
  const hash = `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`
  const auth = new Auth(db, await OwnerPassword.load({ LEDGER_PASSWORD_HASH: hash }), new Address('http://example.invalid'), false, new FamilyPassword(join(root, 'family-password')))
  const response = { setHeader() {}, cookie() {} } as unknown as Response
  let active = true
  const clients = Array.from({ length: 8 }, () => (async () => {
    while (active) {
      await auth.login('synthetic-wrong', response).catch(() => {})
      await delay(5)
    }
  })())
  try {
    await delay(650)
    const deadline = Date.now() + 3_000
    let accepted = false
    while (!accepted && Date.now() < deadline) {
      accepted = await auth.login(password, response).then(() => true, () => false)
      if (!accepted) await delay(100)
    }
    expect(accepted).toBe(true)
  } finally {
    active = false
    await Promise.all(clients)
  }
})

it('restores over a corrupt database and preserves its unreadable contents and sidecars', async () => {
  const source = await backup(file, join(root, 'copies'))
  const target = join(await mkdtemp(join(root, 'broken-')), 'ledger.db')
  await writeFile(target, 'synthetic damaged header')
  await writeFile(target + '-wal', 'synthetic orphan')
  const previous = await restore(target, source)
  expect(await readFile(previous!, 'utf8')).toBe('synthetic damaged header')
  expect(await readFile(previous + '-wal', 'utf8')).toBe('synthetic orphan')
})

it('retries a refused SMTP connection with growing gaps and persists repeated failures', async () => {
  const reservation = createServer().listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const port = (reservation.address() as { port: number }).port
  await new Promise<void>(done => reservation.close(() => done()))
  const notifier = smtpNotifier({
    LEDGER_SMTP_HOST: '127.0.0.1', LEDGER_SMTP_PORT: String(port),
    LEDGER_SMTP_FROM: 'from@example.invalid', LEDGER_SMTP_TO: 'to@example.invalid',
  })!
  const send = jest.spyOn(notifier, 'send')
  const run = (hour: string) => new JobRunner(db).trigger(new Reminders(db, notifier, () => new Date(`2026-02-01T${hour}Z`)))
  await run('01:05')
  await run('01:06')
  expect(send).toHaveBeenCalledTimes(1)
  await run('01:20')
  await run('01:50')
  await run('01:51')
  expect(send).toHaveBeenCalledTimes(3)
  expect((await db.jobRun.findUnique({ where: { name: 'reminders' } }))?.result).toMatch(/statements:2026-02-01/)
})

it('preserves the last checked backup and cleans partial output after SQLite disk-full', async () => {
  const folder = await mkdtemp(join(root, 'full-'))
  const previous = await backup(file, folder, new Date('2026-01-01T00:00Z'))
  const fault = jest.spyOn(Database.prototype, 'backup').mockImplementationOnce(async destination => {
    await writeFile(String(destination), 'synthetic partial output')
    await writeFile(String(destination) + '-journal', 'synthetic partial journal')
    throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' })
  })
  try {
    await expect(backup(file, folder, new Date('2026-04-01T00:00Z'))).rejects.toMatchObject({ code: 'SQLITE_FULL' })
    expect(await readdir(folder)).toEqual([basename(previous)])
    const checked = new Database(previous, { readonly: true })
    try { expect(checked.pragma('integrity_check', { simple: true })).toBe('ok') } finally { checked.close() }
  } finally { fault.mockRestore() }
})

// Windows has no read-only folders.
unix('reports a read-only backup directory without damaging its existing copy', async () => {
  const folder = await mkdtemp(join(root, 'readonly-'))
  const previous = await backup(file, folder)
  await chmod(folder, 0o500)
  try {
    await expect(backup(file, folder)).rejects.toMatchObject({ code: 'EACCES' })
    expect(await readdir(folder)).toEqual([basename(previous)])
  } finally { await chmod(folder, 0o700) }
})

it('restores missing and unreadable databases while keeping old file names recoverable', async () => {
  const folder = await mkdtemp(join(root, 'restore-cases-'))
  const source = await backup(file, folder)
  const target = join(folder, 'ledger.db')
  await writeFile(target + '-wal', 'orphaned synthetic WAL')
  await restore(target, source)
  const orphan = (await readdir(folder)).find(name => /^ledger\.db\.replaced-.*-wal$/.test(name))
  expect(await readFile(join(folder, orphan!), 'utf8')).toBe('orphaned synthetic WAL')
  // A file that nobody can read exists only outside of Windows.
  if (process.platform === 'win32') return
  await chmod(target, 0)
  const previous = await restore(target, source)
  expect((await stat(previous!)).mode & 0o777).toBe(0)
  expect((await stat(target)).mode & 0o777).toBe(0o600)
})

it('uses Shanghai dates when the process runs in another time zone', async () => {
  const directory = await mkdtemp(join(root, 'tz-'))
  const output = execFileSync(process.execPath, ['-e', `
    const {backup}=require('./dist/jobs/backup')
    const {localClock}=require('./dist/jobs/calendar')
    const instant=new Date('2026-01-31T16:00:00Z')
    backup(process.argv[1], process.argv[2], instant).then(path => {
      console.log(JSON.stringify({clock:localClock(instant), path}))
    }).catch(() => {process.exitCode=1})
  `, file, directory], { env: { ...process.env, TZ: 'America/Los_Angeles' }, encoding: 'utf8' })
  expect(JSON.parse(output)).toMatchObject({
    clock: { date: '2026-02-01', time: '00:00' }, path: expect.stringContaining('ledger-2026-02-01-'),
  })
})

it('keeps an ambiguous post-send failure visible without sending the same message again', async () => {
  const send = jest.fn(async () => { throw new Error('synthetic ambiguous disconnect') })
  const run = (time: string) => new JobRunner(db).trigger(new Reminders(db, { send }, () => new Date(time)))
  await run('2026-02-01T01:05Z')
  await run('2026-02-01T18:00Z')
  expect(send).toHaveBeenCalledTimes(1)
  expect((await db.jobRun.findUnique({ where: { name: 'reminders' } }))?.result).toContain('statements:2026-02-01')
})

it('classifies a disconnect before the SMTP greeting as retryable', async () => {
  const local = createServer(socket => socket.end()).listen(0, '127.0.0.1')
  await once(local, 'listening')
  try {
    const notifier = smtpNotifier({
      LEDGER_SMTP_HOST: '127.0.0.1', LEDGER_SMTP_PORT: String((local.address() as { port: number }).port),
      LEDGER_SMTP_FROM: 'from@example.invalid', LEDGER_SMTP_TO: 'to@example.invalid',
    })!
    await expect(notifier.send({ id: 'synthetic-before-data', subject: 'Synthetic', text: 'Synthetic' }))
      .rejects.toBeInstanceOf(DeliveryRejected)
  } finally {
    await new Promise<void>(done => local.close(() => done()))
  }
})
