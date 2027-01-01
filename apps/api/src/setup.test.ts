import { provinces as sharedProvinces, type McpToken, type Settings, type Utilities } from '@ledger/shared'
import Database from 'better-sqlite3'
import { spawn, type ChildProcess } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Address } from './address'
import { backup } from './jobs/backup'
import { restore } from './jobs/backup-cli'
import { migrate } from './migrate'
import { provinces } from './modules/settings/province'
import { freePort } from './port.test-helper'
import { expectMode } from './mode.test-helper'

jest.setTimeout(60_000)

const password = 'synthetic-first'
const salt = Buffer.alloc(16, 1)
const environmentHash = `scrypt:${salt.toString('hex')}:${scryptSync('synthetic-environment', salt, 64).toString('hex')}`
let data: string
let port: number
let origin: string
let logs = ''
let child: ChildProcess | undefined

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'ledger-setup-'))
  logs = ''
})
afterEach(async () => {
  await stop()
  await rm(data, { recursive: true, force: true })
})

/** Without a password and an address in the environment, unless a test gives them. */
async function start(env: Record<string, string> = {}) {
  migrate(join(data, 'ledger.db'))
  port = await freePort()
  origin = `http://127.0.0.1:${port}`
  child = spawn(process.execPath, ['dist/main.js'], { env: { ...process.env, DEEPSEEK_API_KEY: '', LEDGER_PASSWORD_HASH: '', LEDGER_ORIGIN: '', LEDGER_PETROL_PROVINCE: '',
    DATABASE_URL: `file:${data}/ledger.db`, LEDGER_DATA_DIR: data, PORT: String(port), ...env } })
  for (const stream of [child.stderr!, child.stdout!]) stream.on('data', bytes => { logs += bytes })
  for (let i = 0; !(await fetch(origin + '/api/health').then(response => response.ok, () => false)); i++) {
    if (i > 600 || child.exitCode !== null) throw new Error('Test API did not start: ' + logs)
    await new Promise(done => setTimeout(done, 30))
  }
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  child.kill()
  await once(child, 'exit')
}

const send = (path: string, { cookie = '', method = 'GET', body, from = origin }: { cookie?: string; method?: string; body?: unknown; from?: string } = {}) => fetch(origin + path, {
  method, headers: { cookie, origin: from, ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body),
})
const setup = (body: unknown, from?: string) => send('/api/setup', { method: 'POST', body, from })
const login = (value: string) => send('/api/login', { method: 'POST', body: { password: value } })
const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]
const needed = async () => (await send('/api/setup')).json()
const session = async (cookie: string) => (await send('/api/session', { cookie })).status
const change = (cookie: string, oldPassword: unknown, next: unknown) => send('/api/settings/password', { cookie, method: 'PUT', body: { oldPassword, password: next } })
const file = () => join(data, 'secrets/owner-password')

/** fetch does not let a test choose the Host. */
const raw = (path: string, headers: Record<string, string>, body?: string) => new Promise<{ status: number; text: string }>((done, fail) => {
  const request = httpRequest({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) } }, response => {
    let text = ''
    response.on('data', bytes => { text += bytes })
    response.on('end', () => done({ status: response.statusCode!, text }))
  })
  request.on('error', fail)
  request.end(body)
})

it('takes the first password once, logs in, and keeps it over a restart', async () => {
  await start()
  expect(await needed()).toEqual({ needed: true })
  // Everything else answers as without a session.
  for (const path of ['/api/session', '/api/settings', '/api/nothing', '/api/settings/password']) expect((await send(path)).status).toBe(401)
  const wrong = await login(password)
  expect([wrong.status, await wrong.json()]).toMatchObject([401, { message: 'Invalid password' }])
  for (const body of [{}, { password: '1234567' }, { password: 'x'.repeat(1025) }, { password: 12345678 }, { password, province: '火星' }]) expect((await setup(body)).status).toBe(400)
  expect((await setup({ password }, 'http://evil.example')).status).toBe(403)
  expect(await needed()).toEqual({ needed: true })

  const first = await setup({ password, province: '浙江' })
  expect([first.status, await first.json()]).toEqual([201, { ok: true }])
  const cookie = cookieOf(first)
  expect(await session(cookie)).toBe(200)
  expect(await needed()).toEqual({ needed: false })
  expect(await (await send('/api/settings', { cookie })).json()).toMatchObject({ province: '浙江', people: [{ name: '我' }, { name: '家人' }] })
  expect((await setup({ password: 'synthetic-second' })).status).toBe(404)
  await expectMode(file(), 0o600)
  await expectMode(join(data, 'secrets'), 0o700)
  expect(await readFile(file(), 'utf8')).toMatch(/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}\n$/)

  await stop()
  await start()
  expect(await needed()).toEqual({ needed: false })
  expect(await session(cookie)).toBe(200)
  expect([(await login(password)).status, (await login('synthetic-second')).status, (await setup({ password: 'synthetic-second' })).status]).toEqual([201, 401, 404])
  expect(logs).toBe('')
})

it('creates one password from requests at the same time', async () => {
  await start()
  const words = Array.from({ length: 6 }, (_, i) => `synthetic-${i}`)
  const answers = await Promise.all(words.map(word => setup({ password: word })))
  expect(answers.map(answer => answer.status).sort()).toEqual([201, 404, 404, 404, 404, 404])
  const winner = answers.findIndex(answer => answer.status === 201)
  for (const [i, word] of words.entries()) expect((await login(word)).status).toBe(i === winner ? 201 : 401)
})

it('keeps the password of another process that was faster', async () => {
  await start()
  await mkdir(join(data, 'secrets'), { recursive: true })
  await writeFile(file(), environmentHash + '\n')
  expect((await setup({ password })).status).toBe(404)
  expect([(await login(password)).status, (await login('synthetic-environment')).status]).toEqual([401, 201])
})

it('has no setup and no change with a password in the environment, which wins over the file', async () => {
  await mkdir(join(data, 'secrets'))
  await writeFile(file(), 'scrypt:' + '01'.repeat(16) + ':' + '02'.repeat(64))
  await start({ LEDGER_PASSWORD_HASH: environmentHash })
  expect(await needed()).toEqual({ needed: false })
  expect((await setup({ password })).status).toBe(404)
  const cookie = cookieOf(await login('synthetic-environment'))
  expect(await (await send('/api/settings/password', { cookie })).json()).toEqual({ changeable: false })
  expect((await change(cookie, 'synthetic-environment', password)).status).toBe(400)
  expect((await login('synthetic-environment')).status).toBe(201)
})

it('does not start with a damaged password file', async () => {
  await mkdir(join(data, 'secrets'))
  await writeFile(file(), '')
  await expect(start()).rejects.toThrow('Web startup failed')
})

it('changes the password, ends the other sessions of the owner and keeps those of the family', async () => {
  await start()
  const cookie = cookieOf(await setup({ password }))
  const other = cookieOf(await login(password))
  expect((await send('/api/settings/family', { cookie, method: 'PUT', body: { password: 'synthetic-family' } })).status).toBe(200)
  const family = cookieOf(await login('synthetic-family'))
  await backup(join(data, 'ledger.db'), join(data, 'backups'))

  expect(await (await send('/api/settings/password', { cookie })).json()).toEqual({ changeable: true })
  for (const [old, next] of [['wrong', 'synthetic-next'], [undefined, 'synthetic-next'], [password, 'short'], [password, 'synthetic-family']]) expect((await change(cookie, old, next)).status).toBe(400)
  expect((await change(family, password, 'synthetic-next')).status).toBe(404)
  expect(await session(other)).toBe(200)

  const changed = await change(cookie, password, 'synthetic-next')
  expect(changed.status).toBe(200)
  const fresh = cookieOf(changed)
  expect(await Promise.all([cookie, other, fresh, family].map(session))).toEqual([401, 401, 200, 200])
  expect([(await login(password)).status, (await login('synthetic-next')).status]).toEqual([401, 201])
  await expectMode(file(), 0o600)

  // A backup from before brings neither the old password nor its sessions back.
  await stop()
  await restore(join(data, 'ledger.db'), join(data, 'backups', (await readdir(join(data, 'backups')))[0]))
  await start()
  expect([(await login(password)).status, (await login('synthetic-next')).status]).toEqual([401, 201])
  expect(await Promise.all([cookie, other].map(session))).toEqual([401, 401])
})

it('slows down guesses of the old password', async () => {
  await start()
  const cookie = cookieOf(await setup({ password }))
  for (let i = 0; i < 8; i++) expect((await change(cookie, 'wrong', 'synthetic-next')).status).toBe(400)
  expect((await change(cookie, 'wrong', 'synthetic-next')).status).toBe(429)
  expect((await change(cookie, password, 'synthetic-next')).status).toBe(200)
})

it('opens setup again when the file is removed, without the sessions from before', async () => {
  await start()
  const cookie = cookieOf(await setup({ password }))
  await send('/api/settings/family', { cookie, method: 'PUT', body: { password: 'synthetic-family' } })
  const family = cookieOf(await login('synthetic-family'))
  await stop()
  await rm(file())
  await start()
  expect(await needed()).toEqual({ needed: true })
  expect(await Promise.all([cookie, family].map(session))).toEqual([401, 401])
  expect((await login('synthetic-family')).status).toBe(401)
  expect((await setup({ password: 'synthetic-family' })).status).toBe(400)
  expect((await setup({ password: 'synthetic-next' })).status).toBe(201)
  expect(await Promise.all([cookie, family].map(session))).toEqual([401, 200])
})

const of = (host: string, configured = '') => new Address(configured).of({ get: ((name: string) => name === 'host' ? host : undefined) as never, protocol: 'http' })
it.each(['192.0.2.20:3000', '127.0.0.1', '[::1]:3000', '[fd00::1]', 'localhost:3000', 'nas', 'nas:8080', 'my-nas.local', 'a.b.local:3000'])('serves %s without LEDGER_ORIGIN', host => {
  expect(of(host)).toBe('http://' + host)
})
it.each(['evil.example', 'evil.example:3000', '127.0.0.1.evil.example', 'nas.local.evil.example', 'local.example', '.local', 'x.local.', 'localhost.', 'evil.localhost', '', 'a@b', 'nas/x', 'nas:99999', 'nas evil', '1.2.3.4.5', '[::1', 'nas\\x'])('refuses %j without LEDGER_ORIGIN', host => {
  expect(of(host)).toBeNull()
})
it('keeps to LEDGER_ORIGIN when it is set', () => {
  for (const host of ['ledger.example', 'evil.example', '127.0.0.1']) expect(of(host, 'https://ledger.example/')).toBe('https://ledger.example')
  expect(() => new Address('ftp://ledger.example')).toThrow('HTTP')
})

it('accepts a request only from the address it came to', async () => {
  await start()
  const body = JSON.stringify({ password })
  const post = (host: string, from?: string) => raw('/api/setup', { host, ...(from && { origin: from }) }, body)
  for (const [host, from] of [['nas:3000', 'http://nas:3001'], ['nas:3000', 'https://nas:3000'], ['nas:3000', undefined], ['nas:3000', 'null'], ['evil.example', 'http://evil.example'], ['nas:3000', 'http://evil.example']] as const) {
    expect([host, from, (await post(host, from)).status]).toEqual([host, from, 403])
  }
  expect((await raw('/api/setup', { host: 'evil.example' })).status).toBe(403)
  expect((await raw('/api/health', { host: 'evil.example' })).status).toBe(200)
  expect((await raw('/skill.md', { host: 'evil.example' })).status).toBe(403)
  expect((await post('my-nas.local:3000', 'http://my-nas.local:3000')).status).toBe(201)

  const cookie = cookieOf(await login(password))
  const { token } = await (await send('/api/settings/mcp', { cookie, method: 'POST', body: { name: '合成工具' } })).json() as McpToken
  const mcp = (headers: Record<string, string>) => raw('/mcp', { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream', ...headers }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
  for (const host of ['nas:3000', '192.0.2.20:3000', 'my-nas.local', 'localhost:3000']) {
    expect((await mcp({ host })).status).toBe(200)
    expect((await mcp({ host, origin: 'http://' + host })).status).toBe(200)
    expect((await mcp({ host, origin: 'http://evil.example' })).status).toBe(403)
    expect((await raw('/skill.md', { host })).text).toContain(`Its MCP server is \`http://${host}/mcp\``)
  }
  expect((await mcp({ host: 'evil.example' })).status).toBe(403)
  expect((await mcp({ host: 'evil.example', origin: 'http://evil.example' })).status).toBe(403)
})

it('listens on LEDGER_HOST only', async () => {
  await start({ LEDGER_HOST: '127.0.0.1' })
  const outside = Object.values(networkInterfaces()).flat().find(item => item && !item.internal && item.family === 'IPv4')?.address
  if (outside) await expect(fetch(`http://${outside}:${port}/api/health`)).rejects.toThrow()
  await stop()
  await start()
  if (outside) expect((await fetch(`http://${outside}:${port}/api/health`)).status).toBe(200)
})

/** The version before 1.0.0. */
async function previous(fill = '') {
  const directory = join(data, 'migrations')
  await cp(resolve('prisma/migrations'), directory, { recursive: true })
  for (const name of ['20261224120000_open_source', '20270101000000_loans']) await rm(join(directory, name), { recursive: true })
  migrate(join(data, 'ledger.db'), directory)
  const db = new Database(join(data, 'ledger.db'))
  try { db.exec(fill) } finally { db.close() }
}
const tariffs = () => {
  const db = new Database(join(data, 'ledger.db'), { readonly: true })
  try { return db.prepare('SELECT * FROM utility_tariffs').all() } finally { db.close() }
}

it.each([
  ['accounts only', "INSERT INTO accounts (id, name, kind) VALUES ('a', '合成钱包', 'wallet')", { people: ['我', '老婆'], savingsTarget: .5 }],
  ['the default names stored', "INSERT INTO dashboard_settings (id, savingsTarget) VALUES (1, 0.3)", { people: ['我', '老婆'], savingsTarget: .3 }],
  ['names of its own', "INSERT INTO dashboard_settings (id, aiEnabled, chatEnabled, firstPerson, secondPerson) VALUES (1, 1, 1, '阿一', '阿二')", { people: ['阿一', '阿二'], savingsTarget: .5, aiEnabled: true, chatEnabled: true }],
])('shows an existing installation what it showed before: %s', async (_, fill, { people, ...values }) => {
  await previous(fill)
  const before = tariffs()
  await start({ LEDGER_PASSWORD_HASH: environmentHash, LEDGER_ORIGIN: 'https://ledger.example' })
  const post = (path: string) => fetch(origin + path, { method: 'POST', headers: { origin: 'https://ledger.example', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'synthetic-environment' }) })
  const cookie = cookieOf(await post('/api/login'))
  const get = async <T>(path: string) => await (await send(path, { cookie })).json() as T
  const settings = await get<Settings>('/api/settings')
  expect(settings).toMatchObject({ aiEnabled: false, ...values, province: '浙江', petrolProvince: null })
  expect(settings.people.map(person => person.name)).toEqual(people)
  expect(tariffs()).toEqual(before)
  expect(before).toHaveLength(1)
  expect((await get<Utilities>('/api/utilities')).needsProvince).toBe(false)
  expect(migrate(join(data, 'ledger.db'))).toEqual([])
})

it('starts a new database neutral, and fills in the same electricity prices as before with the province', async () => {
  await previous()
  const official = tariffs()
  expect(migrate(join(data, 'ledger.db'))).toEqual(['20261224120000_open_source', '20270101000000_loans'])
  expect(tariffs()).toEqual([])
  await start()
  const cookie = cookieOf(await setup({ password }))
  const settings = async () => await (await send('/api/settings', { cookie })).json() as Settings
  expect(await settings()).toMatchObject({ province: null, petrolProvince: null, people: [{ name: '我' }, { name: '家人' }] })
  expect(await (await send('/api/utilities', { cookie })).json()).toMatchObject({ tariffs: [], petrol: null, needsProvince: true })
  expect((await send('/api/settings', { cookie, method: 'PATCH', body: { province: '浙江' } })).status).toBe(200)
  expect(tariffs()).toEqual(official)
})

it('has the same provinces as the page', () => { expect(provinces).toEqual(sharedProvinces) })
